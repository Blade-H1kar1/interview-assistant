import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { extractLlmUsage } from '../../src/main/adapters/openai-llm-client'
import { appendLlmResponseLog, flushLlmDebugLogs, writeLlmRequestLog } from '../../src/main/core/llm-debug-logger'
import { runBatchAblation, type AblationRunSpec } from '../../src/main/lab/cli-ablation'
import type { LabScenarioManifest } from '../../src/main/lab/fixtures'
import { estimateUsageCostCny } from '../../src/main/lab/providers'

const tempDir = mkdtempSync(join(tmpdir(), 'lab-ablation-test-'))

afterAll(() => {
  rmSync(tempDir, { recursive: true, force: true })
})

describe('缓存观测与命令行多场景批量消融', () => {
  it('解析 OpenAI / DeepSeek 前缀缓存用量字段、估算成本并写入调试日志', async () => {
    const openaiUsage = extractLlmUsage({
      prompt_tokens: 2000,
      completion_tokens: 200,
      total_tokens: 2200,
      prompt_tokens_details: { cached_tokens: 1500 }
    })
    expect(openaiUsage).toEqual({
      promptTokens: 2000,
      completionTokens: 200,
      totalTokens: 2200,
      cachedPromptTokens: 1500
    })

    const deepseekUsage = extractLlmUsage({
      prompt_tokens: 1000,
      completion_tokens: 100,
      total_tokens: 1100,
      prompt_cache_hit_tokens: 800
    })
    expect(deepseekUsage?.cachedPromptTokens).toBe(800)

    const cost = estimateUsageCostCny('qwen3.7-plus', openaiUsage!)
    expect(cost).toBeDefined()
    expect(cost!).toBeGreaterThan(0)

    const logDir = join(tempDir, 'llm-logs')
    const logPath = writeLlmRequestLog({
      logDir,
      timestamp: new Date('2026-01-01T00:00:00Z'),
      requestId: 'req-cache-1',
      sessionId: 's1',
      sessionTitle: '缓存测试',
      sequenceNo: 1,
      triggerType: 'silence',
      baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
      model: 'qwen3.7-plus',
      answerMode: 'standard',
      answerStyle: 'default',
      enableSkipGate: true,
      sourceBadges: [],
      messages: [{ role: 'user', content: '你好' }]
    })
    appendLlmResponseLog(logPath, {
      status: 'done',
      rawAnswer: '核心要点',
      timing: { ttftMs: 120, totalMs: 500 },
      usage: openaiUsage!
    })
    await flushLlmDebugLogs()
    const content = readFileSync(logPath!, 'utf8')
    expect(content).toContain('cached=1500 (hit=75.0%)')
  })

  it('声明式多场景语料清单支持超过 8 组配置的命令行批量消融，中文标签不覆盖产物文件', async () => {
    const audioPath = join(tempDir, 'custom-audio.pcm')
    writeFileSync(audioPath, Buffer.alloc(6000 * 32))

    const manifest: LabScenarioManifest = {
      scenarios: [
        {
          id: 'custom-java',
          name: '自定义 Java 追问场景',
          kind: 'custom',
          audioMixPath: audioPath,
          reference: [
            { start: 0, end: 1200, speaker: 'interviewer', text: '介绍一下你的订单优化项目？' },
            { start: 1500, end: 3500, speaker: 'me', text: '我主要优化了索引和缓存。' },
            { start: 3800, end: 5000, speaker: 'interviewer', text: '那缓存击穿怎么防？' }
          ]
        }
      ]
    }

    const runs: AblationRunSpec[] = Array.from({ length: 10 }, (_, idx) => ({
      label: `中文实验组${idx + 1}`,
      scenarioId: 'custom-java',
      config: {
        scene: 0,
        capture: idx % 2 === 0 ? 'dual' : 'mic',
        mode: 'offline',
        silence: 200 + idx * 50,
        voiceprint: false,
        threshold: 0.55,
        speakerAI: false,
        polish: 'off',
        model: '',
        effort: 'none',
        answer: 'standard',
        budget: 10000
      }
    }))

    const outDir = join(tempDir, 'ablation-out')
    const result = await runBatchAblation({ runs, manifest, outputDir: outDir })

    expect(result.totalRuns).toBe(10)
    expect(result.rows).toHaveLength(10)
    expect(result.rows.every((r) => r.status === 'done')).toBe(true)
    expect(existsSync(join(outDir, 'ablation-summary.json'))).toBe(true)
    expect(existsSync(join(outDir, 'ablation-summary.md'))).toBe(true)
    expect(existsSync(join(outDir, '01-1.json'))).toBe(true)
    expect(existsSync(join(outDir, '10-10.json'))).toBe(true)
    expect(result.markdown).toContain('自定义 Java 追问场景')
    expect(result.markdown).toContain('字准率')
    expect(result.markdown).toContain('说话人准')
    expect(result.markdown).toContain('中文实验组10')
  })
})
