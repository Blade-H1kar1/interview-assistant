import { spawn } from 'node:child_process'
import type { OfflineLlmEngine } from '@shared/domain'
import type { OfflineLlmPort, OfflineLlmRequest } from '../core/ports'

const DEFAULT_OFFLINE_CLI_TIMEOUT_MS = 60_000

export const CLI_ENGINE_PRESETS: Record<
  Exclude<OfflineLlmEngine, 'api'>,
  { defaultCommand: string }
> = {
  codex: { defaultCommand: 'codex exec --sandbox read-only -' },
  agy: { defaultCommand: 'agy -p' },
  custom: { defaultCommand: '' }
}

const ANSI_ESCAPE_PATTERN =
  // eslint-disable-next-line no-control-regex
  /\x1B(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1B]*(?:\x07|\x1B\\)|[@-Z\\-_])/g

export function stripAnsi(text: string): string {
  return text.replace(ANSI_ESCAPE_PATTERN, '')
}

export interface ParsedCliCommand {
  executable: string
  args: string[]
}

export function parseCliCommand(command: string): ParsedCliCommand {
  const trimmed = command.trim()
  if (!trimmed) {
    throw new Error('未配置离线 CLI 命令')
  }

  const tokens: string[] = []
  let current = ''
  let inToken = false
  let quote: '"' | "'" | null = null

  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i]

    if (quote === "'") {
      if (ch === "'") {
        quote = null
      } else {
        current += ch
      }
      continue
    }

    if (quote === '"') {
      if (ch === '\\' && trimmed[i + 1] === '"') {
        current += '"'
        i += 1
      } else if (ch === '"') {
        quote = null
      } else {
        current += ch
      }
      continue
    }

    if (ch === '"' || ch === "'") {
      quote = ch
      inToken = true
      continue
    }

    if (/\s/.test(ch)) {
      if (inToken) {
        tokens.push(current)
        current = ''
        inToken = false
      }
      continue
    }

    current += ch
    inToken = true
  }

  if (quote !== null) {
    throw new Error(`离线 CLI 命令引号未闭合：${trimmed}`)
  }

  if (inToken) {
    tokens.push(current)
  }

  if (tokens.length === 0 || !tokens[0]) {
    throw new Error('未配置离线 CLI 命令')
  }

  return {
    executable: tokens[0],
    args: tokens.slice(1)
  }
}

function quoteForWinCmd(arg: string): string {
  if (!arg) return '""'
  if (!/[\s"&|<>^()]/.test(arg)) return arg
  return `"${arg.replace(/"/g, '\\"')}"`
}

interface SpawnAttemptResult {
  stdout: string
  stderr: string
  exitCode: number | null
  signal: NodeJS.Signals | null
}

function isEnoentError(err: unknown): boolean {
  return Boolean(err && typeof err === 'object' && 'code' in err && (err as { code?: unknown }).code === 'ENOENT')
}

function runSpawnAttempt(
  parsed: ParsedCliCommand,
  prompt: string,
  options: {
    useWinShell: boolean
    timeoutMs: number
    signal?: AbortSignal
  }
): Promise<SpawnAttemptResult> {
  return new Promise<SpawnAttemptResult>((resolve, reject) => {
    if (options.signal?.aborted) {
      reject(new Error('离线 CLI 调用已取消'))
      return
    }

    const command = options.useWinShell ? quoteForWinCmd(parsed.executable) : parsed.executable
    const args = options.useWinShell ? parsed.args.map(quoteForWinCmd) : parsed.args

    const child = spawn(command, args, {
      shell: options.useWinShell,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe']
    })

    const stdoutChunks: Buffer[] = []
    const stderrChunks: Buffer[] = []
    let settled = false
    let timedOut = false
    let aborted = false

    const cleanup = (): void => {
      clearTimeout(timer)
      options.signal?.removeEventListener('abort', onAbort)
    }

    const finishError = (err: Error): void => {
      if (settled) return
      settled = true
      cleanup()
      reject(err)
    }

    const onAbort = (): void => {
      aborted = true
      child.kill()
      finishError(new Error('离线 CLI 调用已取消'))
    }

    const timer = setTimeout(() => {
      timedOut = true
      child.kill()
      finishError(new Error(`离线 CLI 执行超时（>${options.timeoutMs}ms）`))
    }, options.timeoutMs)

    options.signal?.addEventListener('abort', onAbort, { once: true })

    child.stdout.on('data', (chunk: Buffer | string) => {
      stdoutChunks.push(typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk)
    })

    child.stderr.on('data', (chunk: Buffer | string) => {
      stderrChunks.push(typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk)
    })

    child.stdin.on('error', () => {
      // Child may exit before consuming stdin; close/error handler will report the failure
    })

    child.on('error', (err) => {
      finishError(err)
    })

    child.on('close', (exitCode, signal) => {
      if (settled || timedOut || aborted) return
      settled = true
      cleanup()
      resolve({
        stdout: Buffer.concat(stdoutChunks).toString('utf8'),
        stderr: Buffer.concat(stderrChunks).toString('utf8'),
        exitCode,
        signal
      })
    })

    child.stdin.end(prompt, 'utf8')
  })
}

export class OfflineCliRunner implements OfflineLlmPort {
  async runPrompt(request: OfflineLlmRequest): Promise<string> {
    const commandString =
      request.customCommand?.trim() || CLI_ENGINE_PRESETS[request.engine].defaultCommand
    const parsed = parseCliCommand(commandString)
    const timeoutMs = request.timeoutMs ?? DEFAULT_OFFLINE_CLI_TIMEOUT_MS
    const isWinBatch = process.platform === 'win32' && /\.(cmd|bat)$/i.test(parsed.executable)

    let attempt: SpawnAttemptResult
    try {
      attempt = await runSpawnAttempt(parsed, request.prompt, {
        useWinShell: isWinBatch,
        timeoutMs,
        signal: request.signal
      })
    } catch (err) {
      if (
        process.platform === 'win32' &&
        !isWinBatch &&
        !/\.exe$/i.test(parsed.executable) &&
        isEnoentError(err)
      ) {
        attempt = await runSpawnAttempt(parsed, request.prompt, {
          useWinShell: true,
          timeoutMs,
          signal: request.signal
        })
      } else {
        const message = err instanceof Error ? err.message : String(err)
        throw new Error(`离线 CLI 启动失败（${parsed.executable}）：${message}`)
      }
    }

    if (attempt.exitCode !== 0) {
      const stderrText = stripAnsi(attempt.stderr).trim()
      const detail = stderrText ? `：${stderrText.slice(0, 300)}` : ''
      throw new Error(
        `离线 CLI 执行失败（exit=${attempt.exitCode ?? 'null'}${attempt.signal ? `, signal=${attempt.signal}` : ''}）${detail}`
      )
    }

    const output = stripAnsi(attempt.stdout).trim()
    if (!output) {
      throw new Error(`离线 CLI 返回内容为空（${parsed.executable}）`)
    }

    return output
  }
}
