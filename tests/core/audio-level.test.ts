import { describe, expect, it } from 'vitest'
import { computeFloat32RmsLevel, computePcm16RmsLevel } from '@shared/audio-level'

function makeSineFloat32(amplitude: number, sampleCount = 1600): Float32Array {
  const samples = new Float32Array(sampleCount)
  for (let i = 0; i < sampleCount; i += 1) {
    samples[i] = Math.sin((2 * Math.PI * 440 * i) / 16000) * amplitude
  }
  return samples
}

function encodePcm16Le(samples: number[]): Uint8Array {
  const buffer = new ArrayBuffer(samples.length * 2)
  const view = new DataView(buffer)
  for (let i = 0; i < samples.length; i += 1) {
    view.setInt16(i * 2, samples[i], true)
  }
  return new Uint8Array(buffer)
}

describe('audio-level', () => {
  describe('computeFloat32RmsLevel', () => {
    it('returns 0 for empty input and silence', () => {
      expect(computeFloat32RmsLevel(new Float32Array(0))).toBe(0)
      expect(computeFloat32RmsLevel(new Float32Array(320))).toBe(0)
    })

    it('returns a perceptual mid-range level for normal speech sine amplitude', () => {
      const quiet = computeFloat32RmsLevel(makeSineFloat32(0.05))
      const normal = computeFloat32RmsLevel(makeSineFloat32(0.2))
      const loud = computeFloat32RmsLevel(makeSineFloat32(0.5))

      expect(quiet).toBeGreaterThan(0.1)
      expect(normal).toBeGreaterThan(0.2)
      expect(normal).toBeLessThan(0.7)
      expect(loud).toBeGreaterThan(normal)
      expect(loud).toBeLessThan(0.95)
    })

    it('returns 1 for full-scale clipping and clamps out-of-range samples', () => {
      const fullPos = new Float32Array(128).fill(1)
      const fullNeg = new Float32Array(128).fill(-1)
      const overdriven = new Float32Array(128).fill(2.5)

      expect(computeFloat32RmsLevel(fullPos)).toBe(1)
      expect(computeFloat32RmsLevel(fullNeg)).toBe(1)
      expect(computeFloat32RmsLevel(overdriven)).toBe(1)
    })
  })

  describe('computePcm16RmsLevel', () => {
    it('returns 0 for empty buffer, 1-byte buffer, and silence', () => {
      expect(computePcm16RmsLevel(new Uint8Array(0))).toBe(0)
      expect(computePcm16RmsLevel(new Uint8Array([0xff]))).toBe(0)
      expect(computePcm16RmsLevel(new Uint8Array(640))).toBe(0)
    })

    it('returns a perceptual mid-range level for normal speech sine wave', () => {
      const floatSine = makeSineFloat32(0.2, 800)
      const pcmSamples = Array.from(floatSine, (s) => Math.round(s * 0x7fff))
      const level = computePcm16RmsLevel(encodePcm16Le(pcmSamples))

      expect(level).toBeGreaterThan(0.2)
      expect(level).toBeLessThan(0.7)
    })

    it('returns 1 for full-scale positive and negative PCM16 clipping', () => {
      const posClip = encodePcm16Le(new Array(64).fill(32767))
      const negClip = encodePcm16Le(new Array(64).fill(-32768))

      expect(computePcm16RmsLevel(posClip)).toBe(1)
      expect(computePcm16RmsLevel(negClip)).toBe(1)
    })

    it('respects Uint8Array byteOffset when given a subarray view', () => {
      const full = encodePcm16Le([0, 0, 32767, 32767, 0, 0])
      const slice = full.subarray(4, 8)
      expect(computePcm16RmsLevel(slice)).toBe(1)
    })
  })
})
