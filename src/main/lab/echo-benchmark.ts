import { AdaptiveEchoGate, computePcmRms, type AdaptiveEchoGateOptions } from '../core/echo-gate'

export interface EchoBenchmarkResult {
  label: string
  pureEchoLeakRate: number
  agcEchoLeakRate: number
  doubleTalkDropRate: number
  headphoneDropRate: number
  echoActiveFrames: number
  agcActiveFrames: number
  doubleTalkActiveFrames: number
  headphoneActiveFrames: number
}

const FRAME_MS = 40
const FRAME_BYTES = FRAME_MS * 32

function scalePcm(source: Buffer, gain: number): Buffer {
  const out = Buffer.allocUnsafe(source.length)
  for (let i = 0; i < source.length; i += 2) {
    const s = Math.round(source.readInt16LE(i) * gain)
    out.writeInt16LE(Math.max(-32768, Math.min(32767, s)), i)
  }
  return out
}

function mixPcm(nearEnd: Buffer, farEnd: Buffer, farGain: number): Buffer {
  const out = Buffer.allocUnsafe(nearEnd.length)
  for (let i = 0; i < nearEnd.length; i += 2) {
    const s = Math.round(nearEnd.readInt16LE(i) + farEnd.readInt16LE(i) * farGain)
    out.writeInt16LE(Math.max(-32768, Math.min(32767, s)), i)
  }
  return out
}

export function evaluateEchoGateCorpus(
  label: string,
  systemPcm: Buffer,
  nearEndPcm: Buffer,
  options?: AdaptiveEchoGateOptions
): EchoBenchmarkResult {
  const len = Math.min(systemPcm.length, nearEndPcm.length)
  const totalFrames = Math.floor(len / FRAME_BYTES)
  const delayFrames = 2 // 80ms acoustic propagation delay
  const zeroFrame = Buffer.alloc(FRAME_BYTES)

  // 1. Pure speaker echo (30% coupling, 80ms delay)
  const gEcho = new AdaptiveEchoGate(options)
  let echoActiveFrames = 0
  let echoLeaked = 0
  for (let f = 0; f < totalFrames; f += 1) {
    const t = f * FRAME_MS
    const sys = systemPcm.subarray(f * FRAME_BYTES, (f + 1) * FRAME_BYTES)
    const delayedSys =
      f >= delayFrames
        ? systemPcm.subarray((f - delayFrames) * FRAME_BYTES, (f - delayFrames + 1) * FRAME_BYTES)
        : zeroFrame
    const echo = scalePcm(delayedSys, 0.3)
    gEcho.onSystemPcm(sys, t)
    const res = gEcho.processMicPcm(echo, t)
    if (computePcmRms(echo) >= 0.012) {
      echoActiveFrames += 1
      if (!res.muted) echoLeaked += 1
    }
  }

  // 2. Heavy AGC-boosted speaker echo (quiet system loopback 0.15x, mic echo 1.0x => ~6.7x ratio)
  const gAgc = new AdaptiveEchoGate(options)
  let agcActiveFrames = 0
  let agcLeaked = 0
  for (let f = 0; f < totalFrames; f += 1) {
    const t = f * FRAME_MS
    const sys = scalePcm(systemPcm.subarray(f * FRAME_BYTES, (f + 1) * FRAME_BYTES), 0.15)
    const delayedSys =
      f >= delayFrames
        ? systemPcm.subarray((f - delayFrames) * FRAME_BYTES, (f - delayFrames + 1) * FRAME_BYTES)
        : zeroFrame
    const agcEcho = scalePcm(delayedSys, 0.9)
    gAgc.onSystemPcm(sys, t)
    const res = gAgc.processMicPcm(agcEcho, t)
    if (computePcmRms(sys) >= 0.003 && computePcmRms(agcEcho) >= 0.015) {
      agcActiveFrames += 1
      if (!res.muted) agcLeaked += 1
    }
  }

  // 3. Normal-volume near-end double-talk on speakers (warmed up on 1.2s of pure speaker echo)
  const gDoubleTalk = new AdaptiveEchoGate(options)
  const warmupFrames = Math.min(30, totalFrames)
  for (let f = 0; f < warmupFrames; f += 1) {
    const t = f * FRAME_MS
    const sys = systemPcm.subarray(f * FRAME_BYTES, (f + 1) * FRAME_BYTES)
    const delayedSys =
      f >= delayFrames
        ? systemPcm.subarray((f - delayFrames) * FRAME_BYTES, (f - delayFrames + 1) * FRAME_BYTES)
        : zeroFrame
    gDoubleTalk.onSystemPcm(sys, t)
    gDoubleTalk.processMicPcm(scalePcm(delayedSys, 0.3), t)
  }
  let doubleTalkActiveFrames = 0
  let doubleTalkDropped = 0
  for (let f = warmupFrames; f < totalFrames; f += 1) {
    const t = f * FRAME_MS
    const sys = systemPcm.subarray(f * FRAME_BYTES, (f + 1) * FRAME_BYTES)
    const delayedSys = systemPcm.subarray(
      (f - delayFrames) * FRAME_BYTES,
      (f - delayFrames + 1) * FRAME_BYTES
    )
    const near = nearEndPcm.subarray(f * FRAME_BYTES, (f + 1) * FRAME_BYTES)
    const mixed = mixPcm(near, delayedSys, 0.3)
    const sysRms = gDoubleTalk.onSystemPcm(sys, t)
    const res = gDoubleTalk.processMicPcm(mixed, t)
    if (sysRms >= 0.008 && computePcmRms(near) >= 0.03) {
      doubleTalkActiveFrames += 1
      if (res.muted) doubleTalkDropped += 1
    }
  }

  // 4. Headphone double-talk (near-zero coupling)
  const gHeadphone = new AdaptiveEchoGate(options)
  for (let f = 0; f < warmupFrames; f += 1) {
    const t = f * FRAME_MS
    const sys = systemPcm.subarray(f * FRAME_BYTES, (f + 1) * FRAME_BYTES)
    gHeadphone.onSystemPcm(sys, t)
    gHeadphone.processMicPcm(scalePcm(sys, 0.002), t)
  }
  let headphoneActiveFrames = 0
  let headphoneDropped = 0
  for (let f = warmupFrames; f < totalFrames; f += 1) {
    const t = f * FRAME_MS
    const sys = systemPcm.subarray(f * FRAME_BYTES, (f + 1) * FRAME_BYTES)
    const near = nearEndPcm.subarray(f * FRAME_BYTES, (f + 1) * FRAME_BYTES)
    const sysRms = gHeadphone.onSystemPcm(sys, t)
    const res = gHeadphone.processMicPcm(near, t)
    if (sysRms >= 0.008 && computePcmRms(near) >= 0.02) {
      headphoneActiveFrames += 1
      if (res.muted) headphoneDropped += 1
    }
  }

  return {
    label,
    pureEchoLeakRate: echoActiveFrames ? echoLeaked / echoActiveFrames : 0,
    agcEchoLeakRate: agcActiveFrames ? agcLeaked / agcActiveFrames : 0,
    doubleTalkDropRate: doubleTalkActiveFrames ? doubleTalkDropped / doubleTalkActiveFrames : 0,
    headphoneDropRate: headphoneActiveFrames ? headphoneDropped / headphoneActiveFrames : 0,
    echoActiveFrames,
    agcActiveFrames,
    doubleTalkActiveFrames,
    headphoneActiveFrames
  }
}
