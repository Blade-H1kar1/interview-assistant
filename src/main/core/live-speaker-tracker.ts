import type { Speaker } from '@shared/domain'
import { findEnergyValleyOffsetMs, hasActiveSpeech } from './pcm-vad'
import type { SpeakerClassification } from './voiceprint-service'

export type KnownSpeaker = 'me' | 'interviewer'

export type LiveSpeakerState =
  | { kind: 'uninitialized' }
  | { kind: 'locked'; speaker: KnownSpeaker; lastConfirmedMs: number }
  | {
      kind: 'pendingFlip'
      currentSpeaker: KnownSpeaker
      candidateSpeaker: KnownSpeaker
      confirmCount: number
      hasStrongEvidence: boolean
      firstDetectedMs: number
      lastConfirmedMs: number
    }

export type LiveSpeakerEvent =
  | { type: 'locked'; speaker: KnownSpeaker; atMs: number }
  | { type: 'flipped'; from: KnownSpeaker; to: KnownSpeaker; splitAtMs: number }

export interface LiveSpeakerTrackerOptions {
  classifyWindow: (pcmSlice: Buffer, minDurationMs: number) => SpeakerClassification | null
  windowMs?: number
  hopMs?: number
  confirmHops?: number
  minSpeechMs?: number
}

const DEFAULT_WINDOW_MS = 1100
const DEFAULT_HOP_MS = 350
const DEFAULT_CONFIRM_HOPS = 2
const DEFAULT_MIN_SPEECH_MS = 600
const VALLEY_SEARCH_RADIUS_MS = 350

export class LiveSpeakerTracker {
  private readonly classifyWindow: LiveSpeakerTrackerOptions['classifyWindow']
  private readonly windowMs: number
  private readonly hopMs: number
  private readonly confirmHops: number
  private readonly minSpeechMs: number

  private state: LiveSpeakerState = { kind: 'uninitialized' }
  private lastEvaluatedMs: number | null = null

  constructor(options: LiveSpeakerTrackerOptions) {
    this.classifyWindow = options.classifyWindow
    this.windowMs = options.windowMs ?? DEFAULT_WINDOW_MS
    this.hopMs = options.hopMs ?? DEFAULT_HOP_MS
    this.confirmHops = Math.max(1, options.confirmHops ?? DEFAULT_CONFIRM_HOPS)
    this.minSpeechMs = options.minSpeechMs ?? DEFAULT_MIN_SPEECH_MS
  }

  getState(): LiveSpeakerState {
    return this.state
  }

  getCurrentSpeaker(nowAudioMs?: number, maxStaleMs?: number): Speaker {
    if (this.state.kind === 'uninitialized') {
      return 'unknown'
    }
    if (
      nowAudioMs !== undefined &&
      maxStaleMs !== undefined &&
      nowAudioMs - this.state.lastConfirmedMs > maxStaleMs
    ) {
      return 'unknown'
    }
    return this.state.kind === 'locked' ? this.state.speaker : this.state.currentSpeaker
  }

  reset(): void {
    this.state = { kind: 'uninitialized' }
    this.lastEvaluatedMs = null
  }

  evaluate(
    totalDurationMs: number,
    sliceByMs: (startMs: number, endMs: number) => Buffer
  ): LiveSpeakerEvent | null {
    if (totalDurationMs < this.windowMs) {
      return null
    }
    if (this.lastEvaluatedMs !== null && totalDurationMs - this.lastEvaluatedMs < this.hopMs) {
      return null
    }

    this.lastEvaluatedMs = totalDurationMs
    const slice = sliceByMs(totalDurationMs - this.windowMs, totalDurationMs)
    if (!hasActiveSpeech(slice, this.minSpeechMs)) {
      return null
    }

    const classification = this.classifyWindow(slice, this.minSpeechMs)
    if (!classification || classification.speaker === 'unknown') {
      return null
    }

    const event = this.advance(classification.speaker, classification.confidence, totalDurationMs)
    if (event && event.type === 'flipped') {
      const searchStart = Math.max(0, event.splitAtMs - VALLEY_SEARCH_RADIUS_MS)
      const searchEnd = Math.min(totalDurationMs, event.splitAtMs + VALLEY_SEARCH_RADIUS_MS)
      if (searchEnd > searchStart) {
        const valleySlice = sliceByMs(searchStart, searchEnd)
        const valleyOffsetMs = findEnergyValleyOffsetMs(valleySlice, 0, searchEnd - searchStart)
        if (valleyOffsetMs !== null) {
          return {
            ...event,
            splitAtMs: Math.max(searchStart, Math.min(searchEnd, searchStart + valleyOffsetMs))
          }
        }
      }
    }
    return event
  }

  private advance(
    detected: KnownSpeaker,
    confidence: SpeakerClassification['confidence'],
    totalDurationMs: number
  ): LiveSpeakerEvent | null {
    const isStrong = confidence !== 'low'

    if (this.state.kind === 'uninitialized') {
      this.state = {
        kind: 'locked',
        speaker: detected,
        lastConfirmedMs: totalDurationMs
      }
      return {
        type: 'locked',
        speaker: detected,
        atMs: totalDurationMs
      }
    }

    if (this.state.kind === 'locked') {
      if (detected === this.state.speaker) {
        this.state = {
          kind: 'locked',
          speaker: detected,
          lastConfirmedMs: totalDurationMs
        }
        return null
      }

      const requiredHops = isStrong ? this.confirmHops : this.confirmHops + 1
      if (1 >= requiredHops) {
        const from = this.state.speaker
        const splitAtMs = Math.max(
          0,
          Math.round((this.state.lastConfirmedMs + totalDurationMs) / 2 - this.windowMs * 0.6)
        )
        this.state = {
          kind: 'locked',
          speaker: detected,
          lastConfirmedMs: totalDurationMs
        }
        return {
          type: 'flipped',
          from,
          to: detected,
          splitAtMs
        }
      }

      this.state = {
        kind: 'pendingFlip',
        currentSpeaker: this.state.speaker,
        candidateSpeaker: detected,
        confirmCount: 1,
        hasStrongEvidence: isStrong,
        firstDetectedMs: totalDurationMs,
        lastConfirmedMs: this.state.lastConfirmedMs
      }
      return null
    }

    if (detected === this.state.candidateSpeaker) {
      const nextCount = this.state.confirmCount + 1
      const hasStrongEvidence = this.state.hasStrongEvidence || isStrong
      const requiredHops = hasStrongEvidence ? this.confirmHops : this.confirmHops + 1
      if (nextCount >= requiredHops) {
        const from = this.state.currentSpeaker
        const to = this.state.candidateSpeaker
        const splitAtMs = Math.max(
          0,
          Math.round(
            (this.state.lastConfirmedMs + this.state.firstDetectedMs) / 2 - this.windowMs * 0.6
          )
        )
        this.state = {
          kind: 'locked',
          speaker: to,
          lastConfirmedMs: totalDurationMs
        }
        return {
          type: 'flipped',
          from,
          to,
          splitAtMs
        }
      }

      this.state = {
        ...this.state,
        confirmCount: nextCount,
        hasStrongEvidence
      }
      return null
    }

    this.state = {
      kind: 'locked',
      speaker: this.state.currentSpeaker,
      lastConfirmedMs: totalDurationMs
    }
    return null
  }
}
