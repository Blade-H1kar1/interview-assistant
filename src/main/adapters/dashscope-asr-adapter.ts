import { randomUUID } from 'node:crypto'
import WebSocket from 'ws'
import {
  DEFAULT_DASHSCOPE_ASR_MODEL,
  type AsrConnectionTestResult,
  type AudioChannel,
  type DashscopeAsrModel
} from '@shared/domain'
import type {
  AsrProviderPort,
  AsrResolvedConfig,
  AsrStreamCallbacks,
  AsrStreamSession,
  AsrTranscriptCallbackEvent,
  AsrWordTiming
} from '../core/ports'

const DEFAULT_DASHSCOPE_WS_URL = 'wss://dashscope.aliyuncs.com/api-ws/v1/inference/'
const CONNECT_TIMEOUT_MS = 8_000
const DEFAULT_KEEPALIVE_INTERVAL_MS = 5_000
const SILENCE_KEEPALIVE_FRAME = Buffer.alloc(5_120)
const SILENCE_KEEPALIVE_DURATION_MS = 160
const DEFAULT_DASHSCOPE_MAX_SENTENCE_SILENCE_MS = 500
const MIN_DASHSCOPE_MAX_SENTENCE_SILENCE_MS = 200
const MAX_DASHSCOPE_MAX_SENTENCE_SILENCE_MS = 6_000

export interface DashscopeRunTaskParams {
  hotwords?: string[]
  taskId: string
  model: DashscopeAsrModel
  vocabularyId?: string
  maxSentenceSilenceMs?: number
}

export interface DashscopeRunTaskFrame {
  header: {
    action: 'run-task'
    task_id: string
    streaming: 'duplex'
  }
  payload: {
    task_group: 'audio'
    task: 'asr'
    function: 'recognition'
    model: DashscopeAsrModel
    parameters: {
      format: 'pcm'
      sample_rate: 16000
      max_sentence_silence: number
      vocabulary_id?: string
    }
    input: { context?: { role: 'user'; content: { type: 'input_text'; text: string }[] }[] }
  }
}

export interface DashscopeFinishTaskFrame {
  header: {
    action: 'finish-task'
    task_id: string
    streaming: 'duplex'
  }
  payload: {
    input: Record<string, never>
  }
}

export type ParsedDashscopeMessage =
  | { kind: 'started' }
  | { kind: 'transcript'; event: AsrTranscriptCallbackEvent }
  | { kind: 'finished' }
  | { kind: 'error'; code: string; message: string }
  | { kind: 'ignore' }

export function buildDashscopeRunTaskFrame(params: DashscopeRunTaskParams): DashscopeRunTaskFrame {
  const rawSilence = params.maxSentenceSilenceMs ?? DEFAULT_DASHSCOPE_MAX_SENTENCE_SILENCE_MS
  const clampedSilence = Math.max(
    MIN_DASHSCOPE_MAX_SENTENCE_SILENCE_MS,
    Math.min(MAX_DASHSCOPE_MAX_SENTENCE_SILENCE_MS, Math.round(rawSilence))
  )
  const parameters: DashscopeRunTaskFrame['payload']['parameters'] = {
    format: 'pcm',
    sample_rate: 16000,
    max_sentence_silence: clampedSilence
  }
  const input: DashscopeRunTaskFrame['payload']['input'] = {}
  if (params.model === 'fun-asr-realtime' && params.hotwords?.length) {
    const terms = new Map<string, string>()
    let length = 0
    for (const raw of params.hotwords) {
      const term = raw.split('|')[0].trim()
      const key = term.toLowerCase()
      if (!term || terms.has(key) || length + term.length > 400) continue
      terms.set(key, term)
      length += term.length + 1
    }
    const text = Array.from(terms.values()).join('、')
    if (text) input.context = [{ role: 'user', content: [{ type: 'input_text', text }] }]
  }
  const vocab = params.vocabularyId?.trim()
  if (vocab) {
    parameters.vocabulary_id = vocab
  }

  return {
    header: {
      action: 'run-task',
      task_id: params.taskId,
      streaming: 'duplex'
    },
    payload: {
      task_group: 'audio',
      task: 'asr',
      function: 'recognition',
      model: params.model || DEFAULT_DASHSCOPE_ASR_MODEL,
      parameters,
      input
    }
  }
}

export function buildDashscopeFinishTaskFrame(taskId: string): DashscopeFinishTaskFrame {
  return {
    header: {
      action: 'finish-task',
      task_id: taskId,
      streaming: 'duplex'
    },
    payload: {
      input: {}
    }
  }
}

interface RawDashscopeWord {
  begin_time?: number
  end_time?: number
  text?: string
  punctuation?: string
}

interface RawDashscopePayload {
  header?: {
    event?: string
    error_code?: string
    error_message?: string
  }
  payload?: {
    output?: {
      sentence?: {
        begin_time?: number
        end_time?: number | null
        text?: string
        sentence_end?: boolean
        words?: RawDashscopeWord[]
      }
    }
  }
}

function parseDashscopeWords(rawWords: RawDashscopeWord[] | undefined): AsrWordTiming[] | undefined {
  if (!Array.isArray(rawWords) || rawWords.length === 0) return undefined
  const words: AsrWordTiming[] = []
  for (const item of rawWords) {
    if (!item || typeof item.text !== 'string') continue
    const text = `${item.text}${typeof item.punctuation === 'string' ? item.punctuation : ''}`
    if (!text) continue
    const startMs = typeof item.begin_time === 'number' && Number.isFinite(item.begin_time) ? item.begin_time : 0
    const endMs =
      typeof item.end_time === 'number' && Number.isFinite(item.end_time) && item.end_time >= startMs
        ? item.end_time
        : startMs
    words.push({ text, startMs, endMs })
  }
  return words.length > 0 ? words : undefined
}

export function parseDashscopeAsrMessage(rawData: string): ParsedDashscopeMessage {
  let payload: RawDashscopePayload
  try {
    payload = JSON.parse(rawData) as RawDashscopePayload
  } catch {
    return { kind: 'ignore' }
  }

  const event = payload.header?.event
  if (event === 'task-started') {
    return { kind: 'started' }
  }
  if (event === 'task-finished') {
    return { kind: 'finished' }
  }
  if (event === 'task-failed') {
    return {
      kind: 'error',
      code: payload.header?.error_code ?? 'TaskFailed',
      message: payload.header?.error_message ?? '阿里云百炼实时语音识别任务失败'
    }
  }
  if (event === 'result-generated') {
    const sentence = payload.payload?.output?.sentence
    const text = sentence?.text?.trim() ?? ''
    const isFinal = Boolean(sentence?.sentence_end)
    if (!text && !isFinal) return { kind: 'ignore' }
    const startMs = typeof sentence?.begin_time === 'number' ? sentence.begin_time : 0
    const endMs =
      typeof sentence?.end_time === 'number' && sentence.end_time >= startMs
        ? sentence.end_time
        : startMs
    const words = text ? parseDashscopeWords(sentence?.words) : undefined
    return {
      kind: 'transcript',
      event: {
        text,
        startMs,
        endMs,
        isFinal,
        ...(words ? { words } : {})
      }
    }
  }

  return { kind: 'ignore' }
}

export class DashscopeAsrAdapter implements AsrProviderPort {
  private readonly endpointUrl: string
  private readonly keepaliveIntervalMs: number

  constructor(options?: { endpointUrl?: string; keepaliveIntervalMs?: number }) {
    this.endpointUrl = options?.endpointUrl ?? DEFAULT_DASHSCOPE_WS_URL
    this.keepaliveIntervalMs = options?.keepaliveIntervalMs ?? DEFAULT_KEEPALIVE_INTERVAL_MS
  }

  async openStream(
    config: AsrResolvedConfig,
    _channel: AudioChannel,
    callbacks: AsrStreamCallbacks
  ): Promise<AsrStreamSession> {
    const { apiKey, model, vocabularyId } = config.dashscope
    if (!apiKey.trim()) {
      throw new Error('阿里云百炼 DashScope 实时语音识别缺少 API Key')
    }

    const taskId = randomUUID().replace(/-/g, '')
    const ws = new WebSocket(this.endpointUrl, {
      headers: {
        Authorization: `bearer ${apiKey.trim()}`
      }
    })

    let closed = false
    let stopped = false
    let closeNotified = false
    let taskStarted = false
    let keepaliveTimer: ReturnType<typeof setTimeout> | null = null
    const pendingChunks: Buffer[] = []

    const clearKeepalive = (): void => {
      if (keepaliveTimer !== null) {
        clearTimeout(keepaliveTimer)
        keepaliveTimer = null
      }
    }

    const scheduleKeepalive = (): void => {
      clearKeepalive()
      if (this.keepaliveIntervalMs <= 0 || closed || stopped) return
      keepaliveTimer = setTimeout(() => {
        keepaliveTimer = null
        if (closed || stopped || !taskStarted || ws.readyState !== WebSocket.OPEN) return
        try {
          ws.send(SILENCE_KEEPALIVE_FRAME)
          callbacks.onKeepaliveSent?.(SILENCE_KEEPALIVE_DURATION_MS)
        } catch {
          // ignore send failure on closing socket
        }
        scheduleKeepalive()
      }, this.keepaliveIntervalMs)
    }

    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        ws.terminate()
        reject(new Error('阿里云百炼 DashScope 实时语音识别建连超时'))
      }, CONNECT_TIMEOUT_MS)

      ws.once('open', () => {
        ws.send(
          JSON.stringify(
            buildDashscopeRunTaskFrame({
              taskId,
              model,
              hotwords: config.hotwords,
              vocabularyId
            })
          )
        )
      })

      const onEarlyMessage = (data: WebSocket.RawData): void => {
        const parsed = parseDashscopeAsrMessage(data.toString())
        if (parsed.kind === 'started') {
          taskStarted = true
          clearTimeout(timer)
          ws.off('message', onEarlyMessage)
          for (const chunk of pendingChunks) {
            if (ws.readyState === WebSocket.OPEN) {
              ws.send(chunk)
            }
          }
          pendingChunks.length = 0
          resolve()
        } else if (parsed.kind === 'error') {
          clearTimeout(timer)
          ws.off('message', onEarlyMessage)
          ws.terminate()
          reject(new Error(`阿里云百炼 ASR 失败（${parsed.code}）：${parsed.message}`))
        }
      }

      ws.on('message', onEarlyMessage)

      ws.once('error', (err) => {
        clearTimeout(timer)
        reject(new Error(`阿里云百炼 DashScope 连接失败：${err.message}`))
      })
    })

    ws.on('message', (data) => {
      const parsed = parseDashscopeAsrMessage(data.toString())
      if (parsed.kind === 'transcript') {
        callbacks.onTranscript(parsed.event)
      } else if (parsed.kind === 'error') {
        callbacks.onError(`阿里云百炼 ASR 错误（${parsed.code}）：${parsed.message}`)
      }
    })

    ws.on('error', (err) => {
      if (!closed && !stopped) {
        callbacks.onError(`阿里云百炼 ASR 传输异常：${err.message}`)
      }
    })

    ws.on('close', (code, reasonBuf) => {
      clearKeepalive()
      closed = true
      if (!stopped && !closeNotified) {
        closeNotified = true
        const detail = reasonBuf?.toString('utf-8').trim()
        const reason = detail ? `code=${code} (${detail})` : `code=${code}`
        if (callbacks.onClose) {
          callbacks.onClose(reason)
        } else {
          callbacks.onError(`阿里云百炼 ASR 连接意外断开（${reason}），请重新开始监听`)
        }
      }
    })

    scheduleKeepalive()

    return {
      sendPcm(chunk: Buffer): void {
        if (closed || stopped || chunk.length === 0) return
        if (!taskStarted) {
          pendingChunks.push(chunk)
          return
        }
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(chunk)
          scheduleKeepalive()
        }
      },
      async stop(): Promise<void> {
        stopped = true
        clearKeepalive()
        if (closed) return
        closed = true
        if (ws.readyState === WebSocket.OPEN) {
          try {
            ws.send(JSON.stringify(buildDashscopeFinishTaskFrame(taskId)))
          } catch {
            // ignore send failure on shutdown
          }
          await new Promise<void>((resolve) => {
            const timer = setTimeout(() => {
              ws.terminate()
              resolve()
            }, 800)
            ws.once('close', () => {
              clearTimeout(timer)
              resolve()
            })
            ws.close()
          })
        } else if (ws.readyState === WebSocket.CONNECTING) {
          ws.terminate()
        }
      }
    }
  }

  async testConnection(config: AsrResolvedConfig): Promise<AsrConnectionTestResult> {
    const { apiKey, model, vocabularyId } = config.dashscope
    if (!apiKey.trim()) {
      return { ok: false, message: '请填写阿里云百炼 DashScope API Key' }
    }

    const startedAt = Date.now()
    const taskId = randomUUID().replace(/-/g, '')
    const ws = new WebSocket(this.endpointUrl, {
      headers: {
        Authorization: `bearer ${apiKey.trim()}`
      }
    })

    return new Promise<AsrConnectionTestResult>((resolve) => {
      let settled = false

      const finish = (result: AsrConnectionTestResult): void => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        try {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify(buildDashscopeFinishTaskFrame(taskId)))
            ws.close()
          } else {
            ws.terminate()
          }
        } catch {
          // ignore cleanup
        }
        resolve(result)
      }

      const timer = setTimeout(() => {
        finish({ ok: false, message: '连接超时，请检查网络或阿里云百炼 API Key' })
      }, CONNECT_TIMEOUT_MS)

      ws.once('open', () => {
        ws.send(
          JSON.stringify(
            buildDashscopeRunTaskFrame({
              taskId,
              model,
              hotwords: config.hotwords,
              vocabularyId
            })
          )
        )
      })

      ws.on('message', (data) => {
        const parsed = parseDashscopeAsrMessage(data.toString())
        if (parsed.kind === 'started') {
          const latencyMs = Date.now() - startedAt
          finish({
            ok: true,
            message: `阿里云百炼 ${model} 实时语音识别连通正常（${latencyMs} ms）`,
            latencyMs
          })
        } else if (parsed.kind === 'error') {
          finish({
            ok: false,
            message: `鉴权或任务启动失败（${parsed.code}）：${parsed.message}`
          })
        }
      })

      ws.once('error', (err) => {
        finish({ ok: false, message: `连接失败：${err.message}` })
      })

      ws.once('close', (code) => {
        if (!settled) {
          finish({ ok: false, message: `服务端提前关闭连接（code=${code}）` })
        }
      })
    })
  }
}
