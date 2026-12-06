/**
 * Real-model smoke verification script for sherpa-onnx-node + 3D-Speaker CAM++ (16kHz ONNX).
 * Skips cleanly (exit 0) if the ONNX model file has not been downloaded yet.
 *
 * Usage:
 *   npm run smoke:voiceprint
 *   VOICEPRINT_MODEL_PATH="C:\path\to\3dspeaker_speech_campplus_sv_zh-cn_16k-common.onnx" npm run smoke:voiceprint
 */
import { existsSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { join } from 'node:path'

const MODEL_FILE_NAME = '3dspeaker_speech_campplus_sv_zh-cn_16k-common.onnx'
const require = createRequire(import.meta.url)

function findModelPath() {
  const candidates = [
    process.env.VOICEPRINT_MODEL_PATH,
    process.env.APPDATA
      ? join(process.env.APPDATA, 'Interview Assistant', 'models', 'voiceprint', MODEL_FILE_NAME)
      : '',
    process.env.APPDATA
      ? join(process.env.APPDATA, 'interview-assist', 'models', 'voiceprint', MODEL_FILE_NAME)
      : '',
    join(homedir(), '.cache', 'interview-assist', MODEL_FILE_NAME),
    join(process.cwd(), 'models', MODEL_FILE_NAME)
  ].filter(Boolean)

  for (const candidate of candidates) {
    if (existsSync(candidate) && statSync(candidate).size > 1_000_000) {
      return candidate
    }
  }
  return null
}

function makeSineWave(freqHz, durationSec, sampleRate = 16000) {
  const len = Math.floor(durationSec * sampleRate)
  const samples = new Float32Array(len)
  for (let i = 0; i < len; i += 1) {
    samples[i] = 0.25 * Math.sin((2 * Math.PI * freqHz * i) / sampleRate)
  }
  return samples
}

function cosineSimilarity(a, b) {
  let dot = 0
  let normA = 0
  let normB = 0
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i]
    normA += a[i] * a[i]
    normB += b[i] * b[i]
  }
  return normA > 0 && normB > 0 ? dot / (Math.sqrt(normA) * Math.sqrt(normB)) : 0
}

let sherpaOnnx
try {
  sherpaOnnx = require('sherpa-onnx-node')
} catch (err) {
  console.log(`[SKIP] sherpa-onnx-node 原生模块未就绪：${err instanceof Error ? err.message : String(err)}`)
  process.exit(0)
}

const modelPath = findModelPath()
if (!modelPath) {
  console.log(
    `[SKIP] 未找到 ${MODEL_FILE_NAME}，跳过真实 ONNX 推理冒烟验证。\n` +
      `       可通过应用「设置 -> 声纹模板」下载模型，或设置环境变量 VOICEPRINT_MODEL_PATH 后重试。`
  )
  process.exit(0)
}

console.log(`[SMOKE] 加载声纹模型：${modelPath}`)
const extractor = new sherpaOnnx.SpeakerEmbeddingExtractor({
  model: modelPath,
  numThreads: 2,
  debug: 0,
  provider: 'cpu'
})
console.log(`[SMOKE] 声纹向量维度：${extractor.dim}`)

function extract(samples) {
  const stream = extractor.createStream()
  stream.acceptWaveform({ samples, sampleRate: 16000 })
  stream.inputFinished()
  if (!extractor.isReady(stream)) {
    throw new Error('SpeakerEmbeddingExtractor stream not ready')
  }
  return extractor.compute(stream, false)
}

const t0 = Date.now()
const embA1 = extract(makeSineWave(220, 2.0))
const embA2 = extract(makeSineWave(220, 2.0))
const embB = extract(makeSineWave(580, 2.0))
const elapsedMs = Date.now() - t0

const selfSim = cosineSimilarity(embA1, embA2)
const diffSim = cosineSimilarity(embA1, embB)

console.log(`[SMOKE] 同源余弦相似度：${selfSim.toFixed(4)}，异频余弦相似度：${diffSim.toFixed(4)}，总耗时：${elapsedMs}ms`)
if (embA1.length !== extractor.dim || selfSim < 0.99) {
  console.error('[FAIL] 声纹推理结果异常')
  process.exit(1)
}

console.log('[PASS] sherpa-onnx-node + 3D-Speaker CAM++ 真实模型冒烟验证通过')
