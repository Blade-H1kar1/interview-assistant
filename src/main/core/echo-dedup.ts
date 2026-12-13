export interface EchoDeduplicatorOptions {
  windowMs?: number
  micRetractWindowMs?: number
  similarityThreshold?: number
}

interface AudioRange {
  startMs: number
  endMs: number
}

interface RecordedSegment {
  range?: AudioRange
  normalized: string
  timestampMs: number
}

interface RecordedMicSegment extends RecordedSegment {
  segmentId: string
  highConfidenceMe: boolean
}

const DEFAULT_WINDOW_MS = 8_000
const DEFAULT_MIC_RETRACT_WINDOW_MS = 5_000
const DEFAULT_SIMILARITY_THRESHOLD = 0.65

export function normalizeEchoText(text: string): string {
  return text
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, '')
    .trim()
}

export function levenshteinDistance(a: string, b: string): number {
  const m = a.length
  const n = b.length
  if (m === 0) return n
  if (n === 0) return m

  let prev = new Array<number>(n + 1)
  let curr = new Array<number>(n + 1)
  for (let j = 0; j <= n; j += 1) {
    prev[j] = j
  }

  for (let i = 1; i <= m; i += 1) {
    curr[0] = i
    const charA = a.charCodeAt(i - 1)
    for (let j = 1; j <= n; j += 1) {
      const cost = charA === b.charCodeAt(j - 1) ? 0 : 1
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost)
    }
    const tmp = prev
    prev = curr
    curr = tmp
  }

  return prev[n]
}

function countSharedChars(a: string, b: string): number {
  const freqA = new Map<string, number>()
  for (const ch of a) {
    freqA.set(ch, (freqA.get(ch) ?? 0) + 1)
  }

  let shared = 0
  for (const ch of b) {
    const count = freqA.get(ch) ?? 0
    if (count > 0) {
      shared += 1
      freqA.set(ch, count - 1)
    }
  }
  return shared
}

function charOverlapRatio(a: string, b: string): number {
  return (2 * countSharedChars(a, b)) / (a.length + b.length)
}

function shorterCoverageRatio(shorter: string, longer: string): number {
  if (shorter.length < 3) return 0
  if (longer.includes(shorter)) {
    return 0.92
  }
  const shared = countSharedChars(shorter, longer)
  const coverage = shared / shorter.length
  return shorter.length >= 4 && coverage >= 0.78 ? coverage : 0
}

export function calculateNormalizedSimilarity(textA: string, textB: string): number {
  const a = normalizeEchoText(textA)
  const b = normalizeEchoText(textB)
  if (!a || !b) return 0
  if (a === b) return 1

  const maxLen = Math.max(a.length, b.length)
  const editSimilarity = 1 - levenshteinDistance(a, b) / maxLen
  const overlap = charOverlapRatio(a, b)

  const [shorter, longer] = a.length <= b.length ? [a, b] : [b, a]
  const coverage = shorterCoverageRatio(shorter, longer)

  return Math.max(editSimilarity, overlap, coverage)
}

function overlaps(a?: AudioRange, b?: AudioRange): boolean {
  if (!a || !b) return !a && !b
  return Math.max(a.startMs, b.startMs) < Math.min(a.endMs, b.endMs)
}

function criticalTerms(text: string): string {
  return text.match(/没有|没|不|无|未|否|非|[零一二三四五六七八九十百千万亿两\d]+/g)?.join('|') ?? ''
}

export class EchoDeduplicator {
  private readonly windowMs: number
  private readonly micRetractWindowMs: number
  private readonly similarityThreshold: number
  private recentInterviewerSegments: RecordedSegment[] = []
  private recentMicSegments: RecordedMicSegment[] = []
  private currentSystemInterim: RecordedSegment | null = null

  constructor(options?: EchoDeduplicatorOptions) {
    this.windowMs = options?.windowMs ?? DEFAULT_WINDOW_MS
    this.micRetractWindowMs = options?.micRetractWindowMs ?? DEFAULT_MIC_RETRACT_WINDOW_MS
    this.similarityThreshold = options?.similarityThreshold ?? DEFAULT_SIMILARITY_THRESHOLD
  }

  updateSystemInterim(text: string, timestampMs: number): void {
    this.prune(timestampMs)
    const normalized = normalizeEchoText(text)
    if (!normalized) {
      this.currentSystemInterim = null
      return
    }
    this.currentSystemInterim = { normalized, timestampMs }
  }

  clearSystemInterim(): void {
    this.currentSystemInterim = null
  }

  recordInterviewerSegment(text: string, timestampMs: number, range?: AudioRange): void {
    this.prune(timestampMs)
    this.currentSystemInterim = null
    const normalized = normalizeEchoText(text)
    if (!normalized) return
    this.recentInterviewerSegments.push({ normalized, timestampMs, range })
  }

  recordMicSegment(
    segmentId: string,
    text: string,
    timestampMs: number,
    highConfidenceMe = false,
    range?: AudioRange
  ): void {
    this.prune(timestampMs)
    const normalized = normalizeEchoText(text)
    if (!normalized) return
    this.recentMicSegments.push({
      segmentId,
      range,
      normalized,
      timestampMs,
      highConfidenceMe
    })
  }

  recordInterviewerFinalAndFindRetractions(text: string, timestampMs: number, range?: AudioRange): string[] {
    this.recordInterviewerSegment(text, timestampMs, range)
    const retractedIds: string[] = []
    this.recentMicSegments = this.recentMicSegments.filter((mic) => {
      if (mic.highConfidenceMe || !this.matchesFinal(mic.normalized, mic.range)) return true
      retractedIds.push(mic.segmentId)
      return false
    })
    return retractedIds
  }

  private matchesFinal(mic: string, range?: AudioRange): boolean {
    if (!mic) return false
    const candidates = this.recentInterviewerSegments.filter((s) => overlaps(s.range, range))
    const terms = criticalTerms(mic)
    const matches = (text: string): boolean =>
      !(mic.startsWith('我') && !text.startsWith('我')) &&
      !(text.endsWith('吗') && !mic.endsWith('吗') && mic.length < 12) &&
      terms === criticalTerms(text) &&
      calculateNormalizedSimilarity(mic, text) >= this.similarityThreshold
    return candidates.some((s) => matches(s.normalized)) ||
      (candidates.length > 1 && matches(candidates.map((s) => s.normalized).join('')))
  }

  shouldSuppressMicInterim(micText: string, timestampMs: number): boolean {
    return this.matchesInterviewerWindow(micText, timestampMs)
  }

  isEcho(micText: string, timestampMs: number, range?: AudioRange): boolean {
    this.prune(timestampMs)
    return this.matchesFinal(normalizeEchoText(micText), range)
  }

  clear(): void {
    this.recentInterviewerSegments = []
    this.recentMicSegments = []
    this.currentSystemInterim = null
  }

  private matchesInterviewerWindow(micText: string, timestampMs: number): boolean {
    this.prune(timestampMs)
    const normalizedMic = normalizeEchoText(micText)
    if (!normalizedMic) {
      return false
    }

    if (
      this.currentSystemInterim &&
      calculateNormalizedSimilarity(normalizedMic, this.currentSystemInterim.normalized) >=
        this.similarityThreshold
    ) {
      return true
    }

    for (const seg of this.recentInterviewerSegments) {
      if (calculateNormalizedSimilarity(normalizedMic, seg.normalized) >= this.similarityThreshold) {
        return true
      }
    }

    const parts = this.recentInterviewerSegments.map((s) => s.normalized)
    if (this.currentSystemInterim) {
      parts.push(this.currentSystemInterim.normalized)
    }
    if (parts.length > 1) {
      const combined = parts.join('')
      if (calculateNormalizedSimilarity(normalizedMic, combined) >= this.similarityThreshold) {
        return true
      }
    }

    return false
  }

  private prune(nowMs: number): void {
    const interviewerCutoff = nowMs - this.windowMs
    this.recentInterviewerSegments = this.recentInterviewerSegments.filter(
      (item) => item.timestampMs >= interviewerCutoff
    )
    if (this.currentSystemInterim && this.currentSystemInterim.timestampMs < interviewerCutoff) {
      this.currentSystemInterim = null
    }
    const micCutoff = nowMs - this.micRetractWindowMs
    this.recentMicSegments = this.recentMicSegments.filter(
      (item) => item.timestampMs >= micCutoff
    )
  }
}
