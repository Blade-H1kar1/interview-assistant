import { describe, expect, it } from 'vitest'
import { AdaptiveEchoGate, computePcmRms } from '../../src/main/core/echo-gate'

function makeSinePcm(durationMs: number, amplitude: number): Buffer {
  const sampleCount = Math.floor(durationMs * 16)
  const buf = Buffer.allocUnsafe(sampleCount * 2)
  for (let i = 0; i < sampleCount; i += 1) {
    const sample = Math.round(Math.sin((2 * Math.PI * 440 * i) / 16_000) * amplitude)
    buf.writeInt16LE(Math.max(-32768, Math.min(32767, sample)), i * 2)
  }
  return buf
}

describe('AdaptiveEchoGate — dual-mode acoustic echo gating', () => {
  it('passes mic audio through untouched when system audio is silent', () => {
    const gate = new AdaptiveEchoGate()
    const silentSys = makeSinePcm(40, 0)
    const micSpeech = makeSinePcm(40, 6000)

    gate.onSystemPcm(silentSys, 1000)
    const result = gate.processMicPcm(micSpeech, 1000)

    expect(result.muted).toBe(false)
    expect(result.pcm.equals(micSpeech)).toBe(true)
  })

  it('mutes speaker echo during active system playback and reverberation hangover, then resumes after hangover', () => {
    const gate = new AdaptiveEchoGate({ hangoverMs: 300 })
    const sysSpeech = makeSinePcm(40, 12_000) // RMS ~ 0.26
    const speakerEcho = makeSinePcm(40, 3_600) // ~30% coupled echo

    // System actively speaking
    gate.onSystemPcm(sysSpeech, 1000)
    const duringActive = gate.processMicPcm(speakerEcho, 1000)
    expect(duringActive.muted).toBe(true)
    expect(computePcmRms(duringActive.pcm)).toBeLessThan(0.002)
    expect(duringActive.pcm.length).toBe(speakerEcho.length)

    // System stops, still within 300ms hangover window (t = 1200ms)
    gate.onSystemPcm(makeSinePcm(40, 0), 1200)
    const duringHangover = gate.processMicPcm(makeSinePcm(40, 1_500), 1200)
    expect(duringHangover.muted).toBe(true)
    expect(computePcmRms(duringHangover.pcm)).toBeLessThan(0.002)

    // Hangover expires (t = 1350ms > 1000 + 300)
    gate.onSystemPcm(makeSinePcm(40, 0), 1350)
    const afterHangover = gate.processMicPcm(makeSinePcm(40, 4_000), 1350)
    expect(afterHangover.muted).toBe(false)
    expect(computePcmRms(afterHangover.pcm)).toBeGreaterThan(0.05)
  })

  it('adapts to headphone environment (near-zero coupling) and allows immediate barge-in', () => {
    const gate = new AdaptiveEchoGate()
    const sysSpeech = makeSinePcm(40, 12_000)
    const micNoiseFloor = makeSinePcm(40, 30) // ~0.0006 RMS on headphones

    // Several frames of system audio while mic hears only noise floor => coupling drops near 0
    for (let i = 0; i < 10; i += 1) {
      const t = 1000 + i * 40
      gate.onSystemPcm(sysSpeech, t)
      gate.processMicPcm(micNoiseFloor, t)
    }
    expect(gate.getCouplingGain()).toBeLessThan(0.06)

    // User speaks softly while interviewer is still talking on headphones => passes 100%
    const softUserSpeech = makeSinePcm(40, 1_200) // ~0.026 RMS
    gate.onSystemPcm(sysSpeech, 1440)
    const bargeIn = gate.processMicPcm(softUserSpeech, 1440)
    expect(bargeIn.muted).toBe(false)
    expect(bargeIn.pcm.equals(softUserSpeech)).toBe(true)
  })

  it('allows strong near-field double-talk barge-in even under speaker playback', () => {
    const gate = new AdaptiveEchoGate()
    const sysSpeech = makeSinePcm(40, 10_000)
    const speakerEcho = makeSinePcm(40, 2_500) // ~25% coupling

    for (let i = 0; i < 6; i += 1) {
      const t = 2000 + i * 40
      gate.onSystemPcm(sysSpeech, t)
      expect(gate.processMicPcm(speakerEcho, t).muted).toBe(true)
    }

    // Candidate speaks loudly right next to the microphone while speaker is playing
    const loudNearFieldSpeech = makeSinePcm(40, 22_000)
    gate.onSystemPcm(sysSpeech, 2280)
    const bargeIn = gate.processMicPcm(loudNearFieldSpeech, 2280)
    expect(bargeIn.muted).toBe(false)
    expect(bargeIn.pcm.equals(loudNearFieldSpeech)).toBe(true)
  })

  it('mutes heavily AGC-boosted speaker echo (up to 10x system loopback RMS) from the first 100ms chunk', () => {
    const gate = new AdaptiveEchoGate()
    const sysSpeech = makeSinePcm(100, 600) // quiet Windows loopback (~0.013 RMS)
    const agcBoostedEcho = makeSinePcm(100, 5_000) // ~8x louder due to mic AGC (~0.108 RMS)

    gate.onSystemPcm(sysSpeech, 1000)
    const first = gate.processMicPcm(agcBoostedEcho, 1050)
    expect(first.muted).toBe(true)
    expect(computePcmRms(first.pcm)).toBeLessThan(0.002)
    expect(gate.isSuppressingSpeakerEcho(1050)).toBe(true)

    gate.onSystemPcm(sysSpeech, 1100)
    const second = gate.processMicPcm(agcBoostedEcho, 1180)
    expect(second.muted).toBe(true)
    expect(computePcmRms(second.pcm)).toBeLessThan(0.002)
  })

  it('does not prematurely drop to headphone mode during initial 180ms speaker propagation delay', () => {
    const gate = new AdaptiveEchoGate({ acousticDelayWindowMs: 180 })
    const sysSpeech = makeSinePcm(40, 12_000)
    const micSilence = makeSinePcm(40, 20)
    const delayedSpeakerEcho = makeSinePcm(40, 3_600)

    // First 120ms: speaker sound has not yet reached the mic (acoustic + driver delay)
    for (let i = 0; i < 4; i += 1) {
      const t = 1000 + i * 40
      gate.onSystemPcm(sysSpeech, t)
      const res = gate.processMicPcm(micSilence, t)
      expect(res.muted).toBe(true)
    }
    // Coupling must remain in speaker range, not prematurely dropped to headphone mode
    expect(gate.getCouplingGain()).toBeGreaterThan(0.5)

    // At t=1160ms, delayed speaker echo arrives at mic -> still cleanly suppressed
    gate.onSystemPcm(makeSinePcm(40, 0), 1160)
    const delayed = gate.processMicPcm(delayedSpeakerEcho, 1160)
    expect(delayed.muted).toBe(true)
    expect(computePcmRms(delayed.pcm)).toBeLessThan(0.002)
  })
})
