export interface EchoDeduplicatorOptions {
  windowMs?: number
  similarityThreshold?: number
}

interface RecordedSegment {
  normalized: string
  timestampMs: number
}

const DEFAULT_WINDOW_MS = 5_000
const DEFAULT_SIMILARITY_THRESHOLD = 0.65

export function normalizeEchoText(text: string): string {
  return text
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, '')
    .trim()
}

function levenshteinDistance(a: string, b: string): number {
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

function charOverlapRatio(a: string, b: string): number {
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

  return (2 * shared) / (a.length + b.length)
}

export function calculateNormalizedSimilarity(textA: string, textB: string): number {
  const a = normalizeEchoText(textA)
  const b = normalizeEchoText(textB)
  if (!a || !b) return 0
  if (a === b) return 1

  const maxLen = Math.max(a.length, b.length)
  const editSimilarity = 1 - levenshteinDistance(a, b) / maxLen
  const overlap = charOverlapRatio(a, b)

  // Handle partial speaker echo (e.g. mic only picked up a substantial substring)
  const minLen = Math.min(a.length, b.length)
  const substringRatio = minLen >= 4 && (a.includes(b) || b.includes(a)) ? 0.9 : 0

  return Math.max(editSimilarity, overlap, substringRatio)
}

export class EchoDeduplicator {
  private readonly windowMs: number
  private readonly similarityThreshold: number
  private recentInterviewerSegments: RecordedSegment[] = []

  constructor(options?: EchoDeduplicatorOptions) {
    this.windowMs = options?.windowMs ?? DEFAULT_WINDOW_MS
    this.similarityThreshold = options?.similarityThreshold ?? DEFAULT_SIMILARITY_THRESHOLD
  }

  recordInterviewerSegment(text: string, timestampMs: number): void {
    this.prune(timestampMs)
    const normalized = normalizeEchoText(text)
    if (!normalized) return
    this.recentInterviewerSegments.push({ normalized, timestampMs })
  }

  isEcho(micText: string, timestampMs: number): boolean {
    this.prune(timestampMs)
    const normalizedMic = normalizeEchoText(micText)
    if (!normalizedMic || this.recentInterviewerSegments.length === 0) {
      return false
    }

    for (const seg of this.recentInterviewerSegments) {
      if (calculateNormalizedSimilarity(normalizedMic, seg.normalized) >= this.similarityThreshold) {
        return true
      }
    }

    if (this.recentInterviewerSegments.length > 1) {
      const combined = this.recentInterviewerSegments.map((s) => s.normalized).join('')
      if (calculateNormalizedSimilarity(normalizedMic, combined) >= this.similarityThreshold) {
        return true
      }
    }

    return false
  }

  clear(): void {
    this.recentInterviewerSegments = []
  }

  private prune(nowMs: number): void {
    const cutoff = nowMs - this.windowMs
    this.recentInterviewerSegments = this.recentInterviewerSegments.filter(
      (item) => item.timestampMs >= cutoff
    )
  }
}
