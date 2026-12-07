export interface AdaptiveEchoGateOptions {
  systemActiveThreshold?: number
  hangoverMs?: number
  bargeInMultiplier?: number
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

const DEFAULT_SYSTEM_ACTIVE_THRESHOLD = 0.008
const DEFAULT_HANGOVER_MS = 300
const DEFAULT_BARGE_IN_MULTIPLIER = 1.85
const DEFAULT_NOISE_FLOOR_RMS = 0.004
const DEFAULT_INITIAL_COUPLING_GAIN = 0.35
const DEFAULT_MAX_COUPLING_GAIN = 1.5
const DEFAULT_COUPLING_EMA_ALPHA = 0.25
const DEFAULT_ENVELOPE_DECAY_ALPHA = 0.82
const HEADPHONE_COUPLING_CUTOFF = 0.06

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

export class AdaptiveEchoGate {
  private readonly systemActiveThreshold: number
  private readonly hangoverMs: number
  private readonly bargeInMultiplier: number
  private readonly noiseFloorRms: number
  private readonly initialCouplingGain: number
  private readonly maxCouplingGain: number
  private readonly couplingEmaAlpha: number
  private readonly envelopeDecayAlpha: number

  private systemEnvelopeRms = 0
  private lastSystemActiveAtMs: number | null = null
  private couplingGain: number

  constructor(options?: AdaptiveEchoGateOptions) {
    this.systemActiveThreshold = options?.systemActiveThreshold ?? DEFAULT_SYSTEM_ACTIVE_THRESHOLD
    this.hangoverMs = options?.hangoverMs ?? DEFAULT_HANGOVER_MS
    this.bargeInMultiplier = options?.bargeInMultiplier ?? DEFAULT_BARGE_IN_MULTIPLIER
    this.noiseFloorRms = options?.noiseFloorRms ?? DEFAULT_NOISE_FLOOR_RMS
    this.initialCouplingGain = options?.initialCouplingGain ?? DEFAULT_INITIAL_COUPLING_GAIN
    this.maxCouplingGain = options?.maxCouplingGain ?? DEFAULT_MAX_COUPLING_GAIN
    this.couplingEmaAlpha = options?.couplingEmaAlpha ?? DEFAULT_COUPLING_EMA_ALPHA
    this.envelopeDecayAlpha = options?.envelopeDecayAlpha ?? DEFAULT_ENVELOPE_DECAY_ALPHA
    this.couplingGain = this.initialCouplingGain
  }

  onSystemPcm(chunk: Buffer, nowMs: number): number {
    const rms = computePcmRms(chunk)
    if (rms >= this.systemActiveThreshold) {
      this.systemEnvelopeRms = Math.max(rms, this.systemEnvelopeRms * this.envelopeDecayAlpha)
      this.lastSystemActiveAtMs = nowMs
    } else if (
      this.lastSystemActiveAtMs !== null &&
      nowMs - this.lastSystemActiveAtMs <= this.hangoverMs
    ) {
      this.systemEnvelopeRms *= this.envelopeDecayAlpha
    } else {
      this.systemEnvelopeRms = 0
      this.lastSystemActiveAtMs = null
    }
    return rms
  }

  processMicPcm(chunk: Buffer, nowMs: number): MicGateResult {
    const micRms = computePcmRms(chunk)
    const activeSystemRef = this.getEffectiveSystemEnvelope(nowMs)
    if (activeSystemRef <= 0) {
      return {
        pcm: chunk,
        muted: false,
        micRms,
        systemEnvelopeRms: 0,
        couplingGain: this.couplingGain
      }
    }

    const expectedEchoRms = activeSystemRef * this.couplingGain
    const bargeInThreshold = Math.max(
      this.noiseFloorRms * 1.5,
      expectedEchoRms * this.bargeInMultiplier
    )

    // Near-field barge-in or headphone user speaking loudly above echo envelope
    if (micRms > bargeInThreshold) {
      return {
        pcm: chunk,
        muted: false,
        micRms,
        systemEnvelopeRms: activeSystemRef,
        couplingGain: this.couplingGain
      }
    }

    // Update acoustic coupling estimate conservatively only while system audio is actively speaking
    if (
      this.lastSystemActiveAtMs !== null &&
      nowMs - this.lastSystemActiveAtMs <= Math.min(120, this.hangoverMs)
    ) {
      const observedRatio = Math.min(this.maxCouplingGain, micRms / activeSystemRef)
      this.couplingGain =
        (1 - this.couplingEmaAlpha) * this.couplingGain + this.couplingEmaAlpha * observedRatio
    }

    // Headphone environment (near-zero acoustic coupling): never mute mic speech
    if (this.couplingGain < HEADPHONE_COUPLING_CUTOFF && micRms > this.noiseFloorRms) {
      return {
        pcm: chunk,
        muted: false,
        micRms,
        systemEnvelopeRms: activeSystemRef,
        couplingGain: this.couplingGain
      }
    }

    return {
      pcm: Buffer.alloc(chunk.length),
      muted: true,
      micRms,
      systemEnvelopeRms: activeSystemRef,
      couplingGain: this.couplingGain
    }
  }

  getCouplingGain(): number {
    return this.couplingGain
  }

  reset(): void {
    this.systemEnvelopeRms = 0
    this.lastSystemActiveAtMs = null
    this.couplingGain = this.initialCouplingGain
  }

  private getEffectiveSystemEnvelope(nowMs: number): number {
    if (this.lastSystemActiveAtMs === null || this.systemEnvelopeRms <= 0) {
      return 0
    }
    const elapsed = nowMs - this.lastSystemActiveAtMs
    if (elapsed > this.hangoverMs) {
      this.systemEnvelopeRms = 0
      this.lastSystemActiveAtMs = null
      return 0
    }
    if (elapsed <= 0) {
      return this.systemEnvelopeRms
    }
    // Linearly taper envelope across reverberation hangover window
    const decayFactor = Math.max(0.25, 1 - (elapsed / this.hangoverMs) * 0.75)
    return this.systemEnvelopeRms * decayFactor
  }
}
