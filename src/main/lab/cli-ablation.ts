import { randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { labConfig, type LabConfig, type LabReport } from '@shared/replay-lab'
import {
  evaluateLatency,
  formatAiDiagnosis,
  formatHourlyCost,
  formatPct
} from '@shared/replay-lab-diagnosis'
import type { LlmClientPort, VoiceprintMatcherPort } from '../core/ports'
import { runReplay } from './engine'
import {
  defaultBailianManifest,
  loadScenarioEntry,
  type LabScenarioEntry,
  type LabScenarioManifest
} from './fixtures'
import { evaluate } from './metrics'
import { meteredClient } from './providers'

export interface AblationRunSpec {
  label: string
  scenarioId?: string
  config: LabConfig
}

export interface AblationRowSummary {
  label: string
  scenarioId: string
  scenarioName: string
  reportId: string
  status: LabReport['status']
  error?: string
  capture: LabConfig['capture']
  mode: LabConfig['mode']
  model: string
  accuracy?: number
  speakerAccuracy?: number
  matchedTurns?: number
  expectedTurns?: number
  missedRate?: number
  falseRate?: number
  waitP50Ms?: number
  waitP95Ms?: number
  firstP50Ms?: number
  firstP95Ms?: number
  e2eFirstP50Ms?: number
  e2eFirstP95Ms?: number
  tokens: number
  promptTokens?: number
  cachedPromptTokens?: number
  cacheHitRate?: number
  estimatedCostCny?: number
  estimatedHourlyCostCny?: number
}

export interface AblationBatchResult {
  generatedAt: string
  totalRuns: number
  rows: AblationRowSummary[]
  markdown: string
}

export interface RunBatchAblationOptions {
  runs: AblationRunSpec[]
  manifest?: LabScenarioManifest
  outputDir?: string
  apiKey?: string
  voiceprintMatcher?: VoiceprintMatcherPort
  llmClientFactory?: (spec: AblationRunSpec, report: LabReport) => LlmClientPort | undefined
  offlineStreamMs?: number
  signal?: AbortSignal
}

function fmtPairMs(p50?: number, p95?: number): string {
  if (p50 == null && p95 == null) return 'N/A'
  return `${p50 != null ? Math.round(p50) : 'N/A'} / ${p95 != null ? Math.round(p95) : 'N/A'}`
}

export function formatAblationMarkdown(rows: AblationRowSummary[]): string {
  const lines = [
    '# 批量消融对比报告',
    '',
    '| 实验组 | 场景 | 采集 | 模式 | 模型 | 字准率 | 说话人准 | 匹配 | 漏触发率 | 误触发率 | 等待 P50/P95 (ms) | 端到端首字 P50/P95 (ms) | Token | 缓存命中率 | 估算小时成本 |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |'
  ]

  for (const r of rows) {
    const matchStr =
      r.matchedTurns != null && r.expectedTurns != null
        ? `${r.matchedTurns}/${r.expectedTurns}`
        : 'N/A'
    lines.push(
      `| ${r.label} | ${r.scenarioName} | ${r.capture} | ${r.mode} | ${r.model || 'offline'} | ${formatPct(r.accuracy)} | ${formatPct(r.speakerAccuracy)} | ${matchStr} | ${formatPct(r.missedRate)} | ${formatPct(r.falseRate)} | ${fmtPairMs(r.waitP50Ms, r.waitP95Ms)} | ${fmtPairMs(r.e2eFirstP50Ms, r.e2eFirstP95Ms)} | ${r.tokens > 0 ? r.tokens.toLocaleString() : 'N/A'} | ${formatPct(r.cacheHitRate)} | ${formatHourlyCost(r.estimatedHourlyCostCny)} |`
    )
  }

  return `${lines.join('\n')}\n`
}

function resolveScenario(
  spec: AblationRunSpec,
  manifest: LabScenarioManifest
): LabScenarioEntry {
  if (spec.scenarioId) {
    const byId = manifest.scenarios.find((s) => s.id === spec.scenarioId)
    if (!byId) {
      throw new Error(`未在语料清单中找到场景：${spec.scenarioId}`)
    }
    return byId
  }
  const byScene = manifest.scenarios.find(
    (s) => s.kind === 'bailian' && s.scene === spec.config.scene
  )
  if (byScene) return byScene
  const fallback = manifest.scenarios[spec.config.scene]
  if (!fallback) {
    throw new Error(`场景索引越界：${spec.config.scene}`)
  }
  return fallback
}

function buildArtifactStem(index: number, label: string): string {
  const prefix = String(index + 1).padStart(2, '0')
  const safe = label.replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '')
  return safe ? `${prefix}-${safe}` : `${prefix}-run`
}

export async function runBatchAblation(
  options: RunBatchAblationOptions
): Promise<AblationBatchResult> {
  if (options.runs.length === 0) {
    throw new Error('批量消融至少需要 1 组实验配置')
  }
  const manifest = options.manifest ?? defaultBailianManifest()
  const rows: AblationRowSummary[] = []

  for (let i = 0; i < options.runs.length; i += 1) {
    options.signal?.throwIfAborted()
    const rawSpec = options.runs[i]
    const config = labConfig.parse(rawSpec.config)
    const spec: AblationRunSpec = { ...rawSpec, config }
    const entry = resolveScenario(spec, manifest)
    const loaded = loadScenarioEntry(entry, config.capture)
    const report: LabReport = {
      id: randomUUID(),
      date: new Date().toISOString(),
      config,
      source: loaded.cached ? '百炼转写缓存' : '台词模拟',
      offset: loaded.offset,
      duration: loaded.duration,
      position: 0,
      status: 'running',
      events: [...loaded.reference],
      metrics: { tokens: 0, unknownUsage: 0 }
    }

    const controller = new AbortController()
    const onParentAbort = () => controller.abort(options.signal?.reason)
    options.signal?.addEventListener('abort', onParentAbort, { once: true })

    let metered: ReturnType<typeof meteredClient> | undefined
    let llmClient: LlmClientPort | undefined
    try {
      if (options.llmClientFactory) {
        llmClient = options.llmClientFactory(spec, report)
      } else if (config.mode === 'ai') {
        if (!options.apiKey) throw new Error('AI 消融模式缺少百炼 API Key')
        metered = meteredClient(options.apiKey, { remaining: config.budget }, report, controller)
        llmClient = metered
      }

      await runReplay({
        report,
        fixture: loaded.fixture,
        signal: controller.signal,
        voiceprintMatcher: options.voiceprintMatcher,
        llmClient,
        offlineStreamMs: options.offlineStreamMs
      })
      report.status = 'done'
    } catch (err) {
      const reason = controller.signal.reason ?? err
      report.status = reason?.name === 'AbortError' ? 'stopped' : 'error'
      if (report.status === 'error') {
        report.error = String(reason?.message || '回放失败').replace(/sk-[^\s]+/g, '***')
      }
    } finally {
      options.signal?.removeEventListener('abort', onParentAbort)
      await metered?.drain()
    }

    const { diagnosis, ...metrics } = evaluate(report.events, loaded.cached)
    Object.assign(report.metrics, metrics)
    report.diagnosis = diagnosis
    const latency = evaluateLatency(report.events.filter((e) => e.kind === 'qa'))

    if (options.outputDir) {
      mkdirSync(options.outputDir, { recursive: true })
      const stem = buildArtifactStem(i, spec.label)
      writeFileSync(join(options.outputDir, `${stem}.json`), JSON.stringify(report, null, 2))
      writeFileSync(
        join(options.outputDir, `${stem}.diag.md`),
        formatAiDiagnosis(report, entry.name)
      )
    }

    rows.push({
      label: spec.label,
      scenarioId: entry.id,
      scenarioName: entry.name,
      reportId: report.id,
      status: report.status,
      ...(report.error ? { error: report.error } : {}),
      capture: config.capture,
      mode: config.mode,
      model: config.model || 'offline',
      accuracy: report.metrics.accuracy,
      speakerAccuracy: report.metrics.speakerAccuracy,
      matchedTurns: diagnosis.matchedTurns,
      expectedTurns: diagnosis.expectedTurns,
      missedRate: report.metrics.missedRate,
      falseRate: report.metrics.falseRate,
      waitP50Ms: latency.waitMs,
      waitP95Ms: latency.waitP95Ms,
      firstP50Ms: latency.firstMs,
      firstP95Ms: latency.firstP95Ms,
      e2eFirstP50Ms: latency.e2eFirstMs,
      e2eFirstP95Ms: latency.e2eFirstP95Ms,
      tokens: report.metrics.tokens,
      promptTokens: report.metrics.promptTokens,
      cachedPromptTokens: report.metrics.cachedPromptTokens,
      cacheHitRate: report.metrics.cacheHitRate,
      estimatedCostCny: report.metrics.estimatedCostCny,
      estimatedHourlyCostCny: report.metrics.estimatedHourlyCostCny
    })
  }

  const markdown = formatAblationMarkdown(rows)
  const result: AblationBatchResult = {
    generatedAt: new Date().toISOString(),
    totalRuns: rows.length,
    rows,
    markdown
  }

  if (options.outputDir) {
    mkdirSync(options.outputDir, { recursive: true })
    writeFileSync(join(options.outputDir, 'ablation-summary.json'), JSON.stringify(result, null, 2))
    writeFileSync(join(options.outputDir, 'ablation-summary.md'), markdown)
  }

  return result
}
