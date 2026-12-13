import { Worker } from 'node:worker_threads'
import type { VoiceprintReference, VoiceprintScoreResult } from '../core/voiceprint-inference'
import type { VoiceprintMatchResult } from '@shared/domain'
import { copyFileSync, existsSync, mkdirSync, renameSync, statSync, unlinkSync } from 'node:fs'
import { createWriteStream } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import {
  VOICEPRINT_MODEL_FILE_NAME,
  type VoiceprintDownloadProgress
} from '@shared/domain'
import type { VoiceprintMatcherPort, VoiceprintModelStatusInfo } from '../core/ports'

declare const __VOICEPRINT_WORKER__: string | undefined
const VOICEPRINT_WORKER_PATH = typeof __VOICEPRINT_WORKER__ === 'string'
  ? __VOICEPRINT_WORKER__ : join(__dirname, 'voiceprint-worker.js')

const DEFAULT_MODEL_DOWNLOAD_URLS = [
  `https://hf-mirror.com/csukuangfj/speaker-embedding-models/resolve/main/${VOICEPRINT_MODEL_FILE_NAME}`,
  `https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-recongition-models/${VOICEPRINT_MODEL_FILE_NAME}`
]

const MIN_VALID_MODEL_BYTES = 1_000_000
const CONNECT_TIMEOUT_MS = 15_000
const MAX_PENDING_TASKS = 8
const SCORE_TIMEOUT_MS = 1_500
const ENROLL_TIMEOUT_MS = 15_000
type Task =
  | { kind: 'warmup' }
  | { kind: 'enroll'; pcm: Buffer }
  | { kind: 'score' | 'verify'; pcm: Buffer; reference: VoiceprintReference }

export type WorkerRequest = Task & { id: number }

interface Pending {
  resolve: (value: unknown) => void
  reject: (error: Error) => void
  timer: NodeJS.Timeout
}

export interface InferenceWorkerOptions {
  workerPath?: string
  maxPendingTasks?: number
  scoreTimeoutMs?: number
  enrollTimeoutMs?: number
}

export class InferenceWorker {
  private worker?: Worker
  private sequence = 0
  private pending = new Map<number, Pending>()
  private readonly workerPath: string
  private readonly maxPendingTasks: number
  private readonly scoreTimeoutMs: number
  private readonly enrollTimeoutMs: number

  constructor(private modelPath: string, private numThreads: number, options?: InferenceWorkerOptions) {
    this.workerPath = options?.workerPath ?? VOICEPRINT_WORKER_PATH
    this.maxPendingTasks = options?.maxPendingTasks ?? MAX_PENDING_TASKS
    this.scoreTimeoutMs = options?.scoreTimeoutMs ?? SCORE_TIMEOUT_MS
    this.enrollTimeoutMs = options?.enrollTimeoutMs ?? ENROLL_TIMEOUT_MS
  }

  private start() {
    const worker = new Worker(this.workerPath, {
      workerData: { modelPath: this.modelPath, numThreads: this.numThreads }
    })
    worker.on('message', ({ id, result, error }) => {
      const job = this.pending.get(id)
      if (!job) return
      clearTimeout(job.timer)
      this.pending.delete(id)
      if (error) job.reject(new Error(error))
      else job.resolve(result)
      if (!this.pending.size) worker.unref()
    })
    const failed = (error: Error) => {
      if (worker === this.worker) this.stop(error)
    }
    worker.on('error', failed)
    worker.on('exit', () => failed(new Error('声纹工作线程已退出')))
    this.worker = worker
    return worker
  }

  async request<T>(task: Task): Promise<T> {
    if (this.pending.size >= this.maxPendingTasks) throw new Error('声纹请求队列已满')
    const worker = this.worker ?? this.start()
    const id = ++this.sequence
    const timeout = task.kind === 'score' ? this.scoreTimeoutMs : this.enrollTimeoutMs
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => this.stop(new Error('声纹推理超时')), timeout)
      this.pending.set(id, { resolve: value => resolve(value as T), reject, timer })
      worker.ref()
      try {
        if ('pcm' in task) {
          // A slice may share an entire recording. Transfer only its own bytes.
          const pcm = Uint8Array.from(task.pcm)
          worker.postMessage({ ...task, id, pcm }, [pcm.buffer])
        } else worker.postMessage({ ...task, id })
      } catch (error) {
        this.stop(new Error(String(error)))
      }
    })
  }

  stop(error = new Error('声纹任务已取消')) {
    const worker = this.worker
    this.worker = undefined
    for (const job of this.pending.values()) {
      clearTimeout(job.timer)
      job.reject(error)
    }
    this.pending.clear()
    if (worker) void worker.terminate()
  }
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

  private readonly inference: InferenceWorker
  private validator?: InferenceWorker
  private activeDownloadController: AbortController | null = null
  private downloadGeneration = 0

  constructor(options: SherpaVoiceprintMatcherOptions) {
    this.modelPath = join(options.modelsDir, options.modelFileName ?? VOICEPRINT_MODEL_FILE_NAME)
    this.downloadUrls = options.downloadUrls ?? DEFAULT_MODEL_DOWNLOAD_URLS
    this.numThreads = options.numThreads ?? 2
    this.inference = new InferenceWorker(this.modelPath, this.numThreads)
  }

  getModelStatus(): VoiceprintModelStatusInfo {
    try {
      createRequire(import.meta.url).resolve('sherpa-onnx-node')
    } catch {
      return {
        status: 'unavailable',
        modelPath: this.modelPath,
        error: '本地声纹推理引擎未就绪，请检查客户端安装是否完整'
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

    return {
      status: 'ready',
      modelPath: this.modelPath,
      sizeBytes: this.readModelFileSize()
    }
  }

  warmup(): void {
    if (this.hasValidModelFile()) void this.inference.request({ kind: 'warmup' }).catch(() => {})
  }

  close(): void {
    this.cancelActiveDownload()
    this.reset()
  }

  reset(): void {
    this.inference.stop()
  }

  enroll(pcm: Buffer) {
    return this.inference.request<Float32Array | null>({ kind: 'enroll', pcm })
  }

  verify(pcm: Buffer, reference: VoiceprintReference) {
    return this.inference.request<VoiceprintMatchResult>({ kind: 'verify', pcm, reference })
  }

  score(pcm: Buffer, reference: VoiceprintReference) {
    return this.inference.request<VoiceprintScoreResult>({ kind: 'score', pcm, reference })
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

          const status = await this.commitAndValidateModelFile(tmpPath)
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
    this.reset()
    this.safeUnlink(this.modelPath)
    return this.getModelStatus()
  }

  private cancelActiveDownload(): void {
    this.validator?.stop()
    this.downloadGeneration += 1
    if (this.activeDownloadController) {
      this.activeDownloadController.abort()
      this.activeDownloadController = null
    }
  }

  private async commitAndValidateModelFile(tmpPath: string): Promise<VoiceprintModelStatusInfo> {
    const generation = this.downloadGeneration
    const validator = new InferenceWorker(tmpPath, this.numThreads)
    this.validator = validator
    try {
      await validator.request({ kind: 'warmup' })
      if (generation !== this.downloadGeneration) throw new Error('模型安装已取消')
      this.reset()
      renameSync(tmpPath, this.modelPath)
      this.warmup()
      return this.getModelStatus()
    } catch {
      this.safeUnlink(tmpPath)
      throw new Error('模型校验失败，请确认选择了有效的 3D-Speaker CAM++ 模型文件')
    } finally {
      if (this.validator === validator) this.validator = undefined
      validator.stop()
    }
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
