import { afterEach, expect, it, vi } from 'vitest'
import { OpenAiLlmClient } from '../../src/main/adapters/openai-llm-client'

const request = {
  baseUrl: 'https://api.openai.com/v1', apiKey: 'fake', model: 'test',
  openAiFastMode: true, messages: [], reasoningEffort: 'low' as const
}

afterEach(() => vi.unstubAllGlobals())

function mockRequests(reject?: (attempt: number) => Response | undefined) {
  const bodies: Record<string, unknown>[] = []
  vi.stubGlobal('fetch', async (_url: unknown, init: RequestInit) => {
    const body = JSON.parse(String(init.body))
    bodies.push(body)
    const error = reject?.(bodies.length)
    if (error) return error
    if (!body.stream) return Response.json({ choices: [] })
    return new Response('data: {"choices":[{"delta":{"content":"ok"}}]}\n\ndata: [DONE]\n\n', {
      headers: { 'Content-Type': 'text/event-stream' }
    })
  })
  return bodies
}

it('requests Fast only on opted-in official text streams, even with cached clients', async () => {
  const bodies = mockRequests()
  const client = new OpenAiLlmClient()
  await client.streamChat(request, () => {})
  await client.streamChat({ ...request, openAiFastMode: false }, () => {})
  await client.streamChat({ ...request, baseUrl: 'https://api.openai.com.example.org/v1' }, () => {})
  await client.streamChat({
    ...request, messages: [{ role: 'user', content: [
      { type: 'image_url', image_url: { url: 'data:image/png;base64,AA==' } }
    ] }]
  }, () => {})
  await client.testConnection(request)
  await client.completeChat(request)
  expect(bodies).toHaveLength(6)
  expect(bodies[0].service_tier).toBe('fast')
  for (const body of bodies.slice(1)) expect(body).not.toHaveProperty('service_tier')
})

it.each([400, 422])('drops just the unsupported service tier on HTTP %i', async status => {
  const bodies = mockRequests(attempt => attempt === 1 ? Response.json({
    error: { code: 'unsupported_value', param: 'service_tier', message: 'Unsupported value' }
  }, { status }) : undefined)
  const deltas: string[] = []
  await new OpenAiLlmClient().streamChat(request, text => deltas.push(text))
  expect(bodies).toHaveLength(2)
  expect(bodies[0].service_tier).toBe('fast')
  expect(bodies[1]).not.toHaveProperty('service_tier')
  expect(bodies[0]).toEqual({ ...bodies[1], service_tier: 'fast' })
  expect(deltas).toEqual(['ok'])
})

it('does not retry a rate limit as a tier rejection', async () => {
  const bodies = mockRequests(() => Response.json({
    error: { param: 'service_tier', message: 'Rate limit' }
  }, { status: 429 }))
  await expect(new OpenAiLlmClient().streamChat(request, () => {})).rejects.toThrow('429')
  expect(bodies).toHaveLength(1)
})

it('does not re-enable Fast when the next request also rejects a reasoning option', async () => {
  const bodies = mockRequests(attempt => {
    const param = ['service_tier', 'reasoning_effort'][attempt - 1]
    if (param) return Response.json({
      error: { param, message: 'Unsupported parameter ' + param }
    }, { status: 400 })
  })
  await new OpenAiLlmClient().streamChat(request, () => {})
  expect(bodies.map(body => body.service_tier)).toEqual(['fast', undefined, undefined])
  expect(bodies.map(body => body.reasoning_effort)).toEqual(['low', 'low', undefined])
})
