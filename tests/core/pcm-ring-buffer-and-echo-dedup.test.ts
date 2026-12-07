import { describe, expect, it } from 'vitest'
import { PcmRingBuffer } from '../../src/main/core/pcm-ring-buffer'
import { EchoDeduplicator, calculateNormalizedSimilarity } from '../../src/main/core/echo-dedup'

function makeConstantPcm(durationMs: number, sampleValue: number): Buffer {
  // 16kHz, 16-bit mono => 16 samples per ms => 32 bytes per ms
  const sampleCount = Math.floor(durationMs * 16)
  const buf = Buffer.allocUnsafe(sampleCount * 2)
  for (let i = 0; i < sampleCount; i += 1) {
    buf.writeInt16LE(sampleValue, i * 2)
  }
  return buf
}

describe('PcmRingBuffer — 30s 16kHz in-memory PCM ring buffer', () => {
  it('stores appended PCM chunks in memory and slices accurately by [startMs, endMs]', () => {
    const ring = new PcmRingBuffer({ maxDurationMs: 30_000 })
    ring.append(makeConstantPcm(1000, 100))
    ring.append(makeConstantPcm(1000, 200))
    ring.append(makeConstantPcm(1000, 300))

    expect(ring.getTotalDurationMs()).toBe(3000)

    const sliceMid = ring.sliceByMs(1000, 2000)
    expect(sliceMid.length).toBe(1000 * 32)
    expect(sliceMid.readInt16LE(0)).toBe(200)
    expect(sliceMid.readInt16LE(sliceMid.length - 2)).toBe(200)

    const sliceCross = ring.sliceByMs(1500, 2500)
    expect(sliceCross.length).toBe(1000 * 32)
    expect(sliceCross.readInt16LE(0)).toBe(200)
    expect(sliceCross.readInt16LE(sliceCross.length - 2)).toBe(300)
  })

  it('retains only the latest 30 seconds after wrap-around and clamps out-of-window slices', () => {
    const ring = new PcmRingBuffer({ maxDurationMs: 30_000 })

    // Append 35 seconds: first 20s value=111, next 15s value=222
    for (let i = 0; i < 20; i += 1) {
      ring.append(makeConstantPcm(1000, 111))
    }
    for (let i = 0; i < 15; i += 1) {
      ring.append(makeConstantPcm(1000, 222))
    }

    expect(ring.getTotalDurationMs()).toBe(35_000)

    // Requested [0, 4000] is older than earliest available (5000ms) => empty
    expect(ring.sliceByMs(0, 4000).length).toBe(0)

    // Requested [3000, 10000] clamps to [5000, 10000] => 5000ms of value 111
    const clamped = ring.sliceByMs(3000, 10_000)
    expect(clamped.length).toBe(5000 * 32)
    expect(clamped.readInt16LE(0)).toBe(111)

    // Latest 5 seconds [30000, 35000] => value 222
    const latest = ring.sliceByMs(30_000, 35_000)
    expect(latest.length).toBe(5000 * 32)
    expect(latest.readInt16LE(0)).toBe(222)
    expect(latest.readInt16LE(latest.length - 2)).toBe(222)

    ring.clear()
    expect(ring.getTotalDurationMs()).toBe(0)
    expect(ring.sliceByMs(0, 1000).length).toBe(0)
  })

  it('preserves slice alignment when a single appended chunk exceeds the 30s capacity', () => {
    const ring = new PcmRingBuffer({ maxDurationMs: 30_000 })
    ring.append(makeConstantPcm(5_000, 10))
    // Oversized 35s chunk: first 20s=333, trailing 15s=444
    const oversized = Buffer.concat([makeConstantPcm(20_000, 333), makeConstantPcm(15_000, 444)])
    ring.append(oversized)

    expect(ring.getTotalDurationMs()).toBe(40_000)
    // Earliest retained is 10_000ms..40_000ms => [10s..25s]=333, [25s..40s]=444
    const early = ring.sliceByMs(10_000, 12_000)
    expect(early.length).toBe(2000 * 32)
    expect(early.readInt16LE(0)).toBe(333)

    const late = ring.sliceByMs(38_000, 40_000)
    expect(late.length).toBe(2000 * 32)
    expect(late.readInt16LE(0)).toBe(444)
    expect(late.readInt16LE(late.length - 2)).toBe(444)
  })
})

describe('EchoDeduplicator — cross-channel speaker echo suppression', () => {
  it('flags high-similarity mic text within 5s window as echo and allows distinct or expired text', () => {
    const dedup = new EchoDeduplicator({ windowMs: 5000, similarityThreshold: 0.65 })

    dedup.recordInterviewerSegment('请介绍一下你在上一个项目中如何优化 React 渲染性能的？', 10_000)

    // Slight ASR variation picked up by mic 1.2s later => echo
    expect(
      dedup.isEcho('请介绍一下你在上一个项目中如何优化 react 渲染性能', 11_200)
    ).toBe(true)

    // Candidate's own distinct answer => not echo
    expect(
      dedup.isEcho('我们主要通过虚拟列表和 memo 减少不必要的重渲染', 12_500)
    ).toBe(false)

    // Same text after 5s window expires => not echo
    expect(
      dedup.isEcho('请介绍一下你在上一个项目中如何优化 React 渲染性能的', 16_000)
    ).toBe(false)
  })

  it('computes normalized similarity ignoring punctuation and whitespace', () => {
    expect(calculateNormalizedSimilarity('Hello, World!', 'hello world')).toBe(1)
    expect(calculateNormalizedSimilarity('Redis 缓存穿透怎么办？', 'Redis缓存穿透怎么办')).toBe(1)
    expect(calculateNormalizedSimilarity('分布式锁实现', '浏览器事件循环')).toBeLessThan(0.3)
  })

  it('suppresses mic interim matching active system interim or concatenated recent interviewer segments', () => {
    const dedup = new EchoDeduplicator({ windowMs: 8000, micRetractWindowMs: 5000 })

    dedup.updateSystemInterim('请讲一下你在高并发场景下怎么设计限流方案', 1000)
    expect(dedup.shouldSuppressMicInterim('高并发场景下怎么设计限流', 1200)).toBe(true)
    expect(dedup.shouldSuppressMicInterim('我这边用的是令牌桶算法', 1300)).toBe(false)

    // Cross-sentence split mismatch: interviewer split into two segments, mic picked up across boundary
    dedup.recordInterviewerSegment('请介绍一下 React Fiber', 2000)
    dedup.recordInterviewerSegment('以及它是如何实现可中断渲染的', 3200)
    expect(dedup.isEcho('React Fiber 以及它是如何实现可中断渲染的', 3500)).toBe(true)
  })

  it('retracts earlier mic final when matching interviewer final arrives shortly after, while protecting high-confidence me segments', () => {
    const dedup = new EchoDeduplicator({ windowMs: 8000, micRetractWindowMs: 5000 })

    // Mic finalized 500ms before system audio (echo without high-confidence me)
    dedup.recordMicSegment('mic-echo-1', '请介绍一下 Redis 持久化机制', 10_000, false)
    // Candidate genuinely repeated a phrase with high-confidence me voiceprint
    dedup.recordMicSegment('mic-real-me', 'Redis 持久化机制', 10_200, true)
    // Distinct candidate answer
    dedup.recordMicSegment('mic-distinct', '我们线上用的是混合持久化模式', 10_300, false)

    const retracted = dedup.recordInterviewerFinalAndFindRetractions(
      '请介绍一下 Redis 持久化机制以及它们的优缺点？',
      10_600
    )

    expect(retracted).toEqual(['mic-echo-1'])
  })
})
