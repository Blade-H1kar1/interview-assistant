import { randomUUID } from 'node:crypto'
import {
  DEFAULT_VOICEPRINT_THRESHOLD,
  UpdateVoiceprintThresholdInputSchema,
  VOICEPRINT_ENROLL_MIN_MS,
  VOICEPRINT_MIN_SEGMENT_MS,
  VOICEPRINT_PCM_BYTES_PER_MS,
  type Speaker,
  type VoiceprintDownloadProgress,
  type VoiceprintEnrollOptions,
  type VoiceprintMatchResult,
  type VoiceprintProfileItem,
  type VoiceprintProfileSummary
} from '@shared/domain'
import type { SqliteDb } from './db'
import { extractActiveSpeechPcm } from './pcm-vad'
import type { Clock, VoiceprintMatcherPort, VoiceprintModelStatusInfo } from './ports'

const ACTIVE_PROFILE_SETTING_KEY = 'voiceprint_active_id'
const DEFAULT_PROFILE_NAME = '我的声纹模板'
const HIGH_ME_MARGIN = 0.06
const INTERVIEWER_LEARN_MARGIN = 0.04
const DUAL_REF_MARGIN = 0.04
const DUAL_REF_HIGH_MARGIN = 0.1
const ME_CENTROID_EMA_ALPHA = 0.12
const ME_SESSION_BLEND_WEIGHT = 0.3
const INTERVIEWER_EMA_ALPHA = 0.22
const WINDOW_DURATION_MS = 1500
const WINDOW_HOP_MS = 750
const ENROLL_MULTI_WINDOW_MIN_MS = 2250
const ENROLL_TRAILING_MIN_MS = 1000
const ENROLL_FULL_CLIP_MAX_MS = 20_000
const ENROLL_FULL_CLIP_BLEND_WEIGHT = 0.2
const CONSENSUS_MIN_DURATION_MS = 2400

const CONFIDENCE_WEIGHT: Record<SpeakerClassification['confidence'], number> = {
  high: 3,
  medium: 2,
  low: 1
}

export interface SpeakerClassification {
  speaker: Speaker
  meSimilarity: number
  interviewerSimilarity: number | null
  confidence: 'high' | 'medium' | 'low'
}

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

function l2Normalize(vec: Float32Array): Float32Array {
  let normSq = 0
  for (let i = 0; i < vec.length; i += 1) {
    normSq += vec[i] * vec[i]
  }
  if (normSq <= 0) {
    return new Float32Array(vec)
  }
  const invNorm = 1 / Math.sqrt(normSq)
  const out = new Float32Array(vec.length)
  for (let i = 0; i < vec.length; i += 1) {
    out[i] = vec[i] * invNorm
  }
  return out
}

function toBuffer(data: Uint8Array | Buffer): Buffer {
  return Buffer.isBuffer(data) ? data : Buffer.from(data.buffer, data.byteOffset, data.byteLength)
}

function blendNormalized(a: Float32Array, b: Float32Array, weightB: number): Float32Array {
  const weightA = 1 - weightB
  const blended = new Float32Array(a.length)
  for (let i = 0; i < a.length; i += 1) {
    blended[i] = weightA * a[i] + weightB * b[i]
  }
  return l2Normalize(blended)
}

function averageNormalized(vectors: Float32Array[]): Float32Array {
  const dim = vectors[0].length
  const mean = new Float32Array(dim)
  for (const vec of vectors) {
    for (let i = 0; i < dim; i += 1) {
      mean[i] += vec[i]
    }
  }
  const invCount = 1 / vectors.length
  for (let i = 0; i < dim; i += 1) {
    mean[i] *= invCount
  }
  return l2Normalize(mean)
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

function sliceOverlappingWindows(
  pcm: Buffer,
  windowMs: number,
  hopMs: number,
  minTrailingMs: number
): Buffer[] {
  const windowBytes = windowMs * VOICEPRINT_PCM_BYTES_PER_MS
  const hopBytes = hopMs * VOICEPRINT_PCM_BYTES_PER_MS
  const minTrailingBytes = minTrailingMs * VOICEPRINT_PCM_BYTES_PER_MS
  const windows: Buffer[] = []
  let offset = 0
  for (; offset + windowBytes <= pcm.length; offset += hopBytes) {
    windows.push(pcm.subarray(offset, offset + windowBytes))
  }
  if (pcm.length - offset >= minTrailingBytes) {
    windows.push(pcm.subarray(offset))
  }
  return windows
}

export interface VoiceprintServiceDeps {
  db: SqliteDb
  matcher?: VoiceprintMatcherPort
  clock: Clock
  generateId?: () => string
}

export class VoiceprintService {
  private readonly db: SqliteDb
  private readonly matcher?: VoiceprintMatcherPort
  private readonly clock: Clock
  private readonly generateId: () => string

  private profilesById = new Map<string, CachedVoiceprintProfile>()
  private activeProfileId: string | null = null
  private loaded = false
  private sessionMeCentroid: Float32Array | null = null
  private interviewerCentroid: Float32Array | null = null

  constructor(deps: VoiceprintServiceDeps) {
    this.db = deps.db
    this.matcher = deps.matcher
    this.clock = deps.clock
    this.generateId = deps.generateId ?? randomUUID
  }

  getProfileSummary(): VoiceprintProfileSummary {
    this.ensureLoaded()
    const active = this.getActiveProfile()
    const modelInfo = this.getModelStatusInfo()
    const profiles = this.listProfileItems()

    return {
      enrolled: Boolean(active),
      activeProfileId: active?.id ?? null,
      profiles,
      name: active?.name ?? DEFAULT_PROFILE_NAME,
      threshold: active?.threshold ?? DEFAULT_VOICEPRINT_THRESHOLD,
      embeddingDim: active?.embedding.length ?? 0,
      updatedAt: active?.updatedAt ?? null,
      modelStatus: modelInfo.status,
      modelPath: modelInfo.modelPath,
      modelSizeBytes: modelInfo.sizeBytes ?? null,
      ...(modelInfo.error ? { modelError: modelInfo.error } : {})
    }
  }

  enroll(
    pcmData: Uint8Array | Buffer,
    options?: VoiceprintEnrollOptions
  ): VoiceprintProfileSummary {
    this.ensureLoaded()
    const pcm = toBuffer(pcmData)
    const durationMs = pcmDurationMs(pcm.length)
    const minSec = Math.round(VOICEPRINT_ENROLL_MIN_MS / 1000)
    if (durationMs < VOICEPRINT_ENROLL_MIN_MS) {
      throw new Error(
        `声纹音频时长不足 ${minSec} 秒（当前 ${(durationMs / 1000).toFixed(1)} 秒），请继续录入或选择更长音频`
      )
    }

    const matcher = this.requireReadyMatcher()
    const activeSpeech = extractActiveSpeechPcm(pcm)
    const embedding = this.extractEnrollmentEmbedding(matcher, activeSpeech.pcm)
    if (!embedding || embedding.length === 0) {
      throw new Error('未能从音频中提取有效声纹特征，请确保声音清晰')
    }

    const targetId = options?.profileId?.trim() || null
    const existing = targetId ? this.profilesById.get(targetId) ?? null : null
    const id = existing ? existing.id : targetId ?? this.generateId()
    const trimmedName = options?.name?.trim()
    const name =
      trimmedName ||
      existing?.name ||
      this.deriveNextProfileName()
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
      .run(id, name, blob, threshold, updatedAt)

    this.profilesById.set(id, {
      id,
      name,
      embedding: new Float32Array(embedding),
      threshold,
      updatedAt
    })
    this.setActiveProfileId(id)

    return this.getProfileSummary()
  }

  selectProfile(profileId: string): VoiceprintProfileSummary {
    this.ensureLoaded()
    const target = this.profilesById.get(profileId)
    if (!target) {
      throw new Error('未找到指定的声纹模板')
    }
    this.setActiveProfileId(target.id)
    return this.getProfileSummary()
  }

  updateThreshold(threshold: number, profileId?: string): VoiceprintProfileSummary {
    this.ensureLoaded()
    const parsed = UpdateVoiceprintThresholdInputSchema.parse({ threshold })
    const rounded = Number(parsed.threshold.toFixed(2))
    const target = profileId ? this.profilesById.get(profileId) ?? null : this.getActiveProfile()
    if (!target) {
      throw new Error('尚未录入声纹模板，请先完成录入后再微调判定阈值')
    }

    const updatedAt = this.clock.now().toISOString()
    this.db
      .prepare('UPDATE voiceprint_profiles SET threshold = ?, updated_at = ? WHERE id = ?')
      .run(rounded, updatedAt, target.id)

    this.profilesById.set(target.id, {
      ...target,
      threshold: rounded,
      updatedAt
    })
    return this.getProfileSummary()
  }

  deleteProfile(profileId?: string): VoiceprintProfileSummary {
    this.ensureLoaded()
    const targetId = profileId ?? this.activeProfileId
    if (!targetId || !this.profilesById.has(targetId)) {
      return this.getProfileSummary()
    }

    this.db.prepare('DELETE FROM voiceprint_profiles WHERE id = ?').run(targetId)
    this.profilesById.delete(targetId)

    if (this.activeProfileId === targetId) {
      const remaining = this.listProfileItems()
      this.setActiveProfileId(remaining[0]?.id ?? null)
    }

    return this.getProfileSummary()
  }

  verify(pcmData: Uint8Array | Buffer): VoiceprintMatchResult {
    this.ensureLoaded()
    const profile = this.getActiveProfile()
    if (!profile) {
      throw new Error('尚未录入声纹模板，请先录入后再测试相似度')
    }

    const pcm = toBuffer(pcmData)
    const durationMs = pcmDurationMs(pcm.length)
    const matcher = this.requireReadyMatcher()
    const activeSpeech = extractActiveSpeechPcm(pcm)
    const embedding = matcher.extractEmbedding(activeSpeech.pcm)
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

  async downloadModel(
    onProgress?: (progress: VoiceprintDownloadProgress) => void
  ): Promise<VoiceprintProfileSummary> {
    if (!this.matcher?.downloadModel) {
      throw new Error('当前环境不支持自动下载声纹模型')
    }
    await this.matcher.downloadModel(onProgress)
    return this.getProfileSummary()
  }

  deleteModel(): VoiceprintProfileSummary {
    if (!this.matcher?.deleteModel) {
      throw new Error('当前环境不支持删除声纹模型')
    }
    this.matcher.deleteModel()
    return this.getProfileSummary()
  }

  resetSessionAdaptation(): void {
    this.sessionMeCentroid = null
    this.interviewerCentroid = null
  }

  classifyPcmWindow(
    pcmSlice: Buffer,
    minDurationMs = VOICEPRINT_MIN_SEGMENT_MS
  ): SpeakerClassification | null {
    this.ensureLoaded()
    const profile = this.getActiveProfile()
    if (!profile || !this.matcher) {
      return null
    }

    if (this.matcher.getModelStatus().status !== 'ready') {
      return null
    }

    if (pcmDurationMs(pcmSlice.length) < minDurationMs) {
      return null
    }

    try {
      const activeSpeech = extractActiveSpeechPcm(pcmSlice)
      const embedding = this.matcher.extractEmbedding(activeSpeech.pcm)
      if (!embedding || embedding.length !== profile.embedding.length) {
        return null
      }

      return this.classifyEmbedding(embedding, profile)
    } catch {
      return null
    }
  }

  attributeSpeaker(pcmSlice: Buffer, startMs: number, endMs: number): Speaker {
    const spanMs = endMs - startMs
    if (spanMs < VOICEPRINT_MIN_SEGMENT_MS) {
      return 'unknown'
    }

    this.ensureLoaded()
    const profile = this.getActiveProfile()
    if (!profile || !this.matcher || this.matcher.getModelStatus().status !== 'ready') {
      return 'unknown'
    }

    if (pcmDurationMs(pcmSlice.length) < VOICEPRINT_MIN_SEGMENT_MS) {
      return 'unknown'
    }

    const activeSpeech = extractActiveSpeechPcm(pcmSlice)
    if (pcmDurationMs(activeSpeech.pcm.length) < CONSENSUS_MIN_DURATION_MS) {
      const classification = this.classifyPcmWindow(pcmSlice, VOICEPRINT_MIN_SEGMENT_MS)
      return classification ? classification.speaker : 'unknown'
    }

    const windows = sliceOverlappingWindows(
      activeSpeech.pcm,
      WINDOW_DURATION_MS,
      WINDOW_HOP_MS,
      VOICEPRINT_MIN_SEGMENT_MS
    )
    const results: SpeakerClassification[] = []
    for (const windowPcm of windows) {
      const classification = this.classifyPcmWindow(windowPcm, VOICEPRINT_MIN_SEGMENT_MS)
      if (classification && classification.speaker !== 'unknown') {
        results.push(classification)
      }
    }

    if (results.length === 0) {
      return 'unknown'
    }

    let meScore = 0
    let interviewerScore = 0
    for (const item of results) {
      const weight = CONFIDENCE_WEIGHT[item.confidence]
      if (item.speaker === 'me') {
        meScore += weight
      } else if (item.speaker === 'interviewer') {
        interviewerScore += weight
      }
    }

    if (meScore > interviewerScore) return 'me'
    if (interviewerScore > meScore) return 'interviewer'

    const medianMeSim = median(results.map((r) => r.meSimilarity))
    const intSims = results
      .map((r) => r.interviewerSimilarity)
      .filter((v): v is number => v !== null)
    if (intSims.length > 0) {
      return medianMeSim >= median(intSims) ? 'me' : 'interviewer'
    }
    return medianMeSim >= profile.threshold ? 'me' : 'interviewer'
  }

  private extractEnrollmentEmbedding(
    matcher: VoiceprintMatcherPort,
    activePcm: Buffer
  ): Float32Array | null {
    const activeMs = pcmDurationMs(activePcm.length)
    if (activeMs >= ENROLL_MULTI_WINDOW_MIN_MS) {
      const windows = sliceOverlappingWindows(
        activePcm,
        WINDOW_DURATION_MS,
        WINDOW_HOP_MS,
        ENROLL_TRAILING_MIN_MS
      )
      const embeddings: Float32Array[] = []
      let expectedDim = 0
      for (const windowPcm of windows) {
        const emb = matcher.extractEmbedding(windowPcm)
        if (!emb || emb.length === 0) continue
        if (expectedDim === 0) {
          expectedDim = emb.length
        } else if (emb.length !== expectedDim) {
          continue
        }
        embeddings.push(l2Normalize(emb))
      }

      if (embeddings.length >= 3) {
        const initialMean = averageNormalized(embeddings)
        let kept = embeddings
        if (embeddings.length >= 5) {
          const dropCount = Math.floor(embeddings.length * 0.2)
          const scored = embeddings.map((vec) => ({
            vec,
            sim: cosineSimilarity(vec, initialMean)
          }))
          scored.sort((a, b) => b.sim - a.sim)
          kept = scored.slice(0, embeddings.length - dropCount).map((entry) => entry.vec)
        }

        const windowCentroid = averageNormalized(kept)
        if (activeMs <= ENROLL_FULL_CLIP_MAX_MS) {
          const fullEmb = matcher.extractEmbedding(activePcm)
          if (fullEmb && fullEmb.length === windowCentroid.length) {
            return blendNormalized(
              windowCentroid,
              l2Normalize(fullEmb),
              ENROLL_FULL_CLIP_BLEND_WEIGHT
            )
          }
        }
        return windowCentroid
      }
    }

    const single = matcher.extractEmbedding(activePcm)
    return single && single.length > 0 ? l2Normalize(single) : null
  }

  private getEffectiveMeCentroid(profile: CachedVoiceprintProfile): Float32Array {
    const anchor = l2Normalize(profile.embedding)
    if (this.sessionMeCentroid && this.sessionMeCentroid.length === anchor.length) {
      return blendNormalized(anchor, this.sessionMeCentroid, ME_SESSION_BLEND_WEIGHT)
    }
    return anchor
  }

  private classifyEmbedding(
    embedding: Float32Array,
    profile: CachedVoiceprintProfile
  ): SpeakerClassification {
    const normalized = l2Normalize(embedding)
    const effectiveMe = this.getEffectiveMeCentroid(profile)
    const meSimilarity = cosineSimilarity(normalized, effectiveMe)
    const existingIntSim =
      this.interviewerCentroid && this.interviewerCentroid.length === normalized.length
        ? cosineSimilarity(normalized, this.interviewerCentroid)
        : null

    if (meSimilarity >= profile.threshold + HIGH_ME_MARGIN) {
      this.updateSessionMeCentroid(normalized)
      return {
        speaker: 'me',
        meSimilarity,
        interviewerSimilarity: existingIntSim,
        confidence: 'high'
      }
    }

    if (meSimilarity <= profile.threshold - INTERVIEWER_LEARN_MARGIN) {
      this.updateInterviewerCentroid(normalized)
      const updatedIntSim = this.interviewerCentroid
        ? cosineSimilarity(normalized, this.interviewerCentroid)
        : existingIntSim
      return {
        speaker: 'interviewer',
        meSimilarity,
        interviewerSimilarity: updatedIntSim,
        confidence: 'high'
      }
    }

    if (existingIntSim !== null) {
      const margin = meSimilarity - existingIntSim
      if (margin <= -DUAL_REF_MARGIN) {
        this.updateInterviewerCentroid(normalized)
        const updatedIntSim = this.interviewerCentroid
          ? cosineSimilarity(normalized, this.interviewerCentroid)
          : existingIntSim
        return {
          speaker: 'interviewer',
          meSimilarity,
          interviewerSimilarity: updatedIntSim,
          confidence: margin <= -DUAL_REF_HIGH_MARGIN ? 'high' : 'medium'
        }
      }
      if (margin >= DUAL_REF_MARGIN) {
        return {
          speaker: 'me',
          meSimilarity,
          interviewerSimilarity: existingIntSim,
          confidence: margin >= DUAL_REF_HIGH_MARGIN ? 'high' : 'medium'
        }
      }
    }

    return {
      speaker: meSimilarity >= profile.threshold ? 'me' : 'interviewer',
      meSimilarity,
      interviewerSimilarity: existingIntSim,
      confidence: 'low'
    }
  }

  private updateSessionMeCentroid(normalized: Float32Array): void {
    if (!this.sessionMeCentroid || this.sessionMeCentroid.length !== normalized.length) {
      this.sessionMeCentroid = normalized
      return
    }
    this.sessionMeCentroid = blendNormalized(
      this.sessionMeCentroid,
      normalized,
      ME_CENTROID_EMA_ALPHA
    )
  }

  private updateInterviewerCentroid(normalized: Float32Array): void {
    if (!this.interviewerCentroid || this.interviewerCentroid.length !== normalized.length) {
      this.interviewerCentroid = normalized
      return
    }
    this.interviewerCentroid = blendNormalized(
      this.interviewerCentroid,
      normalized,
      INTERVIEWER_EMA_ALPHA
    )
  }

  private ensureLoaded(): void {
    if (this.loaded) return
    this.loaded = true
    this.profilesById.clear()

    const rows = this.db
      .prepare(
        'SELECT id, name, embedding_blob, threshold, updated_at FROM voiceprint_profiles ORDER BY updated_at DESC'
      )
      .all() as unknown as VoiceprintProfileRow[]

    for (const row of rows) {
      if (!row.embedding_blob) continue
      const embedding = bufferToFloat32(row.embedding_blob)
      if (embedding.length === 0) continue
      this.profilesById.set(row.id, {
        id: row.id,
        name: row.name,
        embedding,
        threshold: Number(row.threshold),
        updatedAt: row.updated_at
      })
    }

    const savedActiveId = this.readActiveProfileId()
    if (savedActiveId && this.profilesById.has(savedActiveId)) {
      this.activeProfileId = savedActiveId
    } else {
      const first = this.listProfileItems()[0]
      this.activeProfileId = first?.id ?? null
    }
  }

  private getActiveProfile(): CachedVoiceprintProfile | null {
    if (!this.activeProfileId) return null
    return this.profilesById.get(this.activeProfileId) ?? null
  }

  private listProfileItems(): VoiceprintProfileItem[] {
    return Array.from(this.profilesById.values())
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map((item) => ({
        id: item.id,
        name: item.name,
        threshold: item.threshold,
        embeddingDim: item.embedding.length,
        updatedAt: item.updatedAt
      }))
  }

  private deriveNextProfileName(): string {
    if (this.profilesById.size === 0) {
      return DEFAULT_PROFILE_NAME
    }
    const existingNames = new Set(Array.from(this.profilesById.values()).map((p) => p.name))
    let index = this.profilesById.size + 1
    while (existingNames.has(`声纹模板 ${index}`)) {
      index += 1
    }
    return `声纹模板 ${index}`
  }

  private readActiveProfileId(): string | null {
    const row = this.db
      .prepare('SELECT value_json FROM app_settings WHERE key = ?')
      .get(ACTIVE_PROFILE_SETTING_KEY) as { value_json?: string } | undefined
    if (!row?.value_json) return null
    try {
      const parsed = JSON.parse(row.value_json)
      return typeof parsed === 'string' && parsed ? parsed : null
    } catch {
      return null
    }
  }

  private setActiveProfileId(id: string | null): void {
    this.activeProfileId = id
    this.resetSessionAdaptation()
    if (!id) {
      this.db.prepare('DELETE FROM app_settings WHERE key = ?').run(ACTIVE_PROFILE_SETTING_KEY)
      return
    }
    this.db
      .prepare(
        `INSERT INTO app_settings (key, value_json)
         VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json`
      )
      .run(ACTIVE_PROFILE_SETTING_KEY, JSON.stringify(id))
  }

  private getModelStatusInfo(): VoiceprintModelStatusInfo {
    if (!this.matcher) {
      return {
        status: 'unavailable',
        modelPath: '',
        sizeBytes: null,
        error: '本地声纹推理引擎未就绪'
      }
    }
    return this.matcher.getModelStatus()
  }

  private requireReadyMatcher(): VoiceprintMatcherPort {
    if (!this.matcher) {
      throw new Error('本地声纹推理引擎未就绪')
    }
    const info = this.matcher.getModelStatus()
    if (info.status !== 'ready') {
      throw new Error(info.error || '本地声纹模型尚未就绪，请先下载或导入模型文件')
    }
    return this.matcher
  }
}
