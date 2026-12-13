import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { buildReasoningParams, OpenAiLlmClient } from '../../src/main/adapters/openai-llm-client'

interface RecordedRequest {
  url: string
  authorization: string | undefined
  body: Record<string, unknown>
}

describe('OpenAiLlmClient — OpenAI-Compatible SSE Contract', () => {
  const closers: Array<() => Promise<void>> = []

  async function startMockServer(
    handler: (req: RecordedRequest, res: ServerResponse) => void
  ): Promise<{ baseUrl: string; requests: RecordedRequest[] }> {
    const requests: RecordedRequest[] = []
    const server = createServer((req: IncomingMessage, res: ServerResponse) => {
      const chunks: Buffer[] = []
      req.on('data', (chunk) => chunks.push(Buffer.from(chunk)))
      req.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf-8')
        const recorded: RecordedRequest = {
          url: req.url ?? '',
          authorization: req.headers.authorization,
          body: raw ? (JSON.parse(raw) as Record<string, unknown>) : {}
        }
        requests.push(recorded)
        handler(recorded, res)
      })
    })

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const { port } = server.address() as AddressInfo
    closers.push(
      () =>
        new Promise<void>((resolve, reject) => {
          server.close((err) => (err ? reject(err) : resolve()))
        })
    )

    return { baseUrl: `http://127.0.0.1:${port}/v1`, requests }
  }

  afterEach(async () => {
    while (closers.length > 0) {
      await closers.pop()!()
    }
  })

  it('streams SSE deltas and sends bearer auth, model, and messages to /chat/completions', async () => {
    const { baseUrl, requests } = await startMockServer((_req, res) => {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive'
      })
      const frames = [
        { choices: [{ delta: { content: '### 核心要点\n' } }] },
        { choices: [{ delta: { content: '- 结论清晰' } }] }
      ]
      for (const frame of frames) {
        res.write(`data: ${JSON.stringify(frame)}\n\n`)
      }
      res.write('data: [DONE]\n\n')
      res.end()
    })

    const client = new OpenAiLlmClient()
    const receivedDeltas: string[] = []

    const full = await client.streamChat(
      {
        baseUrl,
        apiKey: 'sk-test-token',
        model: 'deepseek-chat',
        messages: [
          { role: 'system', content: 'sys' },
          { role: 'user', content: '什么是闭包？' }
        ]
      },
      (chunk) => receivedDeltas.push(chunk)
    )

    expect(receivedDeltas).toEqual(['### 核心要点\n', '- 结论清晰'])
    expect(full).toBe('### 核心要点\n- 结论清晰')
    expect(requests).toHaveLength(1)
    expect(requests[0].url).toBe('/v1/chat/completions')
    expect(requests[0].authorization).toBe('Bearer sk-test-token')
    expect(requests[0].body.model).toBe('deepseek-chat')
    expect(requests[0].body.stream).toBe(true)
  })

  it('tests connection and maps 401 unauthorized into a clear Chinese message', async () => {
    const { baseUrl } = await startMockServer((_req, res) => {
      res.writeHead(401, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ error: { message: 'Invalid API key' } }))
    })

    const client = new OpenAiLlmClient()
    const result = await client.testConnection({
      baseUrl,
      apiKey: 'sk-wrong',
      model: 'gpt-4o-mini'
    })

    expect(result.ok).toBe(false)
    expect(result.message).toContain('认证失败')
  })

  it('returns ok=true with latencyMs when connection test succeeds', async () => {
    const { baseUrl } = await startMockServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(
        JSON.stringify({
          id: 'chatcmpl-1',
          object: 'chat.completion',
          created: 1700000000,
          model: 'gpt-4o-mini',
          choices: [{ index: 0, message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }]
        })
      )
    })

    const client = new OpenAiLlmClient()
    const result = await client.testConnection({
      baseUrl,
      apiKey: 'sk-ok',
      model: 'gpt-4o-mini'
    })

    expect(result.ok).toBe(true)
    expect(typeof result.latencyMs).toBe('number')
  })

  it('sends OpenAI multimodal image_url content parts in /chat/completions', async () => {
    const { baseUrl, requests } = await startMockServer((_req, res) => {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive'
      })
      res.write(
        `data: ${JSON.stringify({ choices: [{ delta: { content: '### 核心要点\n- 这是一道二叉树层序遍历题。' } }] })}\n\n`
      )
      res.write('data: [DONE]\n\n')
      res.end()
    })

    const client = new OpenAiLlmClient()
    const full = await client.streamChat(
      {
        baseUrl,
        apiKey: 'sk-vision',
        model: 'gpt-4o-mini',
        messages: [
          { role: 'system', content: 'sys' },
          {
            role: 'user',
            content: [
              { type: 'text', text: '请解答截图中的算法题' },
              { type: 'image_url', image_url: { url: 'data:image/png;base64,iVBORw0KGgo=' } }
            ]
          }
        ]
      },
      () => {}
    )

    expect(full).toContain('二叉树层序遍历')
    expect(requests).toHaveLength(1)
    const sentMessages = requests[0].body.messages as Array<{ role: string; content: unknown }>
    expect(sentMessages[1].content).toEqual([
      { type: 'text', text: '请解答截图中的算法题' },
      { type: 'image_url', image_url: { url: 'data:image/png;base64,iVBORw0KGgo=' } }
    ])
  })

  it('maps unsupported vision model errors into a clear Chinese message', async () => {
    const { baseUrl } = await startMockServer((_req, res) => {
      res.writeHead(400, { 'Content-Type': 'application/json' })
      res.end(
        JSON.stringify({
          error: {
            message: 'Invalid content type: image_url is not supported by this model'
          }
        })
      )
    })

    const client = new OpenAiLlmClient()
    await expect(
      client.streamChat(
        {
          baseUrl,
          apiKey: 'sk-text-only',
          model: 'deepseek-chat',
          messages: [
            {
              role: 'user',
              content: [
                { type: 'text', text: '请看图解答' },
                { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } }
              ]
            }
          ]
        },
        () => {}
      )
    ).rejects.toThrow(/不支持图片/)
  })

  it('sends non-streaming completeChat with temperature and max_tokens', async () => {
    const { baseUrl, requests } = await startMockServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(
        JSON.stringify({
          id: 'chatcmpl-2',
          object: 'chat.completion',
          created: 1700000000,
          model: 'gpt-4o-mini',
          choices: [
            { index: 0, message: { role: 'assistant', content: 'INTERVIEWER' }, finish_reason: 'stop' }
          ]
        })
      )
    })

    const client = new OpenAiLlmClient()
    const output = await client.completeChat({
      baseUrl,
      apiKey: 'sk-complete',
      model: 'gpt-4o-mini',
      messages: [{ role: 'user', content: 'classify' }],
      temperature: 0,
      maxTokens: 16
    })

    expect(output).toBe('INTERVIEWER')
    expect(requests).toHaveLength(1)
    expect(requests[0].body.stream).toBe(false)
    expect(requests[0].body.temperature).toBe(0)
    expect(requests[0].body.max_tokens).toBe(16)
  })

  it('maps reasoningEffort params for OpenAI-compatible and DeepSeek targets', () => {
    expect(buildReasoningParams(undefined, 'https://api.deepseek.com/v1', 'deepseek-chat')).toEqual(
      {}
    )
    expect(buildReasoningParams('none', 'https://api.openai.com/v1', 'gpt-5-mini')).toEqual({
      reasoning_effort: 'none'
    })
    expect(buildReasoningParams('low', 'https://api.openai.com/v1', 'o4-mini')).toEqual({
      reasoning_effort: 'low'
    })
    expect(buildReasoningParams('high', 'https://api.openai.com/v1', 'o4-mini')).toEqual({
      reasoning_effort: 'high'
    })
    expect(buildReasoningParams('none', 'https://api.deepseek.com/v1', 'custom-model')).toEqual({
      reasoning_effort: 'none',
      thinking: { type: 'disabled' }
    })
    expect(buildReasoningParams('low', 'https://proxy.local/v1', 'deepseek-reasoner')).toEqual({
      reasoning_effort: 'low',
      thinking: { type: 'enabled' }
    })
    expect(buildReasoningParams('high', 'https://proxy.local/v1', 'DeepSeek-R1')).toEqual({
      reasoning_effort: 'high',
      thinking: { type: 'enabled' }
    })
    expect(
      buildReasoningParams(
        'none',
        'https://dashscope.aliyuncs.com/compatible-mode/v1',
        'qwen3.7-plus'
      )
    ).toEqual({ enable_thinking: false })
    expect(
      buildReasoningParams(
        'low',
        'https://dashscope.aliyuncs.com/compatible-mode/v1',
        'qwen3.7-plus'
      )
    ).toEqual({ enable_thinking: true, thinking_budget: 256 })
    expect(buildReasoningParams('high', 'https://proxy.local/v1', 'qwen3-max')).toEqual({
      enable_thinking: true
    })
    expect(
      buildReasoningParams('none', 'https://ark.cn-beijing.volces.com/api/v3', 'doubao-seed-1-6')
    ).toEqual({
      reasoning_effort: 'none',
      thinking: { type: 'disabled' }
    })
    expect(
      buildReasoningParams('low', 'https://open.bigmodel.cn/api/paas/v4', 'glm-4.5')
    ).toEqual({
      reasoning_effort: 'low',
      thinking: { type: 'enabled' }
    })
  })

  it('retries streamChat once without reasoning params when server returns 400 unsupported parameter', async () => {
    let attempt = 0
    const { baseUrl, requests } = await startMockServer((req, res) => {
      attempt += 1
      if (attempt === 1) {
        expect(req.body.reasoning_effort).toBe('none')
        expect(req.body.thinking).toEqual({ type: 'disabled' })
        res.writeHead(400, { 'Content-Type': 'application/json' })
        res.end(
          JSON.stringify({
            error: { message: 'Unknown parameter: reasoning_effort is not supported' }
          })
        )
        return
      }

      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive'
      })
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'fallback ok' } }] })}\n\n`)
      res.write('data: [DONE]\n\n')
      res.end()
    })

    const client = new OpenAiLlmClient()
    const chunks: string[] = []
    const full = await client.streamChat(
      {
        baseUrl,
        apiKey: 'sk-fallback',
        model: 'deepseek-chat',
        reasoningEffort: 'none',
        messages: [{ role: 'user', content: 'hi' }]
      },
      (chunk) => chunks.push(chunk)
    )

    expect(full).toBe('fallback ok')
    expect(chunks).toEqual(['fallback ok'])
    expect(requests).toHaveLength(2)
    expect(requests[1].body.reasoning_effort).toBeUndefined()
    expect(requests[1].body.thinking).toBeUndefined()
  })

  it('emits onReasoningDelta for reasoning_content and reasoning SSE fields', async () => {
    const { baseUrl } = await startMockServer((_req, res) => {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive'
      })
      const frames = [
        { choices: [{ delta: { reasoning_content: '先分析复杂度' } }] },
        { choices: [{ delta: { reasoning: '，再给结论' } }] },
        { choices: [{ delta: { content: '时间复杂度 O(n)' } }] }
      ]
      for (const frame of frames) {
        res.write(`data: ${JSON.stringify(frame)}\n\n`)
      }
      res.write('data: [DONE]\n\n')
      res.end()
    })

    const client = new OpenAiLlmClient()
    const reasoningChunks: string[] = []
    const answerChunks: string[] = []

    const full = await client.streamChat(
      {
        baseUrl,
        apiKey: 'sk-reason',
        model: 'deepseek-reasoner',
        reasoningEffort: 'high',
        onReasoningDelta: (chunk) => reasoningChunks.push(chunk),
        messages: [{ role: 'user', content: '分析复杂度' }]
      },
      (chunk) => answerChunks.push(chunk)
    )

    expect(reasoningChunks).toEqual(['先分析复杂度', '，再给结论'])
    expect(answerChunks).toEqual(['时间复杂度 O(n)'])
    expect(full).toBe('时间复杂度 O(n)')
  })

  it('retries completeChat once without reasoning params on 422 unrecognized field', async () => {
    let attempt = 0
    const { baseUrl, requests } = await startMockServer((_req, res) => {
      attempt += 1
      if (attempt === 1) {
        res.writeHead(422, { 'Content-Type': 'application/json' })
        res.end(
          JSON.stringify({
            error: { message: 'Unrecognized request argument supplied: reasoning_effort' }
          })
        )
        return
      }
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(
        JSON.stringify({
          id: 'chatcmpl-3',
          object: 'chat.completion',
          created: 1700000000,
          model: 'gpt-4o-mini',
          choices: [{ index: 0, message: { role: 'assistant', content: 'DONE' }, finish_reason: 'stop' }]
        })
      )
    })

    const client = new OpenAiLlmClient()
    const output = await client.completeChat({
      baseUrl,
      apiKey: 'sk-complete-fallback',
      model: 'gpt-4o-mini',
      reasoningEffort: 'low',
      messages: [{ role: 'user', content: 'ping' }]
    })

    expect(output).toBe('DONE')
    expect(requests).toHaveLength(2)
    expect(requests[0].body.reasoning_effort).toBe('low')
    expect(requests[1].body.reasoning_effort).toBeUndefined()
  })
})
