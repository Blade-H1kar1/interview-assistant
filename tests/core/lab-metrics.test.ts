import { expect, it } from 'vitest'
import { evaluate } from '../../src/main/lab/metrics'
import type { LabEvent, LabReport } from '@shared/replay-lab'
import { formatAiDiagnosis } from '@shared/replay-lab-diagnosis'

it('合并的追问计作同一轮，候选人反问计作误触发，跳过结束语不计漏答', () => {
  const events: LabEvent[] = [
    { kind: 'reference', start: 0, end: 500, text: '你怎么做？', speaker: 'interviewer' },
    { kind: 'reference', start: 700, end: 1100, text: '举个例子。', speaker: 'interviewer' },
    { kind: 'reference', start: 1200, end: 1600, text: '可以用缓存吗？', speaker: 'me' },
    { kind: 'reference', start: 1700, end: 2100, text: '好，今天就聊到这里，谢谢你。', speaker: 'interviewer' },
    { kind: 'qa', start: 1150, end: 1500, text: '你怎么做？举个例子。', status: 'done', waitMs: 400, firstMs: 600 },
    { kind: 'qa', start: 1650, end: 1900, text: '可以用缓存吗？', status: 'done', waitMs: 500 },
    { kind: 'qa', start: 1950, end: 2050, text: '被打断的问题', status: 'aborted' }
  ]
  const result = evaluate(events, false)
  expect(result).toMatchObject({
    falseRate: 0.5,
    missedRate: 0,
    waitMs: 500,
    firstMs: 600,
    e2eFirstMs: 1000,
    qaCounts: { done: 2, skipped: 0, aborted: 1, error: 0 }
  })
  expect(result.diagnosis).toMatchObject({
    expectedTurns: 1,
    matchedTurns: 1,
    missedTurns: [],
    falseAnswers: [{ text: '可以用缓存吗？', reason: 'unmatched' }]
  })
  expect(result.accuracy).toBeUndefined()
})

it('按标准台词逐条计分，粘连吞掉的提问和没有转写的台词均计错', () => {
  const result = evaluate([
    { kind: 'reference', start: 0, end: 19000, speaker: 'me', text: '回答' },
    { kind: 'reference', start: 19000, end: 20000, speaker: 'interviewer', text: '追问' },
    { kind: 'reference', start: 20000, end: 21000, speaker: 'me', text: '漏句' },
    { kind: 'transcript', start: 0, end: 20000, speaker: 'me', text: '回答追问' }
  ], true)
  expect(result.speakerAccuracy).toBeCloseTo(1 / 3)
})

it('延迟取最近秩 P95 与最大值，端到端延迟只计同一问答内的成对数据', () => {
  const events: LabEvent[] = Array.from({ length: 20 }, (_, i) => ({
    kind: 'qa', start: i, end: i + 1, text: '问题', waitMs: 20 - i, firstMs: i * 2
  }))
  events.push({ kind: 'qa', start: 21, end: 22, text: '中止', waitMs: 6000 })
  expect(evaluate(events, false)).toMatchObject({
    waitMs: 11, waitP95Ms: 20, waitMaxMs: 6000,
    firstMs: 20, firstP95Ms: 36, firstMaxMs: 38,
    e2eFirstMs: 30, e2eFirstP95Ms: 38, e2eFirstMaxMs: 39
  })
})

it('精修不覆盖原始转写的评分', () => {
  const result = evaluate([
    { kind: 'reference', start: 0, end: 1000, text: '索引' },
    { kind: 'transcript', start: 0, end: 1000, text: '索影', corrected: '索引' }
  ], true)
  expect(result.rawAccuracy).toBe(0.5)
  expect(result.accuracy).toBe(1)
})

it('生成面向 AI 调试的诊断摘要，包含漏答窗口内的决策轨迹与重复触发标记', () => {
  const events: LabEvent[] = [
    { kind: 'reference', start: 1000, end: 2000, text: '讲一下索引失效的场景？', speaker: 'interviewer' },
    { kind: 'reference', start: 2100, end: 3000, text: '好的我来说一下。', speaker: 'me' },
    { kind: 'reference', start: 4000, end: 5000, text: '缓存雪崩怎么处理？', speaker: 'interviewer' },
    { kind: 'qa', start: 2050, end: 2500, text: '讲一下索引失效的场景？', status: 'done', waitMs: 300 },
    { kind: 'qa', start: 2600, end: 2900, text: '讲一下索引失效的场景？', status: 'done', waitMs: 350 },
    {
      kind: 'trace', start: 5100, end: 5100, stage: 'trigger', action: 'suppressed',
      reason: 'speaker_me', text: '缓存雪崩怎么处理？', detail: { similarity: 0.62 }
    }
  ]
  const { diagnosis, ...metrics } = evaluate(events, false)
  expect(diagnosis.missedTurns).toHaveLength(1)
  expect(diagnosis.falseAnswers).toMatchObject([{ reason: 'duplicate', matchedTurnIndex: 0 }])
  const report: LabReport = {
    id: 'diag-test',
    date: '2026-12-13T00:00:00.000Z',
    source: '模拟转写',
    offset: 0,
    duration: 6000,
    position: 6000,
    status: 'done',
    events,
    metrics: { ...metrics, tokens: 0, unknownUsage: 0 },
    diagnosis,
    config: {
      scene: 2, capture: 'mic', mode: 'offline', silence: 500, voiceprint: true,
      threshold: 0.55, speakerAI: false, polish: 'off', model: '', effort: 'low',
      answer: 'standard', budget: 1
    }
  }
  const md = formatAiDiagnosis(report, 'MySQL 索引与缓存')
  expect(md).toContain('漏触发轮次 (1)')
  expect(md).toContain('TRACE trigger.suppressed reason=speaker_me')
  expect(md).toContain('重复触发轮次 #1')
  expect(md).toContain('| 延迟 | 中位数 | P95 | 最大值 |')
  expect(md).toContain('| 触发等待延迟 | 350 ms | 350 ms | 350 ms |')
})
