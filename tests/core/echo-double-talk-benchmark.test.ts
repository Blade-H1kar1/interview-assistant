import { describe, expect, it } from 'vitest'
import { evaluateEchoGateCorpus } from '../../src/main/lab/echo-benchmark'
import { readTracks } from './bailian-capture'

describe('双路外放回声与正常音量双讲保真基线', () => {
  it('调优后的纯 TypeScript 自适应回声门控在真实百炼双轨上保持零回声泄漏并显著降低双讲丢字率', () => {
    const tracks = readTracks()
    // Offset mic by 10s relative to system so real candidate speech overlaps real interviewer speech
    const sys = tracks.system.subarray(0, 90_000 * 32)
    const near = tracks.mic.subarray(10_000 * 32, 100_000 * 32)

    const oldBaseline = evaluateEchoGateCorpus('old-defaults', sys, near, {
      bargeInMultiplier: 2.5,
      convergedBargeInMinRms: 0.22,
      bargeInHoldMs: 0
    })
    const tuned = evaluateEchoGateCorpus('tuned-defaults', sys, near)

    // Zero residual speaker echo & AGC-boosted echo leak
    expect(tuned.pureEchoLeakRate).toBeLessThanOrEqual(0.01)
    expect(tuned.agcEchoLeakRate).toBeLessThanOrEqual(0.01)
    // Headphone mode double-talk pass-through preserved
    expect(tuned.headphoneDropRate).toBeLessThanOrEqual(0.03)
    // Normal-volume double-talk drop rate drastically improved over old 0.22 floor
    expect(tuned.doubleTalkDropRate).toBeLessThanOrEqual(0.2)
    expect(tuned.doubleTalkDropRate).toBeLessThan(oldBaseline.doubleTalkDropRate - 0.5)
  })
})
