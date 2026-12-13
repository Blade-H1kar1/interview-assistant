export interface AdaptiveEchoGateOptions {
  systemActiveThreshold?: number
  hangoverMs?: number
  acousticDelayWindowMs?: number
  bargeInMultiplier?: number
  speakerBargeInMinRms?: number
  convergedBargeInMinRms?: number
  bargeInHoldMs?: number
  noiseFloorRms?: number
  initialCouplingGain?: number
  maxCouplingGain?: number
  couplingEmaAlpha?: number
  envelopeDecayAlpha?: number
}

export interface MicGateResult {
  pcm: Buffer
  muted: boolean
  micRms: number
  systemEnvelopeRms: number
  couplingGain: number
}

const DEFAULT_SYSTEM_ACTIVE_THRESHOLD = 0.0025
const DEFAULT_HANGOVER_MS = 200
const DEFAULT_ACOUSTIC_DELAY_WINDOW_MS = 180
const DEFAULT_BARGE_IN_MULTIPLIER = 1.75
const DEFAULT_SPEAKER_BARGE_IN_MIN_RMS = 0.22
const DEFAULT_CONVERGED_BARGE_IN_MIN_RMS = 0.055
const DEFAULT_BARGE_IN_HOLD_MS = 200
const DEFAULT_NOISE_FLOOR_RMS = 0.005
const DEFAULT_INITIAL_COUPLING_GAIN = 2.5
const DEFAULT_MAX_COUPLING_GAIN = 12.0
const DEFAULT_COUPLING_EMA_ALPHA = 0.3
const HEADPHONE_FAST_DROP_ALPHA = 0.65
const HEADPHONE_DROP_MIN_SYSTEM_RMS = 0.025
const HEADPHONE_DROP_SUSTAINED_MS = 160
const COUPLING_CONVERGED_MIN_SAMPLES = 5
const NORMAL_SPEAKER_MAX_COUPLING = 1.2
const BARGE_IN_HOLD_NOISE_MULT = 2
const BARGE_IN_HOLD_ECHO_MULT = 1.15
const DEFAULT_ENVELOPE_DECAY_ALPHA = 0.88
const HEADPHONE_COUPLING_CUTOFF = 0.08
const SOFT_ATTENUATION_GAIN = 0.004

interface SystemEnvelopeSample {
  timestampMs: number
  rms: number
}

export function computePcmRms(pcm: Buffer): number {
  const sampleCount = Math.floor(pcm.length / 2)
  if (sampleCount <= 0) return 0
  let sumSq = 0
  for (let i = 0; i < sampleCount; i += 1) {
    const sample = pcm.readInt16LE(i * 2)
    sumSq += sample * sample
  }
  return Math.sqrt(sumSq / sampleCount) / 32768
}

function attenuatePcm(pcm: Buffer, gain: number): Buffer {
  const out = Buffer.allocUnsafe(pcm.length)
  const sampleCount = Math.floor(pcm.length / 2)
  for (let i = 0; i < sampleCount; i += 1) {
    const sample = pcm.readInt16LE(i * 2)
    out.writeInt16LE(Math.trunc(sample * gain), i * 2)
  }
  if (pcm.length % 2 === 1) {
    out[pcm.length - 1] = 0
  }
  return out
}

export class AdaptiveEchoGate {
  private readonly systemActiveThreshold: number
  private readonly hangoverMs: number
  private readonly acousticDelayWindowMs: number
  private readonly bargeInMultiplier: number
  private readonly speakerBargeInMinRms: number
  private readonly convergedBargeInMinRms: number
  private readonly bargeInHoldMs: number
  private readonly noiseFloorRms: number
  private readonly initialCouplingGain: number
  private readonly maxCouplingGain: number
  private readonly couplingEmaAlpha: number
  private readonly envelopeDecayAlpha: number

  private systemEnvelopeRms = 0
  private lastSystemActiveAtMs: number | null = null
  private systemActiveSinceMs: number | null = null
  private systemHistory: SystemEnvelopeSample[] = []
  private couplingGain: number
  private couplingSamples = 0
  private quietSystemStartMs: number | null = null
  private lastBargeInAtMs: number | null = null
  private lastMicMuted = false

  constructor(options?: AdaptiveEchoGateOptions) {
    this.systemActiveThreshold = options?.systemActiveThreshold ?? DEFAULT_SYSTEM_ACTIVE_THRESHOLD
    this.hangoverMs = options?.hangoverMs ?? DEFAULT_HANGOVER_MS
    this.acousticDelayWindowMs = options?.acousticDelayWindowMs ?? DEFAULT_ACOUSTIC_DELAY_WINDOW_MS
    this.bargeInMultiplier = options?.bargeInMultiplier ?? DEFAULT_BARGE_IN_MULTIPLIER
    this.speakerBargeInMinRms = options?.speakerBargeInMinRms ?? DEFAULT_SPEAKER_BARGE_IN_MIN_RMS
    this.convergedBargeInMinRms = options?.convergedBargeInMinRms ?? DEFAULT_CONVERGED_BARGE_IN_MIN_RMS
    this.bargeInHoldMs = options?.bargeInHoldMs ?? DEFAULT_BARGE_IN_HOLD_MS
    this.noiseFloorRms = options?.noiseFloorRms ?? DEFAULT_NOISE_FLOOR_RMS
    this.initialCouplingGain = options?.initialCouplingGain ?? DEFAULT_INITIAL_COUPLING_GAIN
    this.maxCouplingGain = options?.maxCouplingGain ?? DEFAULT_MAX_COUPLING_GAIN
    this.couplingEmaAlpha = options?.couplingEmaAlpha ?? DEFAULT_COUPLING_EMA_ALPHA
    this.envelopeDecayAlpha = options?.envelopeDecayAlpha ?? DEFAULT_ENVELOPE_DECAY_ALPHA
    this.couplingGain = this.initialCouplingGain
  }

  onSystemPcm(chunk: Buffer, nowMs: number): number {
    const rms = computePcmRms(chunk)
    this.pruneHistory(nowMs)
    if (rms >= this.systemActiveThreshold) {
      if (this.systemActiveSinceMs === null) {
        this.systemActiveSinceMs = nowMs
      }
      this.systemEnvelopeRms = Math.max(rms, this.systemEnvelopeRms * this.envelopeDecayAlpha)
      this.lastSystemActiveAtMs = nowMs
      this.systemHistory.push({ timestampMs: nowMs, rms })
    } else if (
      this.lastSystemActiveAtMs !== null &&
      nowMs - this.lastSystemActiveAtMs <= this.hangoverMs
    ) {
      this.systemEnvelopeRms *= this.envelopeDecayAlpha
    } else {
      this.systemEnvelopeRms = 0
      this.lastSystemActiveAtMs = null
      this.systemActiveSinceMs = null
    }
    return rms
  }

  processMicPcm(chunk: Buffer, nowMs: number): MicGateResult {
    const micRms = computePcmRms(chunk)
    const activeSystemRef = this.getEffectiveSystemEnvelope(nowMs)
    if (activeSystemRef <= 0) {
      this.quietSystemStartMs = null
      this.lastBargeInAtMs = null
      this.lastMicMuted = false
      return {
        pcm: chunk,
        muted: false,
        micRms,
        systemEnvelopeRms: 0,
        couplingGain: this.couplingGain
      }
    }

    const isHeadphoneMode = this.couplingGain < HEADPHONE_COUPLING_CUTOFF

    // Headphone environment (near-zero acoustic coupling): allow any real mic speech immediately
    if (isHeadphoneMode && micRms > this.noiseFloorRms) {
      this.lastMicMuted = false
      return {
        pcm: chunk,
        muted: false,
        micRms,
        systemEnvelopeRms: activeSystemRef,
        couplingGain: this.couplingGain
      }
    }

    const expectedEchoRms = activeSystemRef * this.couplingGain
    const effectiveMinRms =
      this.couplingSamples >= COUPLING_CONVERGED_MIN_SAMPLES &&
      this.couplingGain < NORMAL_SPEAKER_MAX_COUPLING
        ? this.convergedBargeInMinRms
        : this.speakerBargeInMinRms
    const bargeInThreshold = Math.max(effectiveMinRms, expectedEchoRms * this.bargeInMultiplier)
    const inBargeInHold =
      this.lastBargeInAtMs !== null &&
      nowMs - this.lastBargeInAtMs <= this.bargeInHoldMs &&
      micRms > Math.max(this.noiseFloorRms * BARGE_IN_HOLD_NOISE_MULT, expectedEchoRms * BARGE_IN_HOLD_ECHO_MULT)

    // Near-field double-talk barge-in on speakers (with brief holdover across syllable dips)
    if (!isHeadphoneMode && (micRms > bargeInThreshold || inBargeInHold)) {
      this.quietSystemStartMs = null
      if (micRms > bargeInThreshold) {
        this.lastBargeInAtMs = nowMs
      }
      this.lastMicMuted = false
      return {
        pcm: chunk,
        muted: false,
        micRms,
        systemEnvelopeRms: activeSystemRef,
        couplingGain: this.couplingGain
      }
    }

    this.updateCouplingEstimate(micRms, activeSystemRef, nowMs)

    this.lastMicMuted = true
    return {
      pcm: attenuatePcm(chunk, SOFT_ATTENUATION_GAIN),
      muted: true,
      micRms,
      systemEnvelopeRms: activeSystemRef,
      couplingGain: this.couplingGain
    }
  }

  isSuppressingSpeakerEcho(nowMs: number): boolean {
    return this.lastMicMuted && this.hasSpeakerEchoRisk(nowMs)
  }

  hasSpeakerEchoRisk(nowMs: number): boolean {
    return this.couplingGain >= HEADPHONE_COUPLING_CUTOFF && this.getEffectiveSystemEnvelope(nowMs) > 0
  }

  getCouplingGain(): number {
    return this.couplingGain
  }

  reset(): void {
    this.systemEnvelopeRms = 0
    this.lastSystemActiveAtMs = null
    this.systemActiveSinceMs = null
    this.systemHistory = []
    this.couplingGain = this.initialCouplingGain
    this.couplingSamples = 0
    this.quietSystemStartMs = null
    this.lastBargeInAtMs = null
    this.lastMicMuted = false
  }

  private updateCouplingEstimate(micRms: number, activeSystemRef: number, nowMs: number): void {
    if (
      this.lastSystemActiveAtMs === null ||
      nowMs - this.lastSystemActiveAtMs > Math.min(250, this.hangoverMs)
    ) {
      return
    }
    if (micRms <= this.noiseFloorRms && activeSystemRef >= HEADPHONE_DROP_MIN_SYSTEM_RMS) {
      this.quietSystemStartMs ??= nowMs
    } else {
      this.quietSystemStartMs = null
    }
    const observedRatio = Math.min(this.maxCouplingGain, micRms / activeSystemRef)
    if (micRms > this.noiseFloorRms) {
      this.couplingGain =
        (1 - this.couplingEmaAlpha) * this.couplingGain + this.couplingEmaAlpha * observedRatio
      this.couplingSamples += 1
      return
    }
    const systemSustainedMs =
      this.systemActiveSinceMs !== null ? nowMs - this.systemActiveSinceMs : 0
    const quietSustainedMs =
      this.quietSystemStartMs !== null ? nowMs - this.quietSystemStartMs : 0
    if (
      quietSustainedMs >= HEADPHONE_DROP_SUSTAINED_MS &&
      systemSustainedMs >= this.acousticDelayWindowMs
    ) {
      this.couplingGain =
        (1 - HEADPHONE_FAST_DROP_ALPHA) * this.couplingGain +
        HEADPHONE_FAST_DROP_ALPHA * observedRatio
    }
  }

  private pruneHistory(nowMs: number): void {
    const cutoff = nowMs - Math.max(this.acousticDelayWindowMs, this.hangoverMs)
    while (this.systemHistory.length > 0 && this.systemHistory[0].timestampMs < cutoff) {
      this.systemHistory.shift()
    }
  }

  private getEffectiveSystemEnvelope(nowMs: number): number {
    this.pruneHistory(nowMs)
    if (this.lastSystemActiveAtMs === null || this.systemEnvelopeRms <= 0) {
      return 0
    }
    const elapsed = nowMs - this.lastSystemActiveAtMs
    if (elapsed > this.hangoverMs) {
      this.systemEnvelopeRms = 0
      this.lastSystemActiveAtMs = null
      this.systemActiveSinceMs = null
      return 0
    }

    let delayedPeakRms = 0
    const delayCutoff = nowMs - this.acousticDelayWindowMs
    for (const sample of this.systemHistory) {
      if (sample.timestampMs >= delayCutoff && sample.rms > delayedPeakRms) {
        delayedPeakRms = sample.rms
      }
    }

    const baseEnvelope = Math.max(this.systemEnvelopeRms, delayedPeakRms)
    if (elapsed <= 0) {
      return baseEnvelope
    }
    // Linearly taper envelope across reverberation hangover window
    const decayFactor = Math.max(0.25, 1 - (elapsed / this.hangoverMs) * 0.75)
    return baseEnvelope * decayFactor
  }
}
