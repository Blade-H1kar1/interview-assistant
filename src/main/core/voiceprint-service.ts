import {
  DEFAULT_VOICEPRINT_THRESHOLD,
  UpdateVoiceprintThresholdInputSchema,
  VOICEPRINT_ENROLL_MIN_MS,
  VOICEPRINT_MIN_SEGMENT_MS,
  VOICEPRINT_PCM_BYTES_PER_MS,
  type Speaker,
  type VoiceprintMatchResult,
  type VoiceprintProfileSummary
} from '@shared/domain'
import type { SqliteDb } from './db'
import type { Clock, VoiceprintMatcherPort, VoiceprintModelStatusInfo } from './ports'

const DEFAULT_PROFILE_ID = 'default'
const DEFAULT_PROFILE_NAME = '我的声纹模板'

interface VoiceprintProfileRow {
  id: string
  name: string
  embedding_blob: Uint8Array | Buffer
  threshold: number
  updated_at: string
}

interface CachedVoiceprintProfile {
  id: string
  name: string
  embedding: Float32Array
  threshold: number
  updatedAt: string
}

export function pcmDurationMs(byteLength: number): number {
  if (byteLength <= 0) return 0
  return Math.floor(byteLength / VOICEPRINT_PCM_BYTES_PER_MS)
}

export function cosineSimilarity(a: Float32Array, b: Float32Array): number {
  if (a.length === 0 || a.length !== b.length) return 0
  let dot = 0
  let normA = 0
  let normB = 0
  for (let i = 0; i < a.length; i += 1) {
    const va = a[i]
    const vb = b[i]
    dot += va * vb
    normA += va * va
    normB += vb * vb
  }
  if (normA <= 0 || normB <= 0) return 0
  return dot / (Math.sqrt(normA) * Math.sqrt(normB))
}

function float32ToBuffer(vec: Float32Array): Buffer {
  return Buffer.from(vec.buffer.slice(vec.byteOffset, vec.byteOffset + vec.byteLength))
}

function bufferToFloat32(raw: Uint8Array | Buffer): Float32Array {
  const bytes = Buffer.isBuffer(raw) ? raw : Buffer.from(raw)
  const count = Math.floor(bytes.byteLength / 4)
  const copy = new ArrayBuffer(count * 4)
  new Uint8Array(copy).set(bytes.subarray(0, count * 4))
  return new Float32Array(copy)
}

function toBuffer(data: Uint8Array | Buffer): Buffer {
  return Buffer.isBuffer(data) ? data : Buffer.from(data.buffer, data.byteOffset, data.byteLength)
}

export interface VoiceprintServiceDeps {
  db: SqliteDb
  matcher?: VoiceprintMatcherPort
  clock: Clock
}

export class VoiceprintService {
  private readonly db: SqliteDb
  private readonly matcher?: VoiceprintMatcherPort
  private readonly clock: Clock
  private cachedProfile: CachedVoiceprintProfile | null = null
  private loaded = false

  constructor(deps: VoiceprintServiceDeps) {
    this.db = deps.db
    this.matcher = deps.matcher
    this.clock = deps.clock
  }

  getProfileSummary(): VoiceprintProfileSummary {
    const profile = this.loadProfile()
    const modelInfo = this.getModelStatusInfo()
    return {
      enrolled: Boolean(profile),
      name: profile?.name ?? DEFAULT_PROFILE_NAME,
      threshold: profile?.threshold ?? DEFAULT_VOICEPRINT_THRESHOLD,
      embeddingDim: profile?.embedding.length ?? 0,
      updatedAt: profile?.updatedAt ?? null,
      modelStatus: modelInfo.status,
      modelPath: modelInfo.modelPath,
      ...(modelInfo.error ? { modelError: modelInfo.error } : {})
    }
  }

  enroll(pcmData: Uint8Array | Buffer): VoiceprintProfileSummary {
    const pcm = toBuffer(pcmData)
    const durationMs = pcmDurationMs(pcm.length)
    if (durationMs < VOICEPRINT_ENROLL_MIN_MS) {
      throw new Error(`声纹录入音频时长不足 8 秒（当前 ${(durationMs / 1000).toFixed(1)} 秒），请继续朗读`)
    }

    const matcher = this.requireReadyMatcher()
    const embedding = matcher.extractEmbedding(pcm)
    if (!embedding || embedding.length === 0) {
      throw new Error('未能从录音中提取有效声纹特征，请靠近麦克风并保持清晰朗读')
    }

    const existing = this.loadProfile()
    const threshold = existing?.threshold ?? DEFAULT_VOICEPRINT_THRESHOLD
    const updatedAt = this.clock.now().toISOString()
    const blob = float32ToBuffer(embedding)

    this.db
      .prepare(
        `INSERT INTO voiceprint_profiles (id, name, embedding_blob, threshold, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name,
           embedding_blob = excluded.embedding_blob,
           threshold = excluded.threshold,
           updated_at = excluded.updated_at`
      )
      .run(DEFAULT_PROFILE_ID, DEFAULT_PROFILE_NAME, blob, threshold, updatedAt)

    this.cachedProfile = {
      id: DEFAULT_PROFILE_ID,
      name: DEFAULT_PROFILE_NAME,
      embedding: new Float32Array(embedding),
      threshold,
      updatedAt
    }
    this.loaded = true

    return this.getProfileSummary()
  }

  updateThreshold(threshold: number): VoiceprintProfileSummary {
    const parsed = UpdateVoiceprintThresholdInputSchema.parse({ threshold })
    const rounded = Number(parsed.threshold.toFixed(2))
    const existing = this.loadProfile()
    if (!existing) {
      throw new Error('尚未录入个人声纹模板，请先完成录入后再微调判定阈值')
    }

    const updatedAt = this.clock.now().toISOString()
    this.db
      .prepare('UPDATE voiceprint_profiles SET threshold = ?, updated_at = ? WHERE id = ?')
      .run(rounded, updatedAt, DEFAULT_PROFILE_ID)

    this.cachedProfile = {
      ...existing,
      threshold: rounded,
      updatedAt
    }
    return this.getProfileSummary()
  }

  deleteProfile(): VoiceprintProfileSummary {
    this.db.prepare('DELETE FROM voiceprint_profiles WHERE id = ?').run(DEFAULT_PROFILE_ID)
    this.cachedProfile = null
    this.loaded = true
    return this.getProfileSummary()
  }

  verify(pcmData: Uint8Array | Buffer): VoiceprintMatchResult {
    const profile = this.loadProfile()
    if (!profile) {
      throw new Error('尚未录入个人声纹模板，请先录入后再测试相似度')
    }

    const pcm = toBuffer(pcmData)
    const durationMs = pcmDurationMs(pcm.length)
    const matcher = this.requireReadyMatcher()
    const embedding = matcher.extractEmbedding(pcm)
    if (!embedding || embedding.length === 0) {
      return {
        similarity: 0,
        matched: false,
        threshold: profile.threshold,
        durationMs
      }
    }

    const rawSimilarity = cosineSimilarity(embedding, profile.embedding)
    const similarity = Math.max(-1, Math.min(1, Number(rawSimilarity.toFixed(4))))
    return {
      similarity,
      matched: similarity >= profile.threshold,
      threshold: profile.threshold,
      durationMs
    }
  }

  async importModelFile(sourceFilePath: string): Promise<VoiceprintProfileSummary> {
    if (!this.matcher?.importModelFile) {
      throw new Error('当前环境不支持导入本地声纹模型')
    }
    await this.matcher.importModelFile(sourceFilePath)
    return this.getProfileSummary()
  }

  async downloadModel(): Promise<VoiceprintProfileSummary> {
    if (!this.matcher?.downloadModel) {
      throw new Error('当前环境不支持自动下载声纹模型')
    }
    await this.matcher.downloadModel()
    return this.getProfileSummary()
  }

  attributeSpeaker(pcmSlice: Buffer, startMs: number, endMs: number): Speaker {
    const profile = this.loadProfile()
    if (!profile || !this.matcher) {
      return 'unknown'
    }

    if (this.matcher.getModelStatus().status !== 'ready') {
      return 'unknown'
    }

    const spanMs = endMs - startMs
    if (spanMs < VOICEPRINT_MIN_SEGMENT_MS) {
      return 'unknown'
    }

    if (pcmDurationMs(pcmSlice.length) < VOICEPRINT_MIN_SEGMENT_MS) {
      return 'unknown'
    }

    try {
      const embedding = this.matcher.extractEmbedding(pcmSlice)
      if (!embedding || embedding.length !== profile.embedding.length) {
        return 'unknown'
      }
      const similarity = cosineSimilarity(embedding, profile.embedding)
      return similarity >= profile.threshold ? 'me' : 'interviewer'
    } catch {
      return 'unknown'
    }
  }

  private loadProfile(): CachedVoiceprintProfile | null {
    if (this.loaded) {
      return this.cachedProfile
    }
    const row = this.db
      .prepare('SELECT id, name, embedding_blob, threshold, updated_at FROM voiceprint_profiles WHERE id = ?')
      .get(DEFAULT_PROFILE_ID) as VoiceprintProfileRow | undefined
    this.loaded = true
    if (!row || !row.embedding_blob) {
      this.cachedProfile = null
      return null
    }
    const embedding = bufferToFloat32(row.embedding_blob)
    if (embedding.length === 0) {
      this.cachedProfile = null
      return null
    }
    this.cachedProfile = {
      id: row.id,
      name: row.name,
      embedding,
      threshold: Number(row.threshold),
      updatedAt: row.updated_at
    }
    return this.cachedProfile
  }

  private getModelStatusInfo(): VoiceprintModelStatusInfo {
    if (!this.matcher) {
      return {
        status: 'unavailable',
        modelPath: '',
        error: '当前运行环境未初始化本地声纹推理引擎'
      }
    }
    return this.matcher.getModelStatus()
  }

  private requireReadyMatcher(): VoiceprintMatcherPort {
    if (!this.matcher) {
      throw new Error('当前运行环境未初始化本地声纹推理引擎')
    }
    const info = this.matcher.getModelStatus()
    if (info.status !== 'ready') {
      throw new Error(info.error || '本地声纹模型尚未就绪，请先下载或导入 CAM++ 模型文件')
    }
    return this.matcher
  }
}
