const HPF_ALPHA = 0.969
const TARGET_RMS = 0.1
const MIN_NORM_RMS = 1e-4
const MIN_NORM_GAIN = 0.25
const MAX_NORM_GAIN = 8.0

export function conditionRealAudioSamples(samples: Float32Array): Float32Array {
  const len = samples.length
  if (len === 0) return new Float32Array(0)

  const filtered = new Float32Array(len)
  let prevX = samples[0]
  let prevY = 0
  let sumSq = 0

  for (let i = 0; i < len; i += 1) {
    const x = samples[i]
    const y = HPF_ALPHA * (prevY + x - prevX)
    filtered[i] = y
    prevX = x
    prevY = y
    sumSq += y * y
  }

  const rms = Math.sqrt(sumSq / len)
  if (rms > MIN_NORM_RMS) {
    const gain = Math.max(MIN_NORM_GAIN, Math.min(MAX_NORM_GAIN, TARGET_RMS / rms))
    for (let i = 0; i < len; i += 1) {
      const scaled = filtered[i] * gain
      filtered[i] = scaled > 1 ? 1 : scaled < -1 ? -1 : scaled
    }
  }

  return filtered
}
