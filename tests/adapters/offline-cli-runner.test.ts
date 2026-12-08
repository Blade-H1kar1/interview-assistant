import { describe, expect, it } from 'vitest'
import {
  CLI_ENGINE_PRESETS,
  OfflineCliRunner,
  parseCliCommand,
  stripAnsi
} from '../../src/main/adapters/offline-cli-runner'

function buildNodeCommand(script: string): string {
  const escapedScript = script.replace(/"/g, '\\"')
  return `"${process.execPath}" -e "${escapedScript}"`
}

describe('OfflineCliRunner', () => {
  it('parses quoted executables and arguments safely', () => {
    expect(parseCliCommand(CLI_ENGINE_PRESETS.codex.defaultCommand)).toEqual({
      executable: 'codex',
      args: ['exec', '--sandbox', 'read-only', '-']
    })

    expect(
      parseCliCommand('"C:\\Program Files\\Codex CLI\\codex.cmd" exec --label "read only" -')
    ).toEqual({
      executable: 'C:\\Program Files\\Codex CLI\\codex.cmd',
      args: ['exec', '--label', 'read only', '-']
    })

    expect(parseCliCommand("agy -p 'hello world'")).toEqual({
      executable: 'agy',
      args: ['-p', 'hello world']
    })

    expect(() => parseCliCommand('   ')).toThrow(/未配置离线 CLI 命令/)
    expect(() => parseCliCommand('codex "unclosed')).toThrow(/引号未闭合/)
  })

  it('strips ANSI CSI and OSC escape sequences', () => {
    const raw = '\x1b[32m结论：\x1b[0m\x1b[1;34mKafka 顺序消息\x1b[0m\x1b]0;title\x07'
    expect(stripAnsi(raw)).toBe('结论：Kafka 顺序消息')
  })

  it('spawns a real node process, pipes prompt via stdin, and strips ANSI output', async () => {
    const runner = new OfflineCliRunner()
    const script =
      "const chunks=[];process.stdin.on('data',c=>chunks.push(c));process.stdin.on('end',()=>{const input=Buffer.concat(chunks).toString('utf8');process.stdout.write('\\x1b[36mECHO:' + input + '\\x1b[0m\\n');});"

    const output = await runner.runPrompt({
      engine: 'custom',
      customCommand: buildNodeCommand(script),
      prompt: '请总结 Kafka 分区有序性 & 消费组重平衡'
    })

    expect(output).toBe('ECHO:请总结 Kafka 分区有序性 & 消费组重平衡')
  })

  it('rejects with timeout error when child process exceeds timeoutMs', async () => {
    const runner = new OfflineCliRunner()
    const script = 'setTimeout(() => { process.stdout.write("too late"); }, 5000);'

    await expect(
      runner.runPrompt({
        engine: 'custom',
        customCommand: buildNodeCommand(script),
        prompt: 'wait',
        timeoutMs: 120
      })
    ).rejects.toThrow(/超时/)
  })

  it('rejects when AbortSignal cancels the running child process', async () => {
    const runner = new OfflineCliRunner()
    const controller = new AbortController()
    const script = 'setTimeout(() => { process.stdout.write("never"); }, 5000);'

    setTimeout(() => controller.abort(), 80)

    await expect(
      runner.runPrompt({
        engine: 'custom',
        customCommand: buildNodeCommand(script),
        prompt: 'abort me',
        signal: controller.signal,
        timeoutMs: 5000
      })
    ).rejects.toThrow(/取消/)
  })

  it('throws descriptive error on non-zero exit code with stderr snippet', async () => {
    const runner = new OfflineCliRunner()
    const script = "process.stderr.write('\\x1b[31mcli auth failed\\x1b[0m'); process.exit(2);"

    await expect(
      runner.runPrompt({
        engine: 'custom',
        customCommand: buildNodeCommand(script),
        prompt: 'test'
      })
    ).rejects.toThrow(/exit=2.*cli auth failed/)
  })

  it('throws descriptive error when process exits 0 with empty stdout', async () => {
    const runner = new OfflineCliRunner()
    const script = "process.stdout.write('   \\n\\t  ');"

    await expect(
      runner.runPrompt({
        engine: 'custom',
        customCommand: buildNodeCommand(script),
        prompt: 'empty'
      })
    ).rejects.toThrow(/返回内容为空/)
  })
})
