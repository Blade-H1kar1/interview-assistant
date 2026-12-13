import { mkdirSync, writeFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import type { LabReport } from '@shared/replay-lab'
import { formatAiDiagnosis } from '@shared/replay-lab-diagnosis'
import { SherpaOnnxVoiceprintMatcher } from '../../src/main/adapters/sherpa-voiceprint-matcher'
import { loadScene } from '../../src/main/lab/fixtures'
import { runReplay } from '../../src/main/lab/engine'
import { evaluate } from '../../src/main/lab/metrics'

const label = process.env.LAB_BASELINE
if (label && !/^[a-z0-9-]+$/i.test(label)) throw new Error('回放基线名称只允许字母、数字与连字符')
it.runIf(!!label).each(['dual', 'mic'] as const)('全场缓存回放 %s', async capture => {
  const offlineStreamMs = capture === 'dual' ? 5500 : 0
  const { fixture, reference, offset, duration, cached, cache } = loadScene(0, capture)
  expect(cached).toBe(true)
  const report: LabReport = {
    id: `${label}-${capture}`, date: new Date().toISOString(), source: cache,
    duration, offset, position: 0, status: 'running', events: [...reference],
    metrics: { tokens: 0, unknownUsage: 0 },
    config: {
      capture, mode: 'offline', scene: 0, silence: 500,
      voiceprint: capture === 'mic', threshold: 0.55, speakerAI: false, polish: 'off',
      model: '', budget: 0, answer: 'standard', effort: 'none'
    }
  }
  const voiceprintMatcher = capture === 'mic'
    ? new SherpaOnnxVoiceprintMatcher({ modelsDir: process.env.LAB_VOICEPRINT_DIR! })
    : undefined
  await runReplay({ offlineStreamMs, report, fixture, voiceprintMatcher, signal: new AbortController().signal })
  expect(report.position).toBe(duration)
  expect(report.events.some(e => e.kind === 'qa' && e.waitMs != null)).toBe(true)
  if (voiceprintMatcher) expect(report.events.some(e => e.kind === 'transcript' && e.similarity != null)).toBe(true)
  const questions = report.events.filter(e => e.kind === 'qa')
  expect(questions[0].text).toContain('先说说你最近负责的项目')
  expect(questions[0].prompt).not.toContain('静默停顿门控')
  expect(questions.some(e => e.prompt?.includes('【结合项目】'))).toBe(false)
  const { diagnosis, ...metrics } = evaluate(report.events, true)
  expect(metrics.waitMaxMs).toBeLessThanOrEqual(capture === 'mic' ? 900 : 3131)
  if (capture === 'mic') {
    expect(diagnosis.matchedTurns).toBeGreaterThanOrEqual(11)
    expect(diagnosis.falseAnswers.length).toBeLessThanOrEqual(4)
    for (const question of ['你刚才说的200毫秒是平均值吗？', '那重复发送呢？', '那你会用什么？']) {
      expect(questions.filter(q => q.text === question)).toHaveLength(1)
    }
    expect(questions.some(q => q.text.includes('同一个业务流水号吗'))).toBe(false)
  }
  if (capture === 'dual') {
    expect(diagnosis.missedTurns).toHaveLength(0)
    expect(report.events.some(e => e.reason === 'queued_question_expired')).toBe(true)
  }
  report.status = 'done'
  report.diagnosis = diagnosis
  Object.assign(report.metrics, metrics)
  mkdirSync('test-results/lab/baselines', { recursive: true })
  const path = `test-results/lab/baselines/${report.id}`
  writeFileSync(path + '.json', JSON.stringify(report))
  writeFileSync(path + '.diag.md', formatAiDiagnosis(report, `Java 开发模拟面试（离线，模拟流持续 ${offlineStreamMs} ms）`))
}, 60000)
