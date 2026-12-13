import { createHmac } from 'node:crypto'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { WebSocketServer, type WebSocket } from 'ws'
import {
  TencentAsrAdapter,
  buildTencentAsrUrl,
  formatTencentHotwordList,
  parseTencentAsrMessage
} from '../../src/main/adapters/tencent-asr-adapter'
import {
  DashscopeAsrAdapter,
  buildDashscopeFinishTaskFrame,
  buildDashscopeRunTaskFrame,
  parseDashscopeAsrMessage
} from '../../src/main/adapters/dashscope-asr-adapter'
import type { AsrResolvedConfig, AsrTranscriptCallbackEvent } from '../../src/main/core/ports'

describe('TencentAsrAdapter — Protocol Contract', () => {
  const servers: WebSocketServer[] = []

  afterEach(async () => {
    while (servers.length > 0) {
      const srv = servers.pop()!
      await new Promise<void>((resolve) => srv.close(() => resolve()))
    }
  })

  it('limits inline vocabulary to provider-supported terms', () => {
    const many = Array.from({ length: 140 }, (_, i) => 'word' + i)
    const terms = formatTencentHotwordList(['a b', 'Redis|7', 'redis', 'x|12', '中'.repeat(11), ...many])
    expect(terms.split(',')).toEqual(['Redis|7', ...many.slice(0, 127).map(t => t + '|10')])
    const params = { taskId: 'a', hotwords: ['Redis|9', 'Kafka', ...many] }
    const input = buildDashscopeRunTaskFrame({ ...params, model: 'fun-asr-realtime' }).payload.input
    expect(JSON.stringify(input)).toContain('Redis、Kafka')
    expect(JSON.stringify(input)).not.toContain('word139')
    expect(buildDashscopeRunTaskFrame({ ...params, model: 'paraformer-realtime-v2' }).payload.input).toEqual({})
  })

  it('builds deterministic HMAC-SHA1 signed URL with sorted query parameters and hotword_list', () => {
    const hotwordList = formatTencentHotwordList(['React', 'TypeScript|8', '  ', 'Electron'])
    expect(hotwordList).toBe('React|10,TypeScript|8,Electron|10')

    const urlStr = buildTencentAsrUrl({
      appId: '1250000001',
      secretId: 'AKID_TEST_ID',
      secretKey: 'SECRET_KEY_VALUE',
      engineModelType: '16k_zh',
      hotwords: ['React', 'Electron'],
      voiceId: 'voice-fixed-001',
      timestamp: 1700000000,
      nonce: 123456
    })

    const parsed = new URL(urlStr)
    expect(parsed.protocol).toBe('wss:')
    expect(parsed.host).toBe('asr.cloud.tencent.com')
    expect(parsed.pathname).toBe('/asr/v2/1250000001')
    expect(parsed.searchParams.get('engine_model_type')).toBe('16k_zh')
    expect(parsed.searchParams.get('expired')).toBe('1700086400')
    expect(parsed.searchParams.get('hotword_list')).toBe('React|10,Electron|10')
    expect(parsed.searchParams.get('vad_silence_time')).toBe('500')
    expect(parsed.searchParams.get('voice_format')).toBe('1')
    expect(parsed.searchParams.get('voice_id')).toBe('voice-fixed-001')
    expect(parsed.searchParams.get('word_info')).toBe('1')

    // Independent expected HMAC-SHA1 signature verification
    const expectedSignSource =
      'asr.cloud.tencent.com/asr/v2/1250000001?' +
      'engine_model_type=16k_zh&expired=1700086400&hotword_list=React|10,Electron|10&needvad=1&nonce=123456&secretid=AKID_TEST_ID&timestamp=1700000000&vad_silence_time=500&voice_format=1&voice_id=voice-fixed-001&word_info=1'
    const expectedSignature = createHmac('sha1', 'SECRET_KEY_VALUE')
      .update(expectedSignSource)
      .digest('base64')

    expect(parsed.searchParams.get('signature')).toBe(expectedSignature)
  })

  it('parses Tencent interim, final, and error frames accurately', () => {
    const interim = parseTencentAsrMessage(
      JSON.stringify({
        code: 0,
        message: 'success',
        result: {
          slice_type: 1,
          start_time: 1200,
          end_time: 2600,
          voice_text_str: '请问你在项目里',
          word_list: [
            { word: '请问', start_time: 1200, end_time: 1600 },
            null,
            { word: '你在项目里', start_time: 1600, end_time: 2600 }
          ]
        }
      })
    )
    expect(interim).toEqual({
      kind: 'transcript',
      event: {
        text: '请问你在项目里',
        startMs: 1200,
        endMs: 2600,
        words: [
          { text: '请问', startMs: 1200, endMs: 1600 },
          { text: '你在项目里', startMs: 1600, endMs: 2600 }
        ],
        isFinal: false
      }
    })

    const finalMsg = parseTencentAsrMessage(
      JSON.stringify({
        code: 0,
        message: 'success',
        result: {
          slice_type: 2,
          start_time: 1200,
          end_time: 4100,
          voice_text_str: '请问你在项目里怎么处理缓存穿透？'
        }
      })
    )
    expect(finalMsg).toEqual({
      kind: 'transcript',
      event: {
        text: '请问你在项目里怎么处理缓存穿透？',
        startMs: 1200,
        endMs: 4100,
        isFinal: true
      }
    })

    const errMsg = parseTencentAsrMessage(
      JSON.stringify({
        code: 4002,
        message: 'Signature authentication failed'
      })
    )
    expect(errMsg).toEqual({
      kind: 'error',
      code: 4002,
      message: 'Signature authentication failed'
    })
  })

  it('streams PCM frames over WebSocket, emits transcript events, and tests connection', async () => {
    const receivedBinary: Buffer[] = []
    let receivedEnd = false

    const wss = new WebSocketServer({ port: 0, host: '127.0.0.1' })
    servers.push(wss)
    await new Promise<void>((resolve) => wss.once('listening', () => resolve()))
    const { port } = wss.address() as AddressInfo

    wss.on('connection', (socket: WebSocket) => {
      // Handshake OK frame
      socket.send(JSON.stringify({ code: 0, message: 'success', voice_id: 'v1' }))

      socket.on('message', (data, isBinary) => {
        if (isBinary) {
          receivedBinary.push(Buffer.from(data as Buffer))
          socket.send(
            JSON.stringify({
              code: 0,
              message: 'success',
              result: {
                slice_type: 2,
                start_time: 500,
                end_time: 1900,
                voice_text_str: '请介绍一下虚拟 DOM'
              }
            })
          )
        } else {
          const parsed = JSON.parse(data.toString()) as { type?: string }
          if (parsed.type === 'end') {
            receivedEnd = true
            socket.send(JSON.stringify({ code: 0, message: 'success', final: 1 }))
            socket.close()
          }
        }
      })
    })

    const adapter = new TencentAsrAdapter({ baseWsUrl: `ws://127.0.0.1:${port}/asr/v2` })
    const config: AsrResolvedConfig = {
      provider: 'tencent',
      tencent: {
        appId: '1250000001',
        secretId: 'AKID_TEST',
        secretKey: 'SECRET_TEST',
        engineModelType: '16k_zh'
      },
      dashscope: { model: 'paraformer-realtime-v2', apiKey: '', vocabularyId: '' },
      hotwords: ['React']
    }

    const testResult = await adapter.testConnection(config)
    expect(testResult.ok).toBe(true)

    const events: AsrTranscriptCallbackEvent[] = []
    const stream = await adapter.openStream(config, 'system', {
      onTranscript: (ev) => events.push(ev),
      onError: () => {}
    })

    stream.sendPcm(Buffer.from([1, 2, 3, 4]))
    await new Promise((r) => setTimeout(r, 40))
    await stream.stop()

    expect(receivedBinary).toHaveLength(1)
    expect(receivedBinary[0]).toEqual(Buffer.from([1, 2, 3, 4]))
    expect(receivedEnd).toBe(true)
    expect(events).toEqual([
      { text: '请介绍一下虚拟 DOM', startMs: 500, endMs: 1900, isFinal: true }
    ])
  })

  it('calls onClose once on unexpected disconnect, skips onClose on intentional stop, and sends silence keepalive while idle', async () => {
    const receivedBinary: Buffer[] = []
    const serverSockets: WebSocket[] = []

    const wss = new WebSocketServer({ port: 0, host: '127.0.0.1' })
    servers.push(wss)
    await new Promise<void>((resolve) => wss.once('listening', () => resolve()))
    const { port } = wss.address() as AddressInfo

    wss.on('connection', (socket: WebSocket) => {
      serverSockets.push(socket)
      socket.send(JSON.stringify({ code: 0, message: 'success', voice_id: 'v-keepalive' }))
      socket.on('message', (data, isBinary) => {
        if (isBinary) {
          receivedBinary.push(Buffer.from(data as Buffer))
        }
      })
    })

    const adapter = new TencentAsrAdapter({
      baseWsUrl: `ws://127.0.0.1:${port}/asr/v2`,
      keepaliveIntervalMs: 40
    })
    const config: AsrResolvedConfig = {
      provider: 'tencent',
      tencent: {
        appId: '1250000001',
        secretId: 'AKID_TEST',
        secretKey: 'SECRET_TEST',
        engineModelType: '16k_zh'
      },
      dashscope: { model: 'paraformer-realtime-v2', apiKey: '', vocabularyId: '' },
      hotwords: []
    }

    // 1. Idle keepalive + unexpected server close triggers onClose once
    const closeReasons1: Array<string | undefined> = []
    const errors1: string[] = []
    const keepaliveDurations1: number[] = []
    const stream1 = await adapter.openStream(config, 'system', {
      onTranscript: () => {},
      onError: (msg) => errors1.push(msg),
      onClose: (reason) => closeReasons1.push(reason),
      onKeepaliveSent: (ms) => keepaliveDurations1.push(ms)
    })

    await new Promise((r) => setTimeout(r, 110))
    expect(receivedBinary.length).toBeGreaterThanOrEqual(1)
    expect(receivedBinary[0].length).toBe(5120)
    expect(receivedBinary[0].every((byte) => byte === 0)).toBe(true)
    expect(keepaliveDurations1.length).toBeGreaterThanOrEqual(1)
    expect(keepaliveDurations1[0]).toBe(160)

    serverSockets[0].close(1011, 'idle drop')
    await new Promise((r) => setTimeout(r, 60))
    expect(closeReasons1).toHaveLength(1)
    expect(closeReasons1[0]).toContain('1011')
    expect(errors1).toHaveLength(0)

    // Calling stop() after unexpected close does not fire onClose again
    await stream1.stop()
    expect(closeReasons1).toHaveLength(1)

    // 2. Intentional stop() does NOT call onClose
    const closeReasons2: Array<string | undefined> = []
    const stream2 = await adapter.openStream(config, 'system', {
      onTranscript: () => {},
      onError: () => {},
      onClose: (reason) => closeReasons2.push(reason)
    })
    await stream2.stop()
    await new Promise((r) => setTimeout(r, 60))
    expect(closeReasons2).toHaveLength(0)
  })
})

describe('DashscopeAsrAdapter — Protocol Contract', () => {
  const servers: WebSocketServer[] = []

  afterEach(async () => {
    while (servers.length > 0) {
      const srv = servers.pop()!
      await new Promise<void>((resolve) => srv.close(() => resolve()))
    }
  })

  it('builds run-task and finish-task frames and parses DashScope server events', () => {
    const runTask = buildDashscopeRunTaskFrame({
      taskId: 'task-123456',
      model: 'fun-asr-realtime',
      vocabularyId: 'vocab-001'
    })
    expect(runTask.header).toEqual({
      action: 'run-task',
      task_id: 'task-123456',
      streaming: 'duplex'
    })
    expect(runTask.payload.model).toBe('fun-asr-realtime')
    expect(runTask.payload.parameters).toEqual({
      format: 'pcm',
      sample_rate: 16000,
      max_sentence_silence: 500,
      vocabulary_id: 'vocab-001'
    })

    const finishTask = buildDashscopeFinishTaskFrame('task-123456')
    expect(finishTask.header.action).toBe('finish-task')
    expect(finishTask.header.task_id).toBe('task-123456')

    expect(
      parseDashscopeAsrMessage(
        JSON.stringify({ header: { event: 'task-started', task_id: 'task-123456' }, payload: {} })
      )
    ).toEqual({ kind: 'started' })

    expect(
      parseDashscopeAsrMessage(
        JSON.stringify({
          header: { event: 'result-generated', task_id: 'task-123456' },
          payload: {
            output: {
              sentence: {
                begin_time: 800,
                end_time: 2400,
                text: '介绍一下 SQLite FTS5',
                sentence_end: true
              }
            }
          }
        })
      )
    ).toEqual({
      kind: 'transcript',
      event: {
        text: '介绍一下 SQLite FTS5',
        startMs: 800,
        endMs: 2400,
        isFinal: true
      }
    })

    expect(
      parseDashscopeAsrMessage(
        JSON.stringify({
          header: {
            event: 'task-failed',
            error_code: 'InvalidApiKey',
            error_message: 'API key is invalid'
          }
        })
      )
    ).toEqual({
      kind: 'error',
      code: 'InvalidApiKey',
      message: 'API key is invalid'
    })
  })

  it('parses DashScope sentence.words into event.words when present and omits it when empty', () => {
    const withWords = parseDashscopeAsrMessage(
      JSON.stringify({
        header: { event: 'result-generated', task_id: 'task-words' },
        payload: {
          output: {
            sentence: {
              begin_time: 100,
              end_time: 1800,
              text: '请介绍一下Redis持久化？',
              sentence_end: true,
              words: [
                { begin_time: 100, end_time: 600, text: '请介绍一下' },
                { begin_time: 600, end_time: 1100, text: 'Redis' },
                { begin_time: 1100, end_time: 1800, text: '持久化', punctuation: '？' }
              ]
            }
          }
        }
      })
    )
    expect(withWords).toEqual({
      kind: 'transcript',
      event: {
        text: '请介绍一下Redis持久化？',
        startMs: 100,
        endMs: 1800,
        isFinal: true,
        words: [
          { text: '请介绍一下', startMs: 100, endMs: 600 },
          { text: 'Redis', startMs: 600, endMs: 1100 },
          { text: '持久化？', startMs: 1100, endMs: 1800 }
        ]
      }
    })

    const withEmptyWords = parseDashscopeAsrMessage(
      JSON.stringify({
        header: { event: 'result-generated', task_id: 'task-empty-words' },
        payload: {
          output: {
            sentence: {
              begin_time: 100,
              end_time: 900,
              text: '你好',
              sentence_end: false,
              words: []
            }
          }
        }
      })
    )
    expect(withEmptyWords).toEqual({
      kind: 'transcript',
      event: {
        text: '你好',
        startMs: 100,
        endMs: 900,
        isFinal: false
      }
    })
  })

  it('authenticates via bearer header, runs duplex stream, and tests connection', async () => {
    let capturedAuthHeader: string | undefined
    let receivedFinish = false
    const receivedBinary: Buffer[] = []

    const wss = new WebSocketServer({ port: 0, host: '127.0.0.1' })
    servers.push(wss)
    await new Promise<void>((resolve) => wss.once('listening', () => resolve()))
    const { port } = wss.address() as AddressInfo

    wss.on('connection', (socket: WebSocket, req) => {
      capturedAuthHeader = req.headers.authorization

      socket.on('message', (data, isBinary) => {
        if (isBinary) {
          receivedBinary.push(Buffer.from(data as Buffer))
          socket.send(
            JSON.stringify({
              header: { event: 'result-generated', task_id: 't1' },
              payload: {
                output: {
                  sentence: {
                    begin_time: 100,
                    end_time: 1300,
                    text: '说说 TypeScript 的类型体操',
                    sentence_end: true
                  }
                }
              }
            })
          )
          return
        }

        const msg = JSON.parse(data.toString()) as { header?: { action?: string; task_id?: string } }
        if (msg.header?.action === 'run-task') {
          socket.send(
            JSON.stringify({
              header: { event: 'task-started', task_id: msg.header.task_id },
              payload: {}
            })
          )
        } else if (msg.header?.action === 'finish-task') {
          receivedFinish = true
          socket.send(
            JSON.stringify({
              header: { event: 'task-finished', task_id: msg.header.task_id },
              payload: {}
            })
          )
          socket.close()
        }
      })
    })

    const adapter = new DashscopeAsrAdapter({ endpointUrl: `ws://127.0.0.1:${port}/inference` })
    const config: AsrResolvedConfig = {
      provider: 'dashscope',
      tencent: { appId: '', secretId: '', secretKey: '', engineModelType: '16k_zh' },
      dashscope: {
        model: 'paraformer-realtime-v2',
        apiKey: 'sk-dashscope-secret-key',
        vocabularyId: ''
      },
      hotwords: []
    }

    const testResult = await adapter.testConnection(config)
    expect(testResult.ok).toBe(true)
    expect(capturedAuthHeader).toBe('bearer sk-dashscope-secret-key')

    const events: AsrTranscriptCallbackEvent[] = []
    const stream = await adapter.openStream(config, 'mic', {
      onTranscript: (ev) => events.push(ev),
      onError: () => {}
    })

    stream.sendPcm(Buffer.from([9, 8, 7, 6]))
    await new Promise((r) => setTimeout(r, 40))
    await stream.stop()

    expect(receivedBinary).toHaveLength(1)
    expect(receivedBinary[0]).toEqual(Buffer.from([9, 8, 7, 6]))
    expect(receivedFinish).toBe(true)
    expect(events).toEqual([
      { text: '说说 TypeScript 的类型体操', startMs: 100, endMs: 1300, isFinal: true }
    ])
  })

  it('calls onClose once on unexpected disconnect, skips onClose on intentional stop, and sends silence keepalive while idle', async () => {
    const receivedBinary: Buffer[] = []
    const serverSockets: WebSocket[] = []

    const wss = new WebSocketServer({ port: 0, host: '127.0.0.1' })
    servers.push(wss)
    await new Promise<void>((resolve) => wss.once('listening', () => resolve()))
    const { port } = wss.address() as AddressInfo

    wss.on('connection', (socket: WebSocket) => {
      serverSockets.push(socket)
      socket.on('message', (data, isBinary) => {
        if (isBinary) {
          receivedBinary.push(Buffer.from(data as Buffer))
          return
        }
        const msg = JSON.parse(data.toString()) as { header?: { action?: string; task_id?: string } }
        if (msg.header?.action === 'run-task') {
          socket.send(
            JSON.stringify({
              header: { event: 'task-started', task_id: msg.header.task_id },
              payload: {}
            })
          )
        } else if (msg.header?.action === 'finish-task') {
          socket.send(
            JSON.stringify({
              header: { event: 'task-finished', task_id: msg.header.task_id },
              payload: {}
            })
          )
          socket.close()
        }
      })
    })

    const adapter = new DashscopeAsrAdapter({
      endpointUrl: `ws://127.0.0.1:${port}/inference`,
      keepaliveIntervalMs: 40
    })
    const config: AsrResolvedConfig = {
      provider: 'dashscope',
      tencent: { appId: '', secretId: '', secretKey: '', engineModelType: '16k_zh' },
      dashscope: {
        model: 'paraformer-realtime-v2',
        apiKey: 'sk-dashscope-keepalive',
        vocabularyId: ''
      },
      hotwords: []
    }

    // 1. Idle keepalive + unexpected close calls onClose once
    const closeReasons1: Array<string | undefined> = []
    const errors1: string[] = []
    const keepaliveDurations1: number[] = []
    const stream1 = await adapter.openStream(config, 'mic', {
      onTranscript: () => {},
      onError: (msg) => errors1.push(msg),
      onClose: (reason) => closeReasons1.push(reason),
      onKeepaliveSent: (ms) => keepaliveDurations1.push(ms)
    })

    await new Promise((r) => setTimeout(r, 110))
    expect(receivedBinary.length).toBeGreaterThanOrEqual(1)
    expect(receivedBinary[0].length).toBe(5120)
    expect(receivedBinary[0].every((byte) => byte === 0)).toBe(true)
    expect(keepaliveDurations1.length).toBeGreaterThanOrEqual(1)
    expect(keepaliveDurations1[0]).toBe(160)

    serverSockets[0].terminate()
    await new Promise((r) => setTimeout(r, 60))
    expect(closeReasons1).toHaveLength(1)
    expect(closeReasons1[0]).toContain('1006')
    expect(errors1).toHaveLength(0)

    await stream1.stop()
    expect(closeReasons1).toHaveLength(1)

    // 2. Intentional stop() does NOT call onClose
    const closeReasons2: Array<string | undefined> = []
    const stream2 = await adapter.openStream(config, 'mic', {
      onTranscript: () => {},
      onError: () => {},
      onClose: (reason) => closeReasons2.push(reason)
    })
    await stream2.stop()
    await new Promise((r) => setTimeout(r, 60))
    expect(closeReasons2).toHaveLength(0)
  })
})
