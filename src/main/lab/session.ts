import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { z } from 'zod'
import { labConfig, type LabConfig, type LabReport, type LabState } from '@shared/replay-lab'
import { formatAiDiagnosis } from '@shared/replay-lab-diagnosis'
import type { AsrProviderPort, VoiceprintMatcherPort } from '../core/ports'
import { loadScene, sceneNames } from './fixtures'
import { labBaseURL, meteredClient, recordingProvider } from './providers'
import { runReplay } from './engine'
import { evaluate } from './metrics'

interface Credentials { ai: string; asr: string; model: string }

function localCredentials(): Credentials {
  const path = 'share-secrets.local.json'
  let saved
  try {
    saved = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {}
  } catch {
    saved = {}
  }
  const llm = saved?.llm
  const beijing = typeof llm?.baseUrl === 'string' && llm.baseUrl.replace(/\/+$/, '') === labBaseURL
  return {
    ai: beijing ? llm.apiKey ?? '' : '',
    asr: saved?.asr?.dashscope?.apiKey ?? '',
    model: beijing ? llm.model ?? '' : ''
  }
}

function summary({ events: _events, ...rest }: LabReport) {
  return rest
}

export function createLab(
  folder: string, matcher: VoiceprintMatcherPort, provider: AsrProviderPort,
  credentials = localCredentials()
) {
  const scenes = sceneNames()
  const history: LabState['history'] = []
  let current: LabReport | undefined
  let controller: AbortController | undefined
  let completion: Promise<void> | undefined
  let pending = 0
  const path = (id: string) => join(folder, `${z.string().uuid().parse(id)}.json`)
  const report = (id: string): LabReport => JSON.parse(readFileSync(path(id), 'utf8'))
  if (existsSync(folder)) {
    for (const name of readdirSync(folder).filter(name => /^[a-f0-9-]{36}\.json$/.test(name))) {
      try {
        const row = report(name.slice(0, -5))
        if (row.id + '.json' === name && labConfig.safeParse(row.config).success) history.push(summary(row))
      } catch {
        console.warn('无法读取测试报告', name)
      }
    }
    history.sort((a, b) => b.date.localeCompare(a.date))
  }

  function state(): LabState {
    return {
      running: !!controller, pending, current, history, scenes, model: credentials.model,
      hasAI: !!credentials.ai, hasAsr: !!credentials.asr,
      hasVoiceprint: matcher.getModelStatus().status === 'ready'
    }
  }

  async function execute(batch: LabConfig[], control: AbortController) {
    const budget = { remaining: batch[0].budget }
    for (const config of batch) {
      if (control.signal.aborted) break
      pending--
      const row: LabReport = {
        id: randomUUID(), date: new Date().toISOString(), config, status: 'running',
        duration: 0, position: 0, offset: 0, source: '', events: [],
        metrics: { tokens: 0, unknownUsage: 0 }
      }
      current = row
      let measured = false
      let client: ReturnType<typeof meteredClient> | undefined
      try {
        const live = config.mode === 'asr'
        const scene = loadScene(config.scene, config.capture)
        row.duration = scene.duration
        row.offset = scene.offset
        row.events = [...scene.reference]
        row.source = live ? '百炼实时识别' : scene.cached ? '百炼转写缓存' : '台词模拟'
        measured = live || scene.cached
        if (config.mode === 'ai') client = meteredClient(credentials.ai, budget, row, control)
        const recorded: typeof scene.fixture.events = []
        await runReplay({
          report: row, fixture: scene.fixture, signal: control.signal,
          voiceprintMatcher: matcher,
          asrProvider: live ? recordingProvider(provider, recorded) : undefined,
          asrKey: live ? credentials.asr : undefined,
          llmClient: client
        })
        control.signal.throwIfAborted()
        if (live) {
          if (!recorded.some(e => e.event.isFinal && e.event.text)) throw new Error('没有收到转写定稿')
          mkdirSync(dirname(scene.cache), { recursive: true })
          writeFileSync(scene.cache, JSON.stringify(recorded))
        }
        row.status = 'done'
      } catch (error) {
        const reason = control.signal.reason ?? error
        row.status = reason?.name === 'AbortError' ? 'stopped' : 'error'
        if (row.status === 'error') {
          row.error = String(reason?.message || '回放失败').replace(/sk-[^\s]+/g, '***')
        }
      }
      await client?.drain()
      if (row.status !== 'done') {
        const cutoff = row.offset + row.position
        row.events = row.events.filter(event => event.kind !== 'reference' || event.end <= cutoff)
      }
      const { diagnosis, ...metrics } = evaluate(row.events, measured)
      Object.assign(row.metrics, metrics)
      row.diagnosis = diagnosis
      mkdirSync(folder, { recursive: true })
      writeFileSync(path(row.id), JSON.stringify(row))
      const diag = formatAiDiagnosis(row, scenes[config.scene] ?? `场景 ${config.scene}`)
      writeFileSync(join(folder, `${row.id}.diag.md`), diag)
      writeFileSync(join(folder, 'latest.diag.md'), diag)
      history.unshift(summary(row))
      if (row.status !== 'done') break
    }
  }

  function run(input: LabConfig[]) {
    if (controller) throw new Error('已有测试正在运行')
    const result = z.array(labConfig).min(1).max(8).safeParse(input)
    if (!result.success) throw new Error('请检查测试参数，每批最多 8 组')
    const batch = result.data
    for (const c of batch) {
      if (!scenes[c.scene]) throw new Error('请检查音频目录中的百炼素材')
      if (c.mode !== batch[0].mode || c.budget !== batch[0].budget) throw new Error('同一批次需使用相同模式和预算')
      if (c.voiceprint && !state().hasVoiceprint) throw new Error('请先在设置中安装声纹模型')
      if (c.mode === 'asr' && !credentials.asr) throw new Error('缺少百炼语音识别密钥')
      if (c.mode === 'ai' && (!credentials.ai || !c.model)) throw new Error('缺少百炼密钥或模型')
      if (c.mode === 'ai' && c.budget <= 128) throw new Error('Token 预算不足')
    }
    pending = batch.length
    controller = new AbortController()
    completion = execute(batch, controller).catch(() => {
      if (current) {
        current.status = 'error'
        current.error = '无法保存测试报告，请检查本地目录权限'
      }
    }).finally(() => {
      pending = 0
      controller = undefined
    })
  }
  async function stop() {
    controller?.abort()
    await completion
  }
  return { state, run, report, stop }
}
