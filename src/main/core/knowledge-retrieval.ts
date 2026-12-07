import {
  KNOWLEDGE_DIRECT_INJECTION_CHAR_LIMIT,
  KNOWLEDGE_PINNED_HARD_CAP
} from '@shared/domain'
import type { SqliteDb } from './db'

export const DIRECT_INJECTION_CHAR_LIMIT = KNOWLEDGE_DIRECT_INJECTION_CHAR_LIMIT
const PINNED_DIRECT_INJECTION_CHAR_CAP = KNOWLEDGE_PINNED_HARD_CAP
const TARGET_CHUNK_CHARS = 520
const MAX_CHUNK_CHARS = 700
const CHUNK_OVERLAP_CHARS = 80
const BM25_TOP_K = 5
const BM25_CANDIDATE_LIMIT = 24
const BM25_CHAR_BUDGET = 3200
const BM25_MIN_RELEVANCE_SCORE = 1.5
const OVERFLOW_PINNED_BOOST = 2.0
const MAX_PRIMARY_QUERY_TOKENS = 24
const MAX_CONTEXT_QUERY_TOKENS = 16

const CJK_STOP_BIGRAMS = new Set([
  '请问',
  '怎么',
  '如何',
  '什么',
  '为什',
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

    // Split camelCase / PascalCase and separator-joined identifiers so partial queries match
    const splitParts = cleaned
      .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
      .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
      .split(/[-_./\s]+/)
      .map((part) => part.toLowerCase())
      .filter((part) => part.length >= 2 && part !== lower)
    tokens.push(...splitParts)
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
  return buildFtsMatchClause(extractQueryTokens(questionText, MAX_PRIMARY_QUERY_TOKENS))
}

function splitLongText(text: string, headingPrefix: string): string[] {
  const chunks: string[] = []
  const step = Math.max(120, TARGET_CHUNK_CHARS - CHUNK_OVERLAP_CHARS)
  let start = 0
  while (start < text.length) {
    const slice = text.slice(start, start + TARGET_CHUNK_CHARS).trim()
    if (slice) {
      chunks.push(headingPrefix ? `${headingPrefix}\n${slice}` : slice)
    }
    if (start + TARGET_CHUNK_CHARS >= text.length) break
    start += step
  }
  return chunks
}

function extractHeadingLine(block: string): string | null {
  if (!block.startsWith('#')) return null
  const firstLineEnd = block.indexOf('\n')
  const firstLine = firstLineEnd === -1 ? block : block.slice(0, firstLineEnd).trim()
  return /^#{1,6}\s+.+$/.test(firstLine) ? firstLine : null
}

function appendHeadingBlock(
  block: string,
  heading: string,
  chunks: string[]
): string {
  if (block.length <= MAX_CHUNK_CHARS) {
    return block
  }
  const firstLineEnd = block.indexOf('\n')
  const body = firstLineEnd === -1 ? '' : block.slice(firstLineEnd + 1).trim()
  chunks.push(...splitLongText(body || block, heading))
  return ''
}

export function splitDocumentIntoChunks(content: string): string[] {
  const normalized = content.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim()
  if (!normalized) return []

  const blocks = normalized
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean)

  const chunks: string[] = []
  let activeHeading = ''
  let buffer = ''

  const flushBuffer = (): void => {
    const trimmed = buffer.trim()
    if (trimmed) {
      chunks.push(trimmed)
    }
    buffer = ''
  }

  for (const block of blocks) {
    const heading = extractHeadingLine(block)
    if (heading) {
      activeHeading = heading
      flushBuffer()
      buffer = appendHeadingBlock(block, heading, chunks)
      continue
    }

    if (block.length > MAX_CHUNK_CHARS) {
      flushBuffer()
      chunks.push(...splitLongText(block, activeHeading))
      continue
    }

    const candidate = buffer
      ? `${buffer}\n\n${block}`
      : activeHeading
        ? `${activeHeading}\n${block}`
        : block
    if (candidate.length <= TARGET_CHUNK_CHARS) {
      buffer = candidate
      continue
    }

    const prevTail =
      buffer.length > CHUNK_OVERLAP_CHARS ? buffer.slice(-CHUNK_OVERLAP_CHARS).trim() : ''
    flushBuffer()
    const prefix = activeHeading && !prevTail.startsWith(activeHeading) ? `${activeHeading}\n` : ''
    buffer = prevTail ? `${prefix}${prevTail}\n${block}` : `${prefix}${block}`
  }

  flushBuffer()
  return chunks
}

export function deleteDocumentChunks(db: SqliteDb, docId: string): void {
  db.prepare('DELETE FROM knowledge_chunks_fts WHERE doc_id = ?').run(docId)
  db.prepare('DELETE FROM knowledge_chunks WHERE doc_id = ?').run(docId)
}

export function deleteKnowledgeBaseChunks(db: SqliteDb, kbId: string): void {
  db.prepare('DELETE FROM knowledge_chunks_fts WHERE kb_id = ?').run(kbId)
  db.prepare('DELETE FROM knowledge_chunks WHERE kb_id = ?').run(kbId)
}

export function replaceDocumentChunks(params: {
  db: SqliteDb
  generateId: () => string
  docId: string
  kbId: string
  docTitle: string
  content: string
}): void {
  const { db, generateId, docId, kbId, docTitle, content } = params
  deleteDocumentChunks(db, docId)

  const chunks = splitDocumentIntoChunks(content)
  if (chunks.length === 0) return

  const insertChunk = db.prepare(
    `INSERT INTO knowledge_chunks (id, doc_id, kb_id, chunk_index, content)
     VALUES (?, ?, ?, ?, ?)`
  )
  const insertFts = db.prepare(
    `INSERT INTO knowledge_chunks_fts (chunk_id, doc_id, kb_id, indexed_content)
     VALUES (?, ?, ?, ?)`
  )

  chunks.forEach((chunkContent, chunkIndex) => {
    const chunkId = generateId()
    insertChunk.run(chunkId, docId, kbId, chunkIndex, chunkContent)
    insertFts.run(chunkId, docId, kbId, tokenizeForFts(`${docTitle}\n${chunkContent}`))
  })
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
  doc_id: string
  kb_id: string
  kb_name: string
  doc_title: string
  content: string
  char_count: number
  is_pinned: number
}

interface Bm25HitRow {
  doc_id: string
  kb_id: string
  kb_name: string
  doc_title: string
  content: string
  bm25_score: number
}

function extractMarkdownHeadings(content: string): string[] {
  const headings: string[] = []
  const regex = /^#{1,3}\s+(.+)$/gm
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
}): number {
  const { hit, primaryTokens, contextTokens } = params
  const headings = extractMarkdownHeadings(hit.content)
  const titleHeadingTokens = new Set(
    tokenizeForFts(`${hit.doc_title}\n${headings.join('\n')}`)
      .split(/\s+/)
      .filter(Boolean)
  )
  const bodyTokens = new Set(tokenizeForFts(hit.content).split(/\s+/).filter(Boolean))

  let score = Math.max(0, -Number(hit.bm25_score || 0)) * 0.5
  let matchedPrimary = false
  let matchedContext = false

  for (const token of primaryTokens) {
    const asciiBonus = isAsciiToken(token) ? 0.5 : 0
    if (bodyTokens.has(token)) {
      score += 1.5 + asciiBonus
      matchedPrimary = true
    }
    if (titleHeadingTokens.has(token)) {
      score += 2.5
      matchedPrimary = true
    }
  }

  for (const token of contextTokens) {
    const asciiBonus = isAsciiToken(token) ? 0.4 : 0
    if (bodyTokens.has(token)) {
      score += 0.6 + asciiBonus
      matchedContext = true
    }
    if (titleHeadingTokens.has(token)) {
      score += 1.2
      matchedContext = true
    }
  }

  if (matchedPrimary && matchedContext) {
    score += 1.5
  }

  return score
}

export function retrieveKnowledgeContext(
  db: SqliteDb,
  mountedKbIds: string[],
  questionText: string,
  options: RetrieveKnowledgeOptions = {}
): RetrievedKnowledgeContext {
  const uniqueKbIds = Array.from(new Set(mountedKbIds.filter(Boolean)))
  if (uniqueKbIds.length === 0) {
    return { directBlocks: [], retrievedBlocks: [], sourceBadges: [], mode: 'none' }
  }

  const placeholders = uniqueKbIds.map(() => '?').join(', ')
  const docs = db
    .prepare(
      `SELECT d.id AS doc_id, d.kb_id, kb.name AS kb_name, d.title AS doc_title,
              d.content, d.char_count, d.is_pinned
       FROM knowledge_documents d
       INNER JOIN knowledge_bases kb ON kb.id = d.kb_id
       WHERE d.kb_id IN (${placeholders})
       ORDER BY d.is_pinned DESC, kb.updated_at DESC, d.updated_at DESC`
    )
    .all(...uniqueKbIds) as unknown as MountedDocRow[]

  const nonEmptyDocs = docs.filter((doc) => doc.content.trim().length > 0)
  if (nonEmptyDocs.length === 0) {
    return { directBlocks: [], retrievedBlocks: [], sourceBadges: [], mode: 'none' }
  }

  // Only explicitly pinned documents (within PINNED_DIRECT_INJECTION_CHAR_CAP) are direct-injected
  // into system prompt; all non-pinned docs and oversized pinned docs use local FTS5/BM25 retrieval.
  const directBlocks: string[] = []
  const directDocIds = new Set<string>()
  const overflowPinnedDocIds = new Set<string>()
  const usedKbNames = new Set<string>()
  let pinnedUsedChars = 0

  for (const doc of nonEmptyDocs) {
    if (doc.is_pinned !== 1) continue
    const trimmed = doc.content.trim()
    if (pinnedUsedChars + trimmed.length > PINNED_DIRECT_INJECTION_CHAR_CAP) {
      overflowPinnedDocIds.add(doc.doc_id)
      continue
    }
    directDocIds.add(doc.doc_id)
    usedKbNames.add(doc.kb_name)
    pinnedUsedChars += trimmed.length
    directBlocks.push(`【知识库：${doc.kb_name} / ${doc.doc_title}（置顶）】\n${trimmed}`)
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
      sourceBadges: Array.from(usedKbNames).map((name) => `知识库：${name}`),
      mode: directBlocks.length > 0 ? 'direct' : 'none'
    }
  }

  const primaryTokens = extractQueryTokens(questionText, MAX_PRIMARY_QUERY_TOKENS)
  const contextTokens = extractContextSupplementaryTokens(
    options.recentContextTexts ?? [],
    new Set(primaryTokens)
  )
  const ftsQuery = buildFtsMatchClause([...primaryTokens, ...contextTokens])
  if (!ftsQuery) {
    return {
      directBlocks,
      retrievedBlocks: [],
      sourceBadges: Array.from(usedKbNames).map((name) => `知识库：${name}`),
      mode: directBlocks.length > 0 ? 'hybrid' : 'bm25'
    }
  }

  const excludeClause =
    excludedDocIds.length > 0
      ? `AND fts.doc_id NOT IN (${excludedDocIds.map(() => '?').join(', ')})`
      : ''

  const candidates = db
    .prepare(
      `SELECT c.doc_id, c.kb_id, kb.name AS kb_name, d.title AS doc_title, c.content,
              bm25(knowledge_chunks_fts) AS bm25_score
       FROM knowledge_chunks_fts fts
       INNER JOIN knowledge_chunks c ON c.id = fts.chunk_id
       INNER JOIN knowledge_documents d ON d.id = c.doc_id
       INNER JOIN knowledge_bases kb ON kb.id = c.kb_id
       WHERE fts.kb_id IN (${placeholders})
         ${excludeClause}
         AND knowledge_chunks_fts MATCH ?
       ORDER BY bm25(knowledge_chunks_fts) ASC
       LIMIT ?`
    )
    .all(
      ...uniqueKbIds,
      ...excludedDocIds,
      ftsQuery,
      BM25_CANDIDATE_LIMIT
    ) as unknown as Bm25HitRow[]

  if (candidates.length === 0) {
    return {
      directBlocks,
      retrievedBlocks: [],
      sourceBadges: Array.from(usedKbNames).map((name) => `知识库：${name}`),
      mode: directBlocks.length > 0 ? 'hybrid' : 'bm25'
    }
  }

  const ranked = candidates
    .map((hit) => ({
      hit,
      score:
        scoreBm25Candidate({ hit, primaryTokens, contextTokens }) +
        (overflowPinnedDocIds.has(hit.doc_id) ? OVERFLOW_PINNED_BOOST : 0)
    }))
    .filter((entry) => entry.score >= BM25_MIN_RELEVANCE_SCORE)
    .sort((a, b) => b.score - a.score)

  const retrievedBlocks: string[] = []
  const seenSnippets = new Set<string>()
  let usedChars = 0

  for (const { hit } of ranked) {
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
    usedKbNames.add(hit.kb_name)
    retrievedBlocks.push(`【知识库：${hit.kb_name} / ${hit.doc_title}】\n${snippet}`)
  }

  return {
    directBlocks,
    retrievedBlocks,
    sourceBadges: Array.from(usedKbNames).map((name) => `知识库：${name}`),
    mode: directBlocks.length > 0 ? 'hybrid' : 'bm25'
  }
}
