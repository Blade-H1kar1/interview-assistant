import { describe, expect, it } from 'vitest'
import { reviewFollowup } from '../../src/main/core/voiceprint-followup'
import type { AsrTranscriptCallbackEvent } from '../../src/main/core/ports'
import type { VoiceprintScoreResult } from '../../src/main/core/voiceprint-inference'

function makeScore(similarity: number, decision: VoiceprintScoreResult['decision'], activeSpeechMs = 1500): VoiceprintScoreResult {
  return {
    similarity,
    threshold: 0.55,
    decision,
    activeSpeechMs
  }
}

describe('单麦尾部复核边界场景', () => {
  it('候选人前句含「怎么」等词时，不会抢占并遮蔽末尾的真实面试官追问', async () => {
    const event: AsrTranscriptCallbackEvent = {
      text: '我先做了压测。然后看了怎么优化。那重复发送呢？',
      isFinal: true,
      startMs: 0,
      endMs: 6000,
      words: [
        { text: '我先做了压测。', startMs: 0, endMs: 1800 },
        { text: '然后看了怎么优化。', startMs: 1850, endMs: 4200 },
        { text: '那重复发送呢？', startMs: 4350, endMs: 6000 }
      ]
    }
    const pcm = Buffer.alloc(6000 * 32)
    const result = await reviewFollowup(event, pcm, async (slice) =>
      slice.length > 3000 * 32 ? makeScore(0.85, 'me') : makeScore(0.2, 'interviewer')
    )
    expect(result).toEqual({
      text: '那重复发送呢？',
      startMs: 4350,
      endMs: 6000,
      speaker: 'interviewer'
    })
  })

  it('前句有句号且后续陈述句与追问之间存在 >=120ms 停顿时，从停顿点切出尾句', async () => {
    const event: AsrTranscriptCallbackEvent = {
      text: '我先做了压测。然后加了联合索引那重复发送呢？',
      isFinal: true,
      startMs: 0,
      endMs: 6000,
      words: [
        { text: '我先做了压测。', startMs: 0, endMs: 1800 },
        { text: '然后加了联合索引', startMs: 1850, endMs: 4200 },
        { text: '那重复发送呢？', startMs: 4400, endMs: 6000 }
      ]
    }
    const pcm = Buffer.alloc(6000 * 32)
    const slicedMs: number[] = []
    const result = await reviewFollowup(event, pcm, async (slice) => {
      slicedMs.push(slice.length / 32)
      return slice.length > 3000 * 32 ? makeScore(0.85, 'me') : makeScore(0.18, 'interviewer')
    })
    expect(slicedMs).toEqual([4400, 1600])
    expect(result).toEqual({
      text: '那重复发送呢？',
      startMs: 4400,
      endMs: 6000,
      speaker: 'interviewer'
    })
  })
})
