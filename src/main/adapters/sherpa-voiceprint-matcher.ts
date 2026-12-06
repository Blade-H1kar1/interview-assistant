import { copyFileSync, existsSync, mkdirSync, renameSync, statSync, unlinkSync } from 'node:fs'
import { createWriteStream } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { VOICEPRINT_MODEL_FILE_NAME, VOICEPRINT_SAMPLE_RATE } from '@shared/domain'
import type { VoiceprintMatcherPort, VoiceprintModelStatusInfo } from '../core/ports'

const DEFAULT_MODEL_DOWNLOAD_URLS = [
  `https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-recongition-models/${VOICEPRINT_MODEL_FILE_NAME}`,
  `https://hf-mirror.com/csukuangfj/speaker-embedding-models/resolve/main/${VOICEPRINT_MODEL_FILE_NAME}`
]

const MIN_VALID_MODEL_BYTES = 1_000_000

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
        error: '尚未准备本地声纹模型文件'
      }
    }

    if (this.extractorError) {
      return {
        status: 'unavailable',
        modelPath: this.modelPath,
        error: this.extractorError
      }
    }

    return {
      status: 'ready',
      modelPath: this.modelPath
    }
  }

  extractEmbedding(pcm16kMono: Buffer): Float32Array | null {
    if (pcm16kMono.length < 2) return null

    const extractor = this.ensureExtractor()
    if (!extractor) return null

    const samples = pcm16LeToFloat32(pcm16kMono)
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

    mkdirSync(dirname(this.modelPath), { recursive: true })
    const tmpPath = `${this.modelPath}.import.tmp`
    copyFileSync(sourceFilePath, tmpPath)
    return this.commitAndValidateModelFile(tmpPath)
  }

  async downloadModel(): Promise<VoiceprintModelStatusInfo> {
    mkdirSync(dirname(this.modelPath), { recursive: true })
    const tmpPath = `${this.modelPath}.download.tmp`
    let lastError = '下载失败'

    for (const url of this.downloadUrls) {
      try {
        const response = await fetch(url, { redirect: 'follow' })
        if (!response.ok || !response.body) {
          lastError = `HTTP ${response.status} (${url})`
          continue
        }

        const writeStream = createWriteStream(tmpPath)
        await pipeline(
          Readable.fromWeb(response.body as unknown as import('node:stream/web').ReadableStream),
          writeStream
        )

        const stat = statSync(tmpPath)
        if (stat.size < MIN_VALID_MODEL_BYTES) {
          lastError = '下载的模型文件不完整'
          this.safeUnlink(tmpPath)
          continue
        }

        return this.commitAndValidateModelFile(tmpPath)
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err)
        this.safeUnlink(tmpPath)
      }
    }

    throw new Error(`自动下载声纹模型失败（${lastError}），可改用「导入本地模型」手动选择 .onnx 文件`)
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
