import type { LlmConnectionTestResult } from '@shared/domain'
import type { LlmClientPort, LlmResolvedConfig, LlmStreamRequest } from '../../src/main/core/ports'

export class FakeLlmClient implements LlmClientPort {
  public streamRequests: LlmStreamRequest[] = []
  public testRequests: LlmResolvedConfig[] = []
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

  async streamChat(request: LlmStreamRequest, onDelta: (chunk: string) => void): Promise<string> {
    this.streamRequests.push(request)
    if (this.nextError) {
      throw this.nextError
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

  async testConnection(config: LlmResolvedConfig): Promise<LlmConnectionTestResult> {
    this.testRequests.push(config)
    return this.nextTestResult
  }
}
