import {
  KNOWLEDGE_DIRECT_INJECTION_CHAR_LIMIT,
  KNOWLEDGE_PINNED_HARD_CAP
} from '@shared/domain'
import type { SqliteDb } from './db'

export const DIRECT_INJECTION_CHAR_LIMIT = KNOWLEDGE_DIRECT_INJECTION_CHAR_LIMIT
const PINNED_DIRECT_INJECTION_CHAR_CAP = KNOWLEDGE_PINNED_HARD_CAP
const MAX_ENTRY_CHUNK_CHARS = 1100
const BM25_TOP_K = 5
const BM25_CANDIDATE_LIMIT = 36
const BM25_CHAR_BUDGET = 3200
const BM25_MIN_RELEVANCE_SCORE = 1.5
const STRONG_TOP_SCORE_THRESHOLD = 6.0
const TAIL_SCORE_DROP_RATIO = 0.35
const HIGH_CONFIDENCE_MIN_PRIMARY_SCORE = 8.0
const HIGH_CONFIDENCE_MIN_HEADING_MATCHES = 2
const HIGH_CONFIDENCE_MIN_DISTINCTIVE_MATCHES = 2
const IDF_MIN_WEIGHT = 0.25
const IDF_MAX_WEIGHT = 2.0
const DISTINCTIVE_TOKEN_MIN_IDF = 1.0
const OVERFLOW_PINNED_BOOST = 2.0
const MAX_CACHED_FREQUENCIES = 4096
const MAX_PRIMARY_QUERY_TOKENS = 24
const MAX_CONTEXT_QUERY_TOKENS = 16
const SHORT_FOLLOWUP_MAX_TOKENS = 2
const MAX_SEARCH_TAGS_PER_CHUNK = 16
const MAX_SEARCH_TAG_CHARS = 80

const ANAPHORIC_FOLLOWUP_CUES: readonly string[] = [
  '上个问题',
  '上一个问题',
  '刚才',
  '刚刚',
  '这个',
  '那个',
  '为什么没',
  '继续',
  '详细说说',
  '展开',
  '补充',
  '追加',
  '进一步'
]

const CJK_STOP_BIGRAMS = new Set([
  '请问',
  '怎么',
  '如何',
  '什么',
  '为什',
  '么解',
  '解决',
  '决的',
  '比较',
  '样去',
  '么是',
  '么要',
  '哪些',
  '哪个',
  '区别',
  '原理',
  '实现',
  '处理',
  '办法',
  '方式',
  '方案',
  '常见',
  '一般',
  '通常',
  '如果',
  '出现',
  '发生',
  '遇到',
  '问题',
  '情况',
  '场景',
  '时候',
  '进行',
  '需要',
  '应该',
  '介绍',
  '绍一',
  '一下',
  '一个',
  '我们',
  '你们',
  '可以',
  '这个',
  '那个',
  '刚才',
  '说说',
  '聊聊',
  '谈谈',
  '就是',
  '然后',
  '其实',
  '里面',
  '这边',
  '那边'
])

function isAsciiToken(token: string): boolean {
  return /^[a-z0-9_+#./-]+$/.test(token)
}

function extractAsciiTokens(text: string): string[] {
  const rawMatches = text.match(/[A-Za-z0-9_+#./-]+/g)
  if (!rawMatches) return []
  const tokens: string[] = []
  for (const raw of rawMatches) {
    const cleaned = raw.replace(/^[./-]+|[./-]+$/g, '')
    if (cleaned.length < 2) continue
    const lower = cleaned.toLowerCase()
    tokens.push(lower)

    // Split separator-joined identifiers and true camelCase/PascalCase compounds
    // without breaking short-prefix names like "MySQL" into "my" + "sql"
    const separatorParts = cleaned
      .split(/[-_./\s]+/)
      .filter((part) => part.length >= 2)
    for (const seg of separatorParts) {
      const segLower = seg.toLowerCase()
      if (segLower !== lower) {
        tokens.push(segLower)
      }
      const camelParts = seg
        .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
        .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
        .split(/\s+/)
        .map((part) => part.toLowerCase())
      if (camelParts.length > 1 && camelParts.every((part) => part.length >= 3)) {
        for (const part of camelParts) {
          if (part !== lower && part !== segLower) {
            tokens.push(part)
          }
        }
      }
    }
  }
  return tokens
}

function extractCjkBigrams(normalized: string): string[] {
  const runs = normalized.match(/[\u4e00-\u9fff]+/g)
  if (!runs) return []
  const tokens: string[] = []
  for (const run of runs) {
    if (run.length === 1) {
      tokens.push(run)
      continue
    }
    for (let i = 0; i < run.length - 1; i += 1) {
      tokens.push(run.slice(i, i + 2))
    }
  }
  return tokens
}

export function tokenizeForFts(text: string): string {
  const normalized = text.toLowerCase()
  return [...extractAsciiTokens(text), ...extractCjkBigrams(normalized)].join(' ')
}

function extractQueryTokens(text: string, limit: number): string[] {
  const rawTokens = tokenizeForFts(text)
    .split(/\s+/)
    .filter((token) => token.length > 0 && !CJK_STOP_BIGRAMS.has(token))

  return Array.from(new Set(rawTokens)).slice(0, limit)
}

function shouldUseRecentContext(questionText: string, primaryTokens: string[]): boolean {
  const trimmed = questionText.trim()
  if (!trimmed) return true
  if (primaryTokens.length <= SHORT_FOLLOWUP_MAX_TOKENS) return true
  return ANAPHORIC_FOLLOWUP_CUES.some((cue) => trimmed.includes(cue))
}

function extractContextSupplementaryTokens(
  recentContextTexts: string[],
  primaryTokenSet: Set<string>
): string[] {
  if (recentContextTexts.length === 0) return []

  const asciiTokens: string[] = []
  const cjkTokens: string[] = []
  const seen = new Set<string>(primaryTokenSet)

  for (let i = recentContextTexts.length - 1; i >= 0; i -= 1) {
    const text = recentContextTexts[i]?.trim()
    if (!text) continue
    for (const token of extractAsciiTokens(text)) {
      if (seen.has(token)) continue
      seen.add(token)
      asciiTokens.push(token)
    }
    for (const token of extractCjkBigrams(text.toLowerCase())) {
      if (token.length < 2 || CJK_STOP_BIGRAMS.has(token) || seen.has(token)) continue
      seen.add(token)
      cjkTokens.push(token)
    }
  }

  return [...asciiTokens, ...cjkTokens].slice(0, MAX_CONTEXT_QUERY_TOKENS)
}

function buildFtsMatchClause(tokens: string[]): string | null {
  const unique = Array.from(new Set(tokens.filter(Boolean)))
  if (unique.length === 0) return null
  return unique.map((token) => `"${token.replace(/"/g, '""')}"`).join(' OR ')
}

export function buildFtsQuery(questionText: string): string | null {
  const primaryTokens = extractQueryTokens(questionText, MAX_PRIMARY_QUERY_TOKENS)
  return buildFtsMatchClause(primaryTokens)
}

interface MarkdownSection {
  heading: string | null
  body: string
}

function splitMarkdownIntoSections(normalized: string): MarkdownSection[] {
  const lines = normalized.split('\n')
  const sections: MarkdownSection[] = []
  let currentHeading: string | null = null
  let currentLines: string[] = []
  let inCodeFence = false

  const flushSection = (): void => {
    const body = currentLines.join('\n').trim()
    if (currentHeading !== null || body.length > 0) {
      sections.push({ heading: currentHeading, body })
    }
    currentHeading = null
    currentLines = []
  }

  for (const line of lines) {
    const trimmed = line.trim()
    if (/^```/.test(trimmed)) {
      inCodeFence = !inCodeFence
      currentLines.push(line)
      continue
    }

    if (!inCodeFence && /^#{1,6}\s+.+$/.test(trimmed)) {
      flushSection()
      currentHeading = trimmed
      continue
    }

    currentLines.push(line)
  }

  flushSection()
  return sections
}

function splitUnsplittableSegment(text: string, maxChars: number): string[] {
  const parts: string[] = []
  let remaining = text.trim()
  while (remaining.length > maxChars) {
    let splitAt = remaining.lastIndexOf(' ', maxChars)
    if (splitAt < Math.floor(maxChars * 0.5)) {
      splitAt = maxChars
    }
    parts.push(remaining.slice(0, splitAt).trim())
    remaining = remaining.slice(splitAt).trim()
  }
  if (remaining) {
    parts.push(remaining)
  }
  return parts
}

function splitLineBySentences(line: string, maxChars: number): string[] {
  if (line.length <= maxChars) return [line]
  const sentences = (line.match(/[^。！？；;]+[。！？；;]?/g) ?? [line])
    .map((segment) => segment.trim())
    .filter(Boolean)

  const units: string[] = []
  for (const sentence of sentences) {
    if (sentence.length <= maxChars) {
      units.push(sentence)
    } else {
      units.push(...splitUnsplittableSegment(sentence, maxChars))
    }
  }
  return units
}

function splitBodyBySemanticBoundaries(body: string, maxBodyChars: number): string[] {
  const paragraphs = body
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean)

  const atomicUnits: Array<{ text: string; joiner: string }> = []
  for (const paragraph of paragraphs) {
    if (paragraph.length <= maxBodyChars) {
      atomicUnits.push({ text: paragraph, joiner: '\n\n' })
      continue
    }

    const lines = paragraph
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
    for (const line of lines) {
      if (line.length <= maxBodyChars) {
        atomicUnits.push({ text: line, joiner: '\n' })
        continue
      }
      for (const sentence of splitLineBySentences(line, maxBodyChars)) {
        atomicUnits.push({ text: sentence, joiner: '' })
      }
    }
  }

  const packed: string[] = []
  let buffer = ''

  for (const unit of atomicUnits) {
    if (!buffer) {
      buffer = unit.text
      continue
    }
    const candidate = `${buffer}${unit.joiner}${unit.text}`
    if (candidate.length <= maxBodyChars) {
      buffer = candidate
      continue
    }
    packed.push(buffer.trim())
    buffer = unit.text
  }

  if (buffer.trim()) {
    packed.push(buffer.trim())
  }
  return packed
}

export function splitDocumentIntoChunks(content: string): string[] {
  const normalized = content.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim()
  if (!normalized) return []

  const sections = splitMarkdownIntoSections(normalized)
  const chunks: string[] = []

  for (const section of sections) {
    if (!section.body) {
      // Skip heading-only filler sections (e.g. "## 二、MySQL 与 SQL 调优（11题）")
      continue
    }

    const fullSection = section.heading ? `${section.heading}\n${section.body}` : section.body
    if (fullSection.length <= MAX_ENTRY_CHUNK_CHARS) {
      chunks.push(fullSection)
      continue
    }

    const headingOverhead = section.heading ? section.heading.length + 1 : 0
    const maxBodyChars = Math.max(200, MAX_ENTRY_CHUNK_CHARS - headingOverhead)
    const bodyParts = splitBodyBySemanticBoundaries(section.body, maxBodyChars)
    for (const part of bodyParts) {
      chunks.push(section.heading ? `${section.heading}\n${part}` : part)
    }
  }

  return chunks
}

interface FrequencyCache {
  scope: string
  totalChunks: number
  frequencies: Map<string, number>
}

// One cache generation per connection. Every index mutation expires the generation.
const frequencyCache = new WeakMap<SqliteDb, FrequencyCache>()

export function deleteDocumentChunks(db: SqliteDb, docId: string): void {
  frequencyCache.delete(db)
  db.prepare('DELETE FROM knowledge_chunks_fts WHERE doc_id = ?').run(docId)
  db.prepare('DELETE FROM knowledge_chunks WHERE doc_id = ?').run(docId)
}

export interface InsertedKnowledgeChunk {
  id: string
  chunkIndex: number
  content: string
}

export interface KnowledgeChunkTagUpdate {
  chunkId: string
  tags: string[]
}

function normalizeSearchTags(tags: string[]): string[] {
  const seen = new Set<string>()
  const normalized: string[] = []
  for (const raw of tags) {
    const trimmed = raw.trim().replace(/\s+/g, ' ').slice(0, MAX_SEARCH_TAG_CHARS)
    if (!trimmed) continue
    const key = trimmed.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    normalized.push(trimmed)
    if (normalized.length >= MAX_SEARCH_TAGS_PER_CHUNK) break
  }
  return normalized
}

export function replaceDocumentChunks(params: {
  db: SqliteDb
  generateId: () => string
  docId: string
  docTitle: string
  content: string
}): InsertedKnowledgeChunk[] {
  const { db, generateId, docId, docTitle, content } = params
  deleteDocumentChunks(db, docId)

  const chunks = splitDocumentIntoChunks(content)
  if (chunks.length === 0) return []

  const insertChunk = db.prepare(
    `INSERT INTO knowledge_chunks (id, doc_id, chunk_index, content, search_tags)
     VALUES (?, ?, ?, ?, ?)`
  )
  const insertFts = db.prepare(
    `INSERT INTO knowledge_chunks_fts (chunk_id, doc_id, indexed_content)
     VALUES (?, ?, ?)`
  )

  const inserted: InsertedKnowledgeChunk[] = []
  chunks.forEach((chunkContent, chunkIndex) => {
    const chunkId = generateId()
    const searchTags = ''
    insertChunk.run(chunkId, docId, chunkIndex, chunkContent, searchTags)
    insertFts.run(
      chunkId,
      docId,
      tokenizeForFts(`${docTitle}\n${chunkContent}\n${searchTags}`)
    )
    inserted.push({ id: chunkId, chunkIndex, content: chunkContent })
  })

  return inserted
}

export function updateKnowledgeChunksSearchTags(
  db: SqliteDb,
  docId: string,
  updates: KnowledgeChunkTagUpdate[]
): number {
  if (updates.length === 0) return 0

  const docRow = db
    .prepare('SELECT title FROM knowledge_documents WHERE id = ?')
    .get(docId) as { title?: string } | undefined
  if (!docRow || typeof docRow.title !== 'string') {
    return 0
  }

  const selectChunk = db.prepare(
    'SELECT id, content FROM knowledge_chunks WHERE id = ? AND doc_id = ?'
  )
  const updateChunk = db.prepare(
    'UPDATE knowledge_chunks SET search_tags = ? WHERE id = ? AND doc_id = ?'
  )
  const deleteFts = db.prepare('DELETE FROM knowledge_chunks_fts WHERE chunk_id = ?')
  const insertFts = db.prepare(
    `INSERT INTO knowledge_chunks_fts (chunk_id, doc_id, indexed_content)
     VALUES (?, ?, ?)`
  )

  frequencyCache.delete(db)
  let updatedCount = 0
  for (const update of updates) {
    const chunkRow = selectChunk.get(update.chunkId, docId) as
      | { id: string; content: string }
      | undefined
    if (!chunkRow) continue

    const searchTags = normalizeSearchTags(update.tags).join(' ')
    updateChunk.run(searchTags, update.chunkId, docId)
    deleteFts.run(update.chunkId)
    insertFts.run(
      update.chunkId,
      docId,
      tokenizeForFts(`${docRow.title}\n${chunkRow.content}\n${searchTags}`)
    )
    updatedCount += 1
  }

  return updatedCount
}

export function refreshDocumentFtsTitle(
  db: SqliteDb,
  docId: string,
  docTitle: string
): void {
  frequencyCache.delete(db)
  const chunks = db
    .prepare('SELECT id, content, search_tags FROM knowledge_chunks WHERE doc_id = ?')
    .all(docId) as Array<{ id: string; content: string; search_tags?: string }>

  db.prepare('DELETE FROM knowledge_chunks_fts WHERE doc_id = ?').run(docId)
  const insertFts = db.prepare(
    'INSERT INTO knowledge_chunks_fts (chunk_id, doc_id, indexed_content) VALUES (?, ?, ?)'
  )
  for (const chunk of chunks) {
    insertFts.run(
      chunk.id,
      docId,
      tokenizeForFts(`${docTitle}\n${chunk.content}\n${chunk.search_tags ?? ''}`)
    )
  }
}

export const CHUNK_ENRICHMENT_SYSTEM_PROMPT =
  '你是通用面试知识库检索增强助手，服务于各行各业（技术、金融、医疗、法律、营销、运营、产品、管理等）。你的任务是为每个知识片段生成面试官在真实口语提问时可能使用的口语化问法、痛点表达与领域同义词，帮助全文检索引擎跨越口语与书面术语的鸿沟。严格只输出合法的 JSON 数组，不要输出任何额外说明或 Markdown 包装。'

export function buildChunkEnrichmentPrompt(
  docTitle: string,
  chunks: Array<{ index: number; content: string }>
): string {
  const chunkBlocks = chunks
    .map((chunk) => `[chunk index=${chunk.index}]\n${chunk.content.trim()}`)
    .join('\n\n---\n\n')

  return [
    `文档标题：${docTitle}`,
    '',
    '请为以下每个知识片段分别生成 5～8 条面试官可能用到的口语化问法、常见痛点表述或领域同义词/别名（中英文均可，贴合该片段所属行业的真实口语习惯）。',
    '严格只输出一个 JSON 数组，格式为：',
    '[{"index": 0, "tags": ["口语问法1", "同义表达2", "..."]}]',
    '要求：',
    '1. index 必须与输入中的 chunk index 一一对应。',
    '2. 每条 tag 尽量简短精炼（2～20 字），覆盖口语痛点词与常见别名，不要重复原文标题逐字抄写。',
    '3. 只输出 JSON 数组本身，不要包含解释性文字。',
    '',
    chunkBlocks
  ].join('\n')
}

function tryParseEnrichmentArray(candidate: string): Map<number, string[]> | null {
  try {
    const parsed: unknown = JSON.parse(candidate)
    if (!Array.isArray(parsed)) return null
    const result = new Map<number, string[]>()
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue
      const record = item as { index?: unknown; tags?: unknown }
      if (typeof record.index !== 'number' || !Number.isInteger(record.index)) continue
      if (!Array.isArray(record.tags)) continue
      const tags = normalizeSearchTags(
        record.tags.filter((tag): tag is string => typeof tag === 'string')
      )
      if (tags.length > 0) {
        result.set(record.index, tags)
      }
    }
    return result.size > 0 ? result : null
  } catch {
    return null
  }
}

export function parseChunkEnrichmentResponse(raw: string): Map<number, string[]> {
  const trimmed = raw.trim()
  if (!trimmed) return new Map()

  const direct = tryParseEnrichmentArray(trimmed)
  if (direct) return direct

  const fenceRegex = /```(?:json)?\s*([\s\S]*?)```/gi
  let fenceMatch = fenceRegex.exec(trimmed)
  while (fenceMatch !== null) {
    const parsed = tryParseEnrichmentArray(fenceMatch[1].trim())
    if (parsed) return parsed
    fenceMatch = fenceRegex.exec(trimmed)
  }

  // Scan balanced [...] JSON array spans to tolerate noisy CLI banners like "[INFO] ..."
  let bestMatch: Map<number, string[]> | null = null
  for (let start = 0; start < trimmed.length; start += 1) {
    if (trimmed[start] !== '[') continue
    let depth = 0
    let inString = false
    let escaped = false
    for (let end = start; end < trimmed.length; end += 1) {
      const ch = trimmed[end]
      if (inString) {
        if (escaped) {
          escaped = false
        } else if (ch === '\\') {
          escaped = true
        } else if (ch === '"') {
          inString = false
        }
        continue
      }
      if (ch === '"') {
        inString = true
      } else if (ch === '[') {
        depth += 1
      } else if (ch === ']') {
        depth -= 1
        if (depth === 0) {
          const parsed = tryParseEnrichmentArray(trimmed.slice(start, end + 1))
          if (parsed && (!bestMatch || parsed.size > bestMatch.size)) {
            bestMatch = parsed
          }
          break
        }
      }
    }
  }

  return bestMatch ?? new Map()
}

export const KNOWLEDGE_INDEX_VERSION = 3
const KNOWLEDGE_INDEX_VERSION_KEY = 'knowledge_index_version'

export function ensureKnowledgeIndexVersion(
  db: SqliteDb,
  generateId: () => string
): boolean {
  const row = db
    .prepare('SELECT value_json FROM app_settings WHERE key = ?')
    .get(KNOWLEDGE_INDEX_VERSION_KEY) as { value_json?: string } | undefined

  const currentVersion = row?.value_json ? Number(row.value_json) : 0
  if (Number.isFinite(currentVersion) && currentVersion >= KNOWLEDGE_INDEX_VERSION) {
    return false
  }

  const docs = db
    .prepare('SELECT id, title, content FROM knowledge_documents')
    .all() as Array<{ id: string; title: string; content: string }>

  for (const doc of docs) {
    replaceDocumentChunks({
      db,
      generateId,
      docId: doc.id,
      docTitle: doc.title,
      content: doc.content
    })
  }

  db.prepare(
    `INSERT INTO app_settings (key, value_json)
     VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json`
  ).run(KNOWLEDGE_INDEX_VERSION_KEY, String(KNOWLEDGE_INDEX_VERSION))

  return docs.length > 0
}

export interface RetrieveKnowledgeOptions {
  excludeDocIds?: string[]
  recentContextTexts?: string[]
}

export interface RetrievedKnowledgeContext {
  directBlocks: string[]
  retrievedBlocks: string[]
  sourceBadges: string[]
  mode: 'none' | 'direct' | 'bm25' | 'hybrid'
}

interface MountedDocRow {
  doc_version: string
  doc_id: string
  doc_title: string
  content: string
  char_count: number
  is_pinned: number
}

interface Bm25HitRow {
  doc_id: string
  doc_title: string
  content: string
  search_tags?: string
  bm25_score: number
}

interface TokenIdfProfile {
  readonly weights: ReadonlyMap<string, number>
  readonly totalChunks: number
}

interface CandidateScore {
  total: number
  primaryScore: number
  primaryHeadingMatches: number
  distinctivePrimaryMatches: number
  distinctiveHeadingOrTagMatches: number
  isHighConfidence: boolean
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function isDistinctiveToken(token: string, idfWeight: number): boolean {
  return idfWeight >= DISTINCTIVE_TOKEN_MIN_IDF || isAsciiToken(token)
}

function computeTokenIdfProfile(params: {
  db: SqliteDb
  docVersions: Map<string, string>
  excludedDocIds: string[]
  tokens: string[]
}): TokenIdfProfile {
  const { db, docVersions, excludedDocIds, tokens } = params
  const docIds = [...docVersions.keys()].sort()
  const uniqueTokens = Array.from(new Set(tokens.filter(Boolean)))
  const weights = new Map<string, number>()
  if (uniqueTokens.length === 0 || docIds.length === 0) {
    return { weights, totalChunks: 0 }
  }

  const docPlaceholders = docIds.map(() => '?').join(', ')
  const excludeDocClause =
    excludedDocIds.length > 0
      ? `AND doc_id NOT IN (${excludedDocIds.map(() => '?').join(', ')})`
      : ''

  const scope = JSON.stringify([docIds.map(id => [id, docVersions.get(id)]), [...excludedDocIds].sort()])
  let cache = frequencyCache.get(db)
  if (cache?.scope !== scope) {
    const row = db.prepare(
      `SELECT COUNT(*) AS total FROM knowledge_chunks
       WHERE doc_id IN (${docPlaceholders}) ${excludeDocClause}`
    ).get(...docIds, ...excludedDocIds)
    cache = { scope, totalChunks: Number(row?.total ?? 0), frequencies: new Map() }
    frequencyCache.set(db, cache)
  }
  const { totalChunks, frequencies } = cache
  if (!totalChunks) return { weights, totalChunks }

  if (frequencies.size + uniqueTokens.length > MAX_CACHED_FREQUENCIES) frequencies.clear()
  const missing = uniqueTokens.filter(token => !frequencies.has(token))
  if (missing.length) {
    const rows = db.prepare(
      `SELECT terms.key AS idx, COUNT(*) AS df
       FROM json_each(?) terms CROSS JOIN knowledge_chunks_fts
       WHERE doc_id IN (${docPlaceholders}) ${excludeDocClause}
         AND knowledge_chunks_fts MATCH terms.value
       GROUP BY terms.key`
    ).all(JSON.stringify(missing.map(token => buildFtsMatchClause([token]))), ...docIds, ...excludedDocIds)
    for (const token of missing) frequencies.set(token, 0)
    for (const row of rows) frequencies.set(missing[Number(row.idx)], Number(row.df))
  }

  for (const token of uniqueTokens) {
    const df = frequencies.get(token) ?? 0
    const rawIdf = Math.log((totalChunks + 1) / (df + 1)) + 0.5
    weights.set(token, clamp(rawIdf, IDF_MIN_WEIGHT, IDF_MAX_WEIGHT))
  }

  return { weights, totalChunks }
}

function extractMarkdownHeadings(content: string): string[] {
  const headings: string[] = []
  const regex = /^#{1,6}\s+(.+)$/gm
  let match: RegExpExecArray | null = regex.exec(content)
  while (match !== null) {
    headings.push(match[1].trim())
    match = regex.exec(content)
  }
  return headings
}

function scoreBm25Candidate(params: {
  hit: Bm25HitRow
  primaryTokens: string[]
  contextTokens: string[]
  idfProfile: TokenIdfProfile
}): CandidateScore {
  const { hit, primaryTokens, contextTokens, idfProfile } = params
  const headings = extractMarkdownHeadings(hit.content)
  const titleHeadingTokens = new Set(
    tokenizeForFts(`${hit.doc_title}\n${headings.join('\n')}`)
      .split(/\s+/)
      .filter(Boolean)
  )
  const bodyTokens = new Set(tokenizeForFts(hit.content).split(/\s+/).filter(Boolean))
  const tagTokens = new Set(
    tokenizeForFts(hit.search_tags ?? '')
      .split(/\s+/)
      .filter(Boolean)
  )

  const baseBm25 = Math.max(0, -Number(hit.bm25_score || 0)) * 0.5
  let primaryScore = 0
  let contextScore = 0
  let primaryHeadingMatches = 0
  let distinctivePrimaryMatches = 0
  let distinctiveHeadingOrTagMatches = 0
  let matchedPrimary = false
  let matchedContext = false

  for (const token of primaryTokens) {
    const idfWeight = idfProfile.weights.get(token) ?? 1.0
    const asciiBonus = isAsciiToken(token) ? 0.5 : 0
    const distinctive = isDistinctiveToken(token, idfWeight)
    let matchedInBody = false
    let matchedInHeading = false
    let matchedInTags = false

    if (bodyTokens.has(token)) {
      primaryScore += (1.5 + asciiBonus) * idfWeight
      matchedInBody = true
    }
    if (titleHeadingTokens.has(token)) {
      primaryScore += 2.5 * idfWeight
      primaryHeadingMatches += 1
      matchedInHeading = true
    }
    if (tagTokens.has(token)) {
      primaryScore += (2.0 + asciiBonus) * idfWeight
      matchedInTags = true
    }

    if (matchedInBody || matchedInHeading || matchedInTags) {
      matchedPrimary = true
      if (distinctive) {
        distinctivePrimaryMatches += 1
        if (matchedInHeading || matchedInTags) {
          distinctiveHeadingOrTagMatches += 1
        }
      }
    }
  }

  for (const token of contextTokens) {
    const idfWeight = idfProfile.weights.get(token) ?? 1.0
    const asciiBonus = isAsciiToken(token) ? 0.4 : 0
    if (bodyTokens.has(token)) {
      contextScore += (0.6 + asciiBonus) * idfWeight
      matchedContext = true
    }
    if (titleHeadingTokens.has(token)) {
      contextScore += 1.2 * idfWeight
      matchedContext = true
    }
    if (tagTokens.has(token)) {
      contextScore += (0.8 + asciiBonus) * idfWeight
      matchedContext = true
    }
  }

  let total = baseBm25 + primaryScore + contextScore
  if (matchedPrimary && matchedContext) {
    total += 1.5
  }

  const hasDistinctiveAnchor = distinctiveHeadingOrTagMatches >= 1
  const hasSufficientDistinctiveMatches =
    distinctivePrimaryMatches >= HIGH_CONFIDENCE_MIN_DISTINCTIVE_MATCHES ||
    (primaryHeadingMatches >= HIGH_CONFIDENCE_MIN_HEADING_MATCHES && hasDistinctiveAnchor)
  const isHighConfidence =
    primaryScore >= HIGH_CONFIDENCE_MIN_PRIMARY_SCORE &&
    hasDistinctiveAnchor &&
    hasSufficientDistinctiveMatches

  return {
    total,
    primaryScore,
    primaryHeadingMatches,
    distinctivePrimaryMatches,
    distinctiveHeadingOrTagMatches,
    isHighConfidence
  }
}

export function retrieveKnowledgeContext(
  db: SqliteDb,
  mountedDocIds: string[],
  questionText: string,
  options: RetrieveKnowledgeOptions = {}
): RetrievedKnowledgeContext {
  const uniqueDocIds = Array.from(new Set(mountedDocIds.filter(Boolean)))
  if (uniqueDocIds.length === 0) {
    return { directBlocks: [], retrievedBlocks: [], sourceBadges: [], mode: 'none' }
  }

  const placeholders = uniqueDocIds.map(() => '?').join(', ')
  const docs = db
    .prepare(
      `SELECT d.id AS doc_id, d.title AS doc_title,
              d.content, d.char_count, d.is_pinned, d.updated_at AS doc_version
       FROM knowledge_documents d
       WHERE d.id IN (${placeholders})
       ORDER BY d.is_pinned DESC, d.updated_at DESC`
    )
    .all(...uniqueDocIds) as unknown as MountedDocRow[]

  const nonEmptyDocs = docs.filter((doc) => doc.content.trim().length > 0)
  if (nonEmptyDocs.length === 0) {
    return { directBlocks: [], retrievedBlocks: [], sourceBadges: [], mode: 'none' }
  }

  // Only explicitly pinned documents (within PINNED_DIRECT_INJECTION_CHAR_CAP) are direct-injected
  // into system prompt; all non-pinned docs and oversized pinned docs use local FTS5/BM25 retrieval.
  const directBlocks: string[] = []
  const directDocIds = new Set<string>()
  const overflowPinnedDocIds = new Set<string>()
  const usedDocTitles = new Set<string>()
  let pinnedUsedChars = 0

  for (const doc of nonEmptyDocs) {
    if (doc.is_pinned !== 1) continue
    const trimmed = doc.content.trim()
    if (pinnedUsedChars + trimmed.length > PINNED_DIRECT_INJECTION_CHAR_CAP) {
      overflowPinnedDocIds.add(doc.doc_id)
      continue
    }
    directDocIds.add(doc.doc_id)
    usedDocTitles.add(doc.doc_title)
    pinnedUsedChars += trimmed.length
    directBlocks.push(`【知识库：${doc.doc_title}（置顶）】\n${trimmed}`)
  }

  const excludedDocIds = Array.from(
    new Set([
      ...directDocIds,
      ...(options.excludeDocIds ?? []).map((id) => id.trim()).filter(Boolean)
    ])
  )

  const hasSearchableDocs = nonEmptyDocs.some((doc) => !excludedDocIds.includes(doc.doc_id))
  if (!hasSearchableDocs) {
    return {
      directBlocks,
      retrievedBlocks: [],
      sourceBadges: Array.from(usedDocTitles).map((title) => `知识库：${title}`),
      mode: directBlocks.length > 0 ? 'direct' : 'none'
    }
  }

  const primaryTokens = extractQueryTokens(questionText, MAX_PRIMARY_QUERY_TOKENS)
  const useRecentContext = shouldUseRecentContext(questionText, primaryTokens)
  const activeContextTexts = useRecentContext ? (options.recentContextTexts ?? []) : []
  const contextTokens = useRecentContext
    ? extractContextSupplementaryTokens(activeContextTexts, new Set(primaryTokens))
    : []
  const ftsQuery = buildFtsMatchClause([...primaryTokens, ...contextTokens])
  if (!ftsQuery) {
    return {
      directBlocks,
      retrievedBlocks: [],
      sourceBadges: Array.from(usedDocTitles).map((title) => `知识库：${title}`),
      mode: directBlocks.length > 0 ? 'hybrid' : 'bm25'
    }
  }

  const excludeClause =
    excludedDocIds.length > 0
      ? `AND fts.doc_id NOT IN (${excludedDocIds.map(() => '?').join(', ')})`
      : ''

  const candidates = db
    .prepare(
      `SELECT c.doc_id, d.title AS doc_title, c.content, c.search_tags,
              bm25(knowledge_chunks_fts) AS bm25_score
       FROM knowledge_chunks_fts fts
       INNER JOIN knowledge_chunks c ON c.id = fts.chunk_id
       INNER JOIN knowledge_documents d ON d.id = c.doc_id
       WHERE fts.doc_id IN (${placeholders})
         ${excludeClause}
         AND knowledge_chunks_fts MATCH ?
       ORDER BY bm25(knowledge_chunks_fts) ASC
       LIMIT ?`
    )
    .all(
      ...uniqueDocIds,
      ...excludedDocIds,
      ftsQuery,
      BM25_CANDIDATE_LIMIT
    ) as unknown as Bm25HitRow[]

  if (candidates.length === 0) {
    return {
      directBlocks,
      retrievedBlocks: [],
      sourceBadges: Array.from(usedDocTitles).map((title) => `知识库：${title}`),
      mode: directBlocks.length > 0 ? 'hybrid' : 'bm25'
    }
  }

  const idfProfile = computeTokenIdfProfile({
    db,
    docVersions: new Map(docs.map(doc => [doc.doc_id, doc.doc_version])),
    excludedDocIds,
    tokens: [...primaryTokens, ...contextTokens]
  })

  const scored = candidates
    .map((hit) => {
      const candidateScore = scoreBm25Candidate({
        hit,
        primaryTokens,
        contextTokens,
        idfProfile
      })
      const total =
        candidateScore.total + (overflowPinnedDocIds.has(hit.doc_id) ? OVERFLOW_PINNED_BOOST : 0)
      return {
        hit,
        total,
        isHighConfidence: candidateScore.isHighConfidence
      }
    })
    .filter((entry) => entry.total >= BM25_MIN_RELEVANCE_SCORE)
    .sort((a, b) => b.total - a.total)

  const topScore = scored[0]?.total ?? 0
  const effectiveMinScore =
    topScore >= STRONG_TOP_SCORE_THRESHOLD
      ? Math.max(BM25_MIN_RELEVANCE_SCORE, topScore * TAIL_SCORE_DROP_RATIO)
      : BM25_MIN_RELEVANCE_SCORE
  const ranked = scored.filter((entry) => entry.total >= effectiveMinScore)

  const retrievedBlocks: string[] = []
  const seenSnippets = new Set<string>()
  let usedChars = 0

  for (const { hit, isHighConfidence } of ranked) {
    if (retrievedBlocks.length >= BM25_TOP_K) break
    const snippet = hit.content.trim()
    if (!snippet) continue
    const dedupKey = snippet.replace(/\s+/g, ' ')
    if (seenSnippets.has(dedupKey)) continue
    if (usedChars > 0 && usedChars + snippet.length > BM25_CHAR_BUDGET) {
      break
    }
    seenSnippets.add(dedupKey)
    usedChars += snippet.length
    usedDocTitles.add(hit.doc_title)
    const header = isHighConfidence
      ? `【高置信原题命中 · 知识库：${hit.doc_title}】`
      : `【知识库：${hit.doc_title}】`
    retrievedBlocks.push(`${header}\n${snippet}`)
  }

  return {
    directBlocks,
    retrievedBlocks,
    sourceBadges: Array.from(usedDocTitles).map((title) => `知识库：${title}`),
    mode: directBlocks.length > 0 ? 'hybrid' : 'bm25'
  }
}
