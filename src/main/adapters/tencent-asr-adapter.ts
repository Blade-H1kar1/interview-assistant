import { createHmac, randomInt, randomUUID } from 'node:crypto'
import WebSocket from 'ws'
import {
  DEFAULT_TENCENT_ENGINE_MODEL,
  type AsrConnectionTestResult,
  type AudioChannel
} from '@shared/domain'
import type {
  AsrProviderPort,
  AsrResolvedConfig,
  AsrStreamCallbacks,
  AsrStreamSession,
  AsrTranscriptCallbackEvent,
  AsrWordTiming
} from '../core/ports'

const DEFAULT_TENCENT_WS_BASE = 'wss://asr.cloud.tencent.com/asr/v2'
const CONNECT_TIMEOUT_MS = 8_000
const DEFAULT_KEEPALIVE_INTERVAL_MS = 5_000
const SILENCE_KEEPALIVE_FRAME = Buffer.alloc(5_120)
const SILENCE_KEEPALIVE_DURATION_MS = 160
const DEFAULT_TENCENT_VAD_SILENCE_TIME_MS = 500

export interface TencentUrlParams {
  appId: string
  secretId: string
  secretKey: string
  engineModelType?: string
  hotwords?: string[]
  voiceId?: string
  timestamp?: number
  nonce?: number
  baseWsUrl?: string
}

export type ParsedTencentMessage =
  | { kind: 'handshake' }
  | { kind: 'transcript'; event: AsrTranscriptCallbackEvent }
  | { kind: 'final' }
  | { kind: 'error'; code: number; message: string }
  | { kind: 'ignore' }

export function formatTencentHotwordList(hotwords: string[]): string {
  const entries: string[] = []
  const seen = new Set<string>()
  for (const raw of hotwords) {
    const match = /^([^\s,|]+)(?:\|([1-9]|10|11|100))?$/u.exec(raw.trim())
    if (!match) continue
    const [, term, weight = '10'] = match
    const key = term.toLowerCase()
    if (seen.has(key) || Buffer.byteLength(term) > 30) continue
    seen.add(key)
    entries.push(term + '|' + weight)
    if (entries.length === 128) break
  }
  return entries.join(',')
}

export function buildTencentAsrUrl(params: TencentUrlParams): string {
  const baseWsUrl = (params.baseWsUrl ?? DEFAULT_TENCENT_WS_BASE).replace(/\/+$/, '')
  const appId = params.appId.trim()
  const timestamp = params.timestamp ?? Math.floor(Date.now() / 1000)
  const expired = timestamp + 86_400
  const nonce = params.nonce ?? randomInt(100_000, 999_999_999)
  const voiceId = params.voiceId ?? randomUUID().replace(/-/g, '')
  const engineModelType = params.engineModelType?.trim() || DEFAULT_TENCENT_ENGINE_MODEL
  const hotwordList = formatTencentHotwordList(params.hotwords ?? [])

  const queryPairs: Record<string, string> = {
    engine_model_type: engineModelType,
    expired: String(expired),
    needvad: '1',
    nonce: String(nonce),
    secretid: params.secretId.trim(),
    timestamp: String(timestamp),
    vad_silence_time: String(DEFAULT_TENCENT_VAD_SILENCE_TIME_MS),
    voice_format: '1',
    voice_id: voiceId,
    word_info: '1'
  }
  if (hotwordList) {
    queryPairs.hotword_list = hotwordList
  }

  const sortedKeys = Object.keys(queryPairs).sort()
  const rawQuery = sortedKeys.map((key) => `${key}=${queryPairs[key]}`).join('&')

  // Tencent ASR v2 signature uses host+path+rawQuery without protocol scheme
  const urlWithoutScheme = `${baseWsUrl.replace(/^wss?:\/\//i, '')}/${appId}?${rawQuery}`
  const signature = createHmac('sha1', params.secretKey)
    .update(urlWithoutScheme)
    .digest('base64')

  const encodedQuery = sortedKeys
    .map((key) => `${encodeURIComponent(key)}=${encodeURIComponent(queryPairs[key])}`)
    .join('&')

  return `${baseWsUrl}/${encodeURIComponent(appId)}?${encodedQuery}&signature=${encodeURIComponent(signature)}`
}

interface RawTencentPayload {
  code?: number
  message?: string
  final?: number
  result?: {
    slice_type?: number
    start_time?: number
    end_time?: number
    voice_text_str?: string
    word_list?: { word: string; start_time: number; end_time: number }[]
  }
}

export function parseTencentAsrMessage(rawData: string): ParsedTencentMessage {
  let payload: RawTencentPayload
  try {
    payload = JSON.parse(rawData) as RawTencentPayload
  } catch {
    return { kind: 'ignore' }
  }

  if (typeof payload.code === 'number' && payload.code !== 0) {
    return {
      kind: 'error',
      code: payload.code,
      message: payload.message || `腾讯云语音识别错误（code=${payload.code}）`
    }
  }

  if (payload.result && typeof payload.result.voice_text_str === 'string') {
    const text = payload.result.voice_text_str.trim()
    const isFinal = payload.result.slice_type === 2
    if (!text && !isFinal) {
      return payload.final === 1 ? { kind: 'final' } : { kind: 'ignore' }
    }
    const words: AsrWordTiming[] = []
    const list = payload.result.word_list
    for (const item of Array.isArray(list) ? list : []) {
      if (typeof item?.word !== 'string' || !item.word.trim()) continue
      const { start_time: startMs, end_time: endMs } = item
      if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || startMs < 0 || endMs < startMs) continue
      words.push({ text: item.word, startMs, endMs })
    }
    return {
      kind: 'transcript',
      event: {
        text,
        ...(words.length ? { words } : {}),
        startMs: typeof payload.result.start_time === 'number' ? payload.result.start_time : 0,
        endMs: typeof payload.result.end_time === 'number' ? payload.result.end_time : 0,
        isFinal
      }
    }
  }

  if (payload.final === 1) {
    return { kind: 'final' }
  }

  if (payload.code === 0) {
    return { kind: 'handshake' }
  }

  return { kind: 'ignore' }
}

export class TencentAsrAdapter implements AsrProviderPort {
  private readonly baseWsUrl: string
  private readonly keepaliveIntervalMs: number

  constructor(options?: { baseWsUrl?: string; keepaliveIntervalMs?: number }) {
    this.baseWsUrl = options?.baseWsUrl ?? DEFAULT_TENCENT_WS_BASE
    this.keepaliveIntervalMs = options?.keepaliveIntervalMs ?? DEFAULT_KEEPALIVE_INTERVAL_MS
  }

  async openStream(
    config: AsrResolvedConfig,
    _channel: AudioChannel,
    callbacks: AsrStreamCallbacks
  ): Promise<AsrStreamSession> {
    const { appId, secretId, secretKey, engineModelType } = config.tencent
    if (!appId.trim() || !secretId.trim() || !secretKey.trim()) {
      throw new Error('腾讯云实时语音识别缺少 AppID、SecretId 或 SecretKey')
    }

    const wsUrl = buildTencentAsrUrl({
      appId,
      secretId,
      secretKey,
      engineModelType,
      hotwords: config.hotwords,
      baseWsUrl: this.baseWsUrl
    })

    const ws = new WebSocket(wsUrl)
    let closed = false
    let stopped = false
    let closeNotified = false
    let keepaliveTimer: ReturnType<typeof setTimeout> | null = null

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
        if (closed || stopped || ws.readyState !== WebSocket.OPEN) return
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
        reject(new Error('腾讯云实时语音识别建连超时'))
      }, CONNECT_TIMEOUT_MS)

      ws.once('open', () => {
        clearTimeout(timer)
        resolve()
      })

      ws.once('error', (err) => {
        clearTimeout(timer)
        reject(new Error(`腾讯云实时语音识别连接失败：${err.message}`))
      })
    })

    ws.on('message', (data) => {
      const parsed = parseTencentAsrMessage(data.toString())
      if (parsed.kind === 'transcript') {
        callbacks.onTranscript(parsed.event)
      } else if (parsed.kind === 'error') {
        callbacks.onError(`腾讯云 ASR 错误（${parsed.code}）：${parsed.message}`)
      }
    })

    ws.on('error', (err) => {
      if (!closed && !stopped) {
        callbacks.onError(`腾讯云 ASR 传输异常：${err.message}`)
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
          callbacks.onError(`腾讯云 ASR 连接意外断开（${reason}），请重新开始监听`)
        }
      }
    })

    scheduleKeepalive()

    return {
      sendPcm(chunk: Buffer): void {
        if (!closed && !stopped && ws.readyState === WebSocket.OPEN && chunk.length > 0) {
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
            ws.send(JSON.stringify({ type: 'end' }))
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
    const { appId, secretId, secretKey, engineModelType } = config.tencent
    if (!appId.trim() || !secretId.trim() || !secretKey.trim()) {
      return { ok: false, message: '请填写完整的腾讯云 AppID、SecretId 和 SecretKey' }
    }

    const startedAt = Date.now()
    const wsUrl = buildTencentAsrUrl({
      appId,
      secretId,
      secretKey,
      engineModelType,
      hotwords: config.hotwords,
      baseWsUrl: this.baseWsUrl
    })

    return new Promise<AsrConnectionTestResult>((resolve) => {
      let settled = false
      const ws = new WebSocket(wsUrl)

      const finish = (result: AsrConnectionTestResult): void => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        try {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'end' }))
            ws.close()
          } else {
            ws.terminate()
          }
        } catch {
          // ignore cleanup errors
        }
        resolve(result)
      }

      const timer = setTimeout(() => {
        finish({ ok: false, message: '连接超时，请检查网络或腾讯云 ASR 配置' })
      }, CONNECT_TIMEOUT_MS)

      ws.on('message', (data) => {
        const parsed = parseTencentAsrMessage(data.toString())
        if (parsed.kind === 'handshake' || parsed.kind === 'transcript' || parsed.kind === 'final') {
          const latencyMs = Date.now() - startedAt
          finish({
            ok: true,
            message: `腾讯云实时语音识别连通正常（${latencyMs} ms）`,
            latencyMs
          })
        } else if (parsed.kind === 'error') {
          finish({
            ok: false,
            message: `鉴权或参数失败（${parsed.code}）：${parsed.message}`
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
