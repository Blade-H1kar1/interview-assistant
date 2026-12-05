import { KNOWLEDGE_DIRECT_INJECTION_CHAR_LIMIT } from '@shared/domain'
import type { SqliteDb } from './db'

export const DIRECT_INJECTION_CHAR_LIMIT = KNOWLEDGE_DIRECT_INJECTION_CHAR_LIMIT
const TARGET_CHUNK_CHARS = 520
const MAX_CHUNK_CHARS = 700
const CHUNK_OVERLAP_CHARS = 80
const BM25_TOP_K = 5
const BM25_CHAR_BUDGET = 3200
const MAX_QUERY_TOKENS = 24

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
  '说说',
  '聊聊',
  '谈谈'
])

function extractAsciiTokens(normalized: string): string[] {
  const matches = normalized.match(/[a-z0-9_+#.-]+/g)
  if (!matches) return []
  return matches
    .map((token) => token.replace(/^[.-]+|[.-]+$/g, ''))
    .filter((token) => token.length >= 2)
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
  return [...extractAsciiTokens(normalized), ...extractCjkBigrams(normalized)].join(' ')
}

export function buildFtsQuery(questionText: string): string | null {
  const rawTokens = tokenizeForFts(questionText)
    .split(/\s+/)
    .filter((token) => token.length > 0 && !CJK_STOP_BIGRAMS.has(token))

  const unique = Array.from(new Set(rawTokens)).slice(0, MAX_QUERY_TOKENS)
  if (unique.length === 0) return null

  return unique.map((token) => `"${token.replace(/"/g, '""')}"`).join(' OR ')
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

export interface RetrievedKnowledgeContext {
  contextBlocks: string[]
  sourceBadges: string[]
  mode: 'none' | 'direct' | 'bm25'
}

interface MountedDocRow {
  kb_id: string
  kb_name: string
  doc_title: string
  content: string
  char_count: number
}

interface Bm25HitRow {
  kb_id: string
  kb_name: string
  doc_title: string
  content: string
}

export function retrieveKnowledgeContext(
  db: SqliteDb,
  mountedKbIds: string[],
  questionText: string
): RetrievedKnowledgeContext {
  const uniqueKbIds = Array.from(new Set(mountedKbIds.filter(Boolean)))
  if (uniqueKbIds.length === 0) {
    return { contextBlocks: [], sourceBadges: [], mode: 'none' }
  }

  const placeholders = uniqueKbIds.map(() => '?').join(', ')
  const docs = db
    .prepare(
      `SELECT d.kb_id, kb.name AS kb_name, d.title AS doc_title, d.content, d.char_count
       FROM knowledge_documents d
       INNER JOIN knowledge_bases kb ON kb.id = d.kb_id
       WHERE d.kb_id IN (${placeholders})
       ORDER BY kb.updated_at DESC, d.updated_at DESC`
    )
    .all(...uniqueKbIds) as unknown as MountedDocRow[]

  const nonEmptyDocs = docs.filter((doc) => doc.content.trim().length > 0)
  if (nonEmptyDocs.length === 0) {
    return { contextBlocks: [], sourceBadges: [], mode: 'none' }
  }

  const totalCharCount = nonEmptyDocs.reduce((sum, doc) => sum + doc.char_count, 0)
  if (totalCharCount <= DIRECT_INJECTION_CHAR_LIMIT) {
    const kbNames = new Set<string>()
    const contextBlocks = nonEmptyDocs.map((doc) => {
      kbNames.add(doc.kb_name)
      return `【知识库：${doc.kb_name} / ${doc.doc_title}】\n${doc.content.trim()}`
    })
    return {
      contextBlocks,
      sourceBadges: Array.from(kbNames).map((name) => `知识库：${name}`),
      mode: 'direct'
    }
  }

  const ftsQuery = buildFtsQuery(questionText)
  if (!ftsQuery) {
    return { contextBlocks: [], sourceBadges: [], mode: 'bm25' }
  }

  const hits = db
    .prepare(
      `SELECT c.kb_id, kb.name AS kb_name, d.title AS doc_title, c.content
       FROM knowledge_chunks_fts fts
       INNER JOIN knowledge_chunks c ON c.id = fts.chunk_id
       INNER JOIN knowledge_documents d ON d.id = c.doc_id
       INNER JOIN knowledge_bases kb ON kb.id = c.kb_id
       WHERE fts.kb_id IN (${placeholders})
         AND knowledge_chunks_fts MATCH ?
       ORDER BY bm25(knowledge_chunks_fts) ASC
       LIMIT ?`
    )
    .all(...uniqueKbIds, ftsQuery, BM25_TOP_K) as unknown as Bm25HitRow[]

  if (hits.length === 0) {
    return { contextBlocks: [], sourceBadges: [], mode: 'bm25' }
  }

  const contextBlocks: string[] = []
  const hitKbNames = new Set<string>()
  let usedChars = 0

  for (const hit of hits) {
    const snippet = hit.content.trim()
    if (!snippet) continue
    if (usedChars > 0 && usedChars + snippet.length > BM25_CHAR_BUDGET) {
      break
    }
    usedChars += snippet.length
    hitKbNames.add(hit.kb_name)
    contextBlocks.push(`【知识库：${hit.kb_name} / ${hit.doc_title}】\n${snippet}`)
  }

  return {
    contextBlocks,
    sourceBadges: Array.from(hitKbNames).map((name) => `知识库：${name}`),
    mode: 'bm25'
  }
}
