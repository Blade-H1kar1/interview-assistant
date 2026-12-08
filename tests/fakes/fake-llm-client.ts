import type { LlmConnectionTestResult } from '@shared/domain'
import type {
  LlmClientPort,
  LlmCompleteRequest,
  LlmResolvedConfig,
  LlmStreamRequest
} from '../../src/main/core/ports'

export type FakeStreamHandler = (
  request: LlmStreamRequest,
  onDelta: (chunk: string) => void
) => Promise<string>

export type FakeCompleteHandler = (request: LlmCompleteRequest) => Promise<string>

export interface ControlledLlmStream {
  readonly request: LlmStreamRequest
  readonly aborted: boolean
  emitReasoningChunk(chunk: string): void
  emitChunk(chunk: string): void
  finish(finalText?: string): void
  fail(error: Error): void
}

export class FakeLlmClient implements LlmClientPort {
  public streamRequests: LlmStreamRequest[] = []
  public completeRequests: LlmCompleteRequest[] = []
  public testRequests: LlmResolvedConfig[] = []
  public nextStreamHandlers: FakeStreamHandler[] = []
  public nextCompleteHandlers: FakeCompleteHandler[] = []
  public nextCompleteResponses: string[] = []
  public nextCompleteError: Error | null = null
  public nextReasoningChunks: string[] = []
  public nextChunks: string[] = [
    '### 核心要点\n- 先说结论：通过事件循环与微任务队列保证异步非阻塞。\n\n',
    '### 展开详述\n在我的项目实践里，我会区分宏任务和微任务，避免长耗时同步计算阻塞渲染。'
  ]
  public nextError: Error | null = null
  public nextTestResult: LlmConnectionTestResult = {
    ok: true,
    message: '连接成功',
    latencyMs: 42
  }

  enqueueControlledStream(): Promise<ControlledLlmStream> {
    let resolveReady!: (ctrl: ControlledLlmStream) => void
    const readyPromise = new Promise<ControlledLlmStream>((resolve) => {
      resolveReady = resolve
    })

    this.nextStreamHandlers.push((request, onDelta) => {
      return new Promise<string>((resolve, reject) => {
        let full = ''
        let settled = false

        const settle = (fn: () => void): void => {
          if (settled) return
          settled = true
          fn()
        }

        const onAbort = (): void => {
          const err = new Error('The operation was aborted')
          err.name = 'AbortError'
          settle(() => reject(err))
        }

        if (request.signal?.aborted) {
          onAbort()
          return
        }
        request.signal?.addEventListener('abort', onAbort, { once: true })

        resolveReady({
          request,
          get aborted(): boolean {
            return Boolean(request.signal?.aborted)
          },
          emitReasoningChunk(chunk: string): void {
            request.onReasoningDelta?.(chunk)
          },
          emitChunk(chunk: string): void {
            full += chunk
            onDelta(chunk)
          },
          finish(finalText?: string): void {
            request.signal?.removeEventListener('abort', onAbort)
            settle(() => resolve(finalText ?? full))
          },
          fail(error: Error): void {
            request.signal?.removeEventListener('abort', onAbort)
            settle(() => reject(error))
          }
        })
      })
    })

    return readyPromise
  }

  async streamChat(request: LlmStreamRequest, onDelta: (chunk: string) => void): Promise<string> {
    this.streamRequests.push(request)
    const customHandler = this.nextStreamHandlers.shift()
    if (customHandler) {
      return customHandler(request, onDelta)
    }

    if (this.nextError) {
      throw this.nextError
    }

    for (const reasoningChunk of this.nextReasoningChunks) {
      if (request.signal?.aborted) {
        break
      }
      request.onReasoningDelta?.(reasoningChunk)
    }

    let full = ''
    for (const chunk of this.nextChunks) {
      if (request.signal?.aborted) {
        break
      }
      full += chunk
      onDelta(chunk)
    }
    return full
  }

  async completeChat(request: LlmCompleteRequest): Promise<string> {
    this.completeRequests.push(request)
    const customHandler = this.nextCompleteHandlers.shift()
    if (customHandler) {
      return customHandler(request)
    }

    if (this.nextCompleteError) {
      throw this.nextCompleteError
    }

    if (this.nextCompleteResponses.length > 0) {
      return this.nextCompleteResponses.shift()!
    }

    return 'INTERVIEWER'
  }

  async testConnection(config: LlmResolvedConfig): Promise<LlmConnectionTestResult> {
    this.testRequests.push(config)
    return this.nextTestResult
  }
}
