import { copyFileSync, existsSync, mkdirSync, renameSync, statSync, unlinkSync } from 'node:fs'
import { createWriteStream } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import {
  VOICEPRINT_MODEL_FILE_NAME,
  VOICEPRINT_SAMPLE_RATE,
  type VoiceprintDownloadProgress
} from '@shared/domain'
import type { VoiceprintMatcherPort, VoiceprintModelStatusInfo } from '../core/ports'

const DEFAULT_MODEL_DOWNLOAD_URLS = [
  `https://hf-mirror.com/csukuangfj/speaker-embedding-models/resolve/main/${VOICEPRINT_MODEL_FILE_NAME}`,
  `https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-recongition-models/${VOICEPRINT_MODEL_FILE_NAME}`
]

const MIN_VALID_MODEL_BYTES = 1_000_000
const CONNECT_TIMEOUT_MS = 15_000
const HPF_ALPHA = 0.969
const TARGET_RMS = 0.1
const MIN_NORM_RMS = 1e-4
const MIN_NORM_GAIN = 0.25
const MAX_NORM_GAIN = 8.0

interface SherpaOnlineStream {
  acceptWaveform(obj: { samples: Float32Array; sampleRate: number }): void
  inputFinished(): void
}

interface SherpaSpeakerEmbeddingExtractor {
  readonly dim: number
  createStream(): SherpaOnlineStream
  isReady(stream: SherpaOnlineStream): boolean
  compute(stream: SherpaOnlineStream, enableExternalBuffer?: boolean): Float32Array
}

interface SherpaOnnxModule {
  SpeakerEmbeddingExtractor: new (config: {
    model: string
    numThreads?: number
    debug?: number
    provider?: string
  }) => SherpaSpeakerEmbeddingExtractor
}

const nodeRequire = createRequire(import.meta.url)

function pcm16LeToFloat32(pcm: Buffer): Float32Array {
  const sampleCount = Math.floor(pcm.length / 2)
  const samples = new Float32Array(sampleCount)
  for (let i = 0; i < sampleCount; i += 1) {
    samples[i] = pcm.readInt16LE(i * 2) / 32768
  }
  return samples
}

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

export interface SherpaVoiceprintMatcherOptions {
  modelsDir: string
  modelFileName?: string
  downloadUrls?: string[]
  numThreads?: number
}

export class SherpaOnnxVoiceprintMatcher implements VoiceprintMatcherPort {
  private readonly modelPath: string
  private readonly downloadUrls: string[]
  private readonly numThreads: number

  private sherpaModule: SherpaOnnxModule | null = null
  private moduleLoadError: string | null = null
  private moduleChecked = false
  private extractor: SherpaSpeakerEmbeddingExtractor | null = null
  private extractorError: string | null = null
  private activeDownloadController: AbortController | null = null
  private downloadGeneration = 0

  constructor(options: SherpaVoiceprintMatcherOptions) {
    this.modelPath = join(options.modelsDir, options.modelFileName ?? VOICEPRINT_MODEL_FILE_NAME)
    this.downloadUrls = options.downloadUrls ?? DEFAULT_MODEL_DOWNLOAD_URLS
    this.numThreads = options.numThreads ?? 2
  }

  getModelStatus(): VoiceprintModelStatusInfo {
    const mod = this.loadSherpaModule()
    if (!mod) {
      return {
        status: 'unavailable',
        modelPath: this.modelPath,
        error: this.moduleLoadError ?? '本地声纹推理引擎未就绪，请检查客户端安装是否完整'
      }
    }

    if (!this.hasValidModelFile()) {
      return {
        status: 'missing',
        modelPath: this.modelPath,
        sizeBytes: null,
        error: '尚未准备本地声纹模型文件'
      }
    }

    if (this.extractorError) {
      return {
        status: 'unavailable',
        modelPath: this.modelPath,
        sizeBytes: this.readModelFileSize(),
        error: this.extractorError
      }
    }

    return {
      status: 'ready',
      modelPath: this.modelPath,
      sizeBytes: this.readModelFileSize()
    }
  }

  extractEmbedding(pcm16kMono: Buffer): Float32Array | null {
    if (pcm16kMono.length < 2) return null

    const extractor = this.ensureExtractor()
    if (!extractor) return null

    const samples = conditionRealAudioSamples(pcm16LeToFloat32(pcm16kMono))
    const stream = extractor.createStream()
    stream.acceptWaveform({ samples, sampleRate: VOICEPRINT_SAMPLE_RATE })
    stream.inputFinished()

    if (!extractor.isReady(stream)) {
      return null
    }

    const vector = extractor.compute(stream, false)
    return vector && vector.length > 0 ? new Float32Array(vector) : null
  }

  async importModelFile(sourceFilePath: string): Promise<VoiceprintModelStatusInfo> {
    if (!sourceFilePath || !existsSync(sourceFilePath)) {
      throw new Error('所选模型文件不存在')
    }
    const stat = statSync(sourceFilePath)
    if (!stat.isFile() || stat.size < MIN_VALID_MODEL_BYTES) {
      throw new Error('所选文件不是有效的 ONNX 声纹模型（文件体积过小）')
    }

    this.cancelActiveDownload()
    mkdirSync(dirname(this.modelPath), { recursive: true })
    const tmpPath = `${this.modelPath}.${Date.now()}.import.tmp`
    copyFileSync(sourceFilePath, tmpPath)
    return this.commitAndValidateModelFile(tmpPath)
  }

  async downloadModel(
    onProgress?: (progress: VoiceprintDownloadProgress) => void
  ): Promise<VoiceprintModelStatusInfo> {
    this.cancelActiveDownload()
    const generation = ++this.downloadGeneration
    const controller = new AbortController()
    this.activeDownloadController = controller

    const emitProgress = (progress: VoiceprintDownloadProgress): void => {
      if (generation !== this.downloadGeneration) return
      onProgress?.(progress)
    }

    mkdirSync(dirname(this.modelPath), { recursive: true })
    const tmpPath = `${this.modelPath}.${generation}.download.tmp`
    let lastError = '下载失败'

    try {
      for (const url of this.downloadUrls) {
        if (controller.signal.aborted || generation !== this.downloadGeneration) {
          throw new Error('下载已取消')
        }

        const attemptController = new AbortController()
        const onParentAbort = (): void => attemptController.abort()
        controller.signal.addEventListener('abort', onParentAbort, { once: true })
        const timeoutHandle = setTimeout(() => attemptController.abort(), CONNECT_TIMEOUT_MS)

        try {
          const response = await fetch(url, {
            redirect: 'follow',
            signal: attemptController.signal
          })
          clearTimeout(timeoutHandle)

          if (!response.ok || !response.body) {
            lastError = `HTTP ${response.status}`
            continue
          }

          const totalHeader = response.headers.get('content-length')
          const totalBytes = totalHeader ? Number(totalHeader) || null : null
          let receivedBytes = 0
          let lastEmitAt = 0

          emitProgress({
            status: 'downloading',
            receivedBytes: 0,
            totalBytes,
            percent: totalBytes ? 0 : null
          })

          const reader = response.body.getReader()
          const writeStream = createWriteStream(tmpPath)
          try {
            while (true) {
              if (controller.signal.aborted || generation !== this.downloadGeneration) {
                await reader.cancel().catch(() => {})
                throw new Error('下载已取消')
              }
              const { done, value } = await reader.read()
              if (done) break
              if (value && value.byteLength > 0) {
                receivedBytes += value.byteLength
                await new Promise<void>((resolve, reject) => {
                  writeStream.write(Buffer.from(value), (err) => (err ? reject(err) : resolve()))
                })
                const now = Date.now()
                if (now - lastEmitAt >= 100 || (totalBytes && receivedBytes >= totalBytes)) {
                  lastEmitAt = now
                  emitProgress({
                    status: 'downloading',
                    receivedBytes,
                    totalBytes,
                    percent: totalBytes
                      ? Math.min(100, Math.round((receivedBytes / totalBytes) * 100))
                      : null
                  })
                }
              }
            }
            await new Promise<void>((resolve, reject) => {
              writeStream.end((err?: Error | null) => (err ? reject(err) : resolve()))
            })
          } catch (streamErr) {
            writeStream.destroy()
            throw streamErr
          }

          if (controller.signal.aborted || generation !== this.downloadGeneration) {
            this.safeUnlink(tmpPath)
            throw new Error('下载已取消')
          }

          const stat = statSync(tmpPath)
          if (stat.size < MIN_VALID_MODEL_BYTES) {
            lastError = '下载的模型文件不完整'
            this.safeUnlink(tmpPath)
            continue
          }

          emitProgress({
            status: 'validating',
            receivedBytes: stat.size,
            totalBytes: stat.size,
            percent: 100
          })

          const status = this.commitAndValidateModelFile(tmpPath)
          emitProgress({
            status: 'done',
            receivedBytes: stat.size,
            totalBytes: stat.size,
            percent: 100
          })
          return status
        } catch (err) {
          clearTimeout(timeoutHandle)
          this.safeUnlink(tmpPath)
          if (controller.signal.aborted || generation !== this.downloadGeneration) {
            throw new Error('下载已取消')
          }
          lastError =
            err instanceof Error && err.name === 'AbortError'
              ? '连接超时'
              : err instanceof Error
                ? err.message
                : String(err)
        } finally {
          controller.signal.removeEventListener('abort', onParentAbort)
        }
      }

      emitProgress({
        status: 'error',
        receivedBytes: 0,
        totalBytes: null,
        percent: null,
        message: lastError
      })
      throw new Error(`自动下载声纹模型失败（${lastError}），可改用「导入模型」手动选择 .onnx 文件`)
    } finally {
      if (this.activeDownloadController === controller) {
        this.activeDownloadController = null
      }
    }
  }

  deleteModel(): VoiceprintModelStatusInfo {
    this.cancelActiveDownload()
    this.extractor = null
    this.extractorError = null
    this.safeUnlink(this.modelPath)
    return this.getModelStatus()
  }

  private cancelActiveDownload(): void {
    this.downloadGeneration += 1
    if (this.activeDownloadController) {
      this.activeDownloadController.abort()
      this.activeDownloadController = null
    }
  }

  private commitAndValidateModelFile(tmpPath: string): VoiceprintModelStatusInfo {
    const mod = this.loadSherpaModule()
    if (!mod) {
      this.safeUnlink(tmpPath)
      throw new Error(this.moduleLoadError ?? '本地声纹推理模块不可用')
    }

    // Validate the new ONNX file before replacing any existing file
    try {
      const testExtractor = this.createExtractor(mod, tmpPath)
      if (!testExtractor.dim || testExtractor.dim <= 0) {
        throw new Error('模型维度无效')
      }
    } catch {
      this.safeUnlink(tmpPath)
      throw new Error('模型校验失败，请确认选择了有效的 3D-Speaker CAM++ 模型文件')
    }

    this.extractor = null
    this.extractorError = null
    renameSync(tmpPath, this.modelPath)
    this.ensureExtractor()
    return this.getModelStatus()
  }

  private createExtractor(
    mod: SherpaOnnxModule,
    targetModelPath: string
  ): SherpaSpeakerEmbeddingExtractor {
    return new mod.SpeakerEmbeddingExtractor({
      model: targetModelPath,
      numThreads: this.numThreads,
      debug: 0,
      provider: 'cpu'
    })
  }

  private readModelFileSize(): number | null {
    if (!existsSync(this.modelPath)) return null
    try {
      return statSync(this.modelPath).size
    } catch {
      return null
    }
  }

  private hasValidModelFile(): boolean {
    if (!existsSync(this.modelPath)) return false
    try {
      const stat = statSync(this.modelPath)
      return stat.isFile() && stat.size >= MIN_VALID_MODEL_BYTES
    } catch {
      return false
    }
  }

  private loadSherpaModule(): SherpaOnnxModule | null {
    if (this.moduleChecked) {
      return this.sherpaModule
    }
    this.moduleChecked = true
    try {
      const loaded = nodeRequire('sherpa-onnx-node') as SherpaOnnxModule
      if (typeof loaded?.SpeakerEmbeddingExtractor !== 'function') {
        this.moduleLoadError = '本地声纹推理引擎接口不完整，请重新安装客户端'
        return null
      }
      this.sherpaModule = loaded
      return loaded
    } catch {
      this.moduleLoadError = '本地声纹推理引擎未就绪，请检查客户端安装是否完整'
      return null
    }
  }

  private ensureExtractor(): SherpaSpeakerEmbeddingExtractor | null {
    if (this.extractor) return this.extractor

    const mod = this.loadSherpaModule()
    if (!mod || !this.hasValidModelFile()) return null

    try {
      this.extractor = this.createExtractor(mod, this.modelPath)
      this.extractorError = null
      return this.extractor
    } catch {
      this.extractorError = '声纹模型初始化失败，请重新下载或导入模型'
      return null
    }
  }

  private safeUnlink(filePath: string): void {
    try {
      if (existsSync(filePath)) {
        unlinkSync(filePath)
      }
    } catch {
      // ignore cleanup error
    }
  }
}
