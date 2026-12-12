import { createRequire } from 'node:module'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import type { Speaker } from '@shared/domain'

export interface SqliteStatement {
  run(...params: unknown[]): unknown
  get(...params: unknown[]): Record<string, unknown> | undefined
  all(...params: unknown[]): Record<string, unknown>[]
}

export interface SqliteDb {
  exec(sql: string): void
  prepare(sql: string): SqliteStatement
  close(): void
}

const nodeRequire = createRequire(import.meta.url)

function openRawSqlite(dbPath: string): SqliteDb {
  if (dbPath !== ':memory:') {
    mkdirSync(dirname(dbPath), { recursive: true })
  }

  try {
    const BetterSqlite3 = nodeRequire('better-sqlite3') as new (path: string) => SqliteDb
    return new BetterSqlite3(dbPath)
  } catch {
    const { DatabaseSync } = nodeRequire('node:sqlite') as {
      DatabaseSync: new (path: string) => SqliteDb
    }
    return new DatabaseSync(dbPath)
  }
}

export function openDatabase(dbPath: string): SqliteDb {
  const db = openRawSqlite(dbPath)

  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS interview_sessions (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      position TEXT NOT NULL DEFAULT '',
      jd TEXT NOT NULL DEFAULT '',
      resume_id TEXT,
      mounted_kb_ids_json TEXT NOT NULL DEFAULT '[]',
      hotwords_json TEXT NOT NULL DEFAULT '[]',
      status TEXT NOT NULL DEFAULT 'active',
      capture_mode TEXT NOT NULL DEFAULT 'dual',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS transcript_segments (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      speaker TEXT NOT NULL,
      text TEXT NOT NULL,
      start_ms INTEGER NOT NULL DEFAULT 0,
      end_ms INTEGER NOT NULL DEFAULT 0,
      is_final INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      FOREIGN KEY (session_id) REFERENCES interview_sessions(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS qa_records (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      sequence_no INTEGER NOT NULL,
      question_text TEXT NOT NULL,
      trigger_type TEXT NOT NULL,
      image_path TEXT,
      brief_answer TEXT NOT NULL DEFAULT '',
      detailed_answer TEXT NOT NULL DEFAULT '',
      raw_answer TEXT NOT NULL DEFAULT '',
      source_badges_json TEXT NOT NULL DEFAULT '[]',
      quality_tier TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (session_id) REFERENCES interview_sessions(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS resumes (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      source_type TEXT NOT NULL DEFAULT 'manual',
      content TEXT NOT NULL DEFAULT '',
      hotwords_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS knowledge_bases (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      hotwords_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS knowledge_documents (
      id TEXT PRIMARY KEY,
      kb_id TEXT NOT NULL,
      title TEXT NOT NULL,
      source_type TEXT NOT NULL DEFAULT 'manual',
      content TEXT NOT NULL DEFAULT '',
      char_count INTEGER NOT NULL DEFAULT 0,
      is_pinned INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (kb_id) REFERENCES knowledge_bases(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS knowledge_chunks (
      id TEXT PRIMARY KEY,
      doc_id TEXT NOT NULL,
      kb_id TEXT NOT NULL,
      chunk_index INTEGER NOT NULL,
      content TEXT NOT NULL,
      FOREIGN KEY (doc_id) REFERENCES knowledge_documents(id) ON DELETE CASCADE,
      FOREIGN KEY (kb_id) REFERENCES knowledge_bases(id) ON DELETE CASCADE
    );

    CREATE VIRTUAL TABLE IF NOT EXISTS knowledge_chunks_fts USING fts5(
      chunk_id UNINDEXED,
      doc_id UNINDEXED,
      kb_id UNINDEXED,
      indexed_content,
      tokenize = 'unicode61'
    );

    CREATE TABLE IF NOT EXISTS voiceprint_profiles (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      embedding_blob BLOB NOT NULL,
      threshold REAL NOT NULL,
      updated_at TEXT NOT NULL
    );
  `)

  ensureColumn(db, 'qa_records', 'quality_tier', 'TEXT')
  ensureColumn(db, 'knowledge_documents', 'is_pinned', 'INTEGER NOT NULL DEFAULT 0')
  ensureColumn(db, 'resumes', 'hotwords_json', "TEXT NOT NULL DEFAULT '[]'")
  ensureColumn(db, 'knowledge_bases', 'hotwords_json', "TEXT NOT NULL DEFAULT '[]'")
  ensureColumn(db, 'interview_sessions', 'hotwords_json', "TEXT NOT NULL DEFAULT '[]'")
  ensureColumn(db, 'knowledge_chunks', 'search_tags', "TEXT NOT NULL DEFAULT ''")

  ensureColumn(db, 'transcript_segments', 'display_text', 'TEXT')
  ensureColumn(db, 'transcript_segments', 'display_speaker', 'TEXT')
  db.exec('CREATE INDEX IF NOT EXISTS qa_session_sequence ON qa_records(session_id, sequence_no)')
  db.exec('CREATE INDEX IF NOT EXISTS transcript_time ON transcript_segments(session_id, created_at)')
  db.exec('CREATE INDEX IF NOT EXISTS transcript_session ON transcript_segments(session_id)')
  return db
}

export function ensureColumn(
  db: SqliteDb,
  table: string,
  column: string,
  definition: string
): void {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name?: string }>
  if (!columns.some((col) => col.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`)
  }
}

export function updateTranscriptSegmentsSpeaker(
  db: SqliteDb,
  sessionId: string,
  segmentIds: string[],
  speaker: Speaker
): number {
  const ids = Array.from(new Set(segmentIds.map((id) => id.trim()).filter(Boolean)))
  if (ids.length === 0) return 0
  const placeholders = ids.map(() => '?').join(', ')
  const result = db
    .prepare(
      `UPDATE transcript_segments
       SET speaker = ?
       WHERE session_id = ? AND id IN (${placeholders})`
    )
    .run(speaker, sessionId, ...ids) as { changes?: number } | undefined
  return Number(result?.changes ?? 0)
}

export function updateTranscriptSegmentSpeaker(
  db: SqliteDb,
  sessionId: string,
  segmentId: string,
  speaker: Speaker
): number {
  const result = db
    .prepare(
      `UPDATE transcript_segments
       SET speaker = ?, display_speaker = NULL
       WHERE session_id = ? AND id = ?`
    )
    .run(speaker, sessionId, segmentId) as { changes?: number } | undefined
  return Number(result?.changes ?? 0)
}

export function updateTranscriptDisplay(
  db: SqliteDb,
  sessionId: string,
  segmentId: string,
  patch: { speaker?: Speaker; text?: string }
): number {
  const result = db
    .prepare(
      `UPDATE transcript_segments
       SET display_text = COALESCE(?, display_text), display_speaker = COALESCE(?, display_speaker)
       WHERE session_id = ? AND id = ?`
    )
    .run(patch.text ?? null, patch.speaker ?? null, sessionId, segmentId) as { changes?: number } | undefined
  return Number(result?.changes ?? 0)
}

export function deleteTranscriptSegmentById(
  db: SqliteDb,
  sessionId: string,
  segmentId: string
): number {
  const result = db
    .prepare('DELETE FROM transcript_segments WHERE session_id = ? AND id = ?')
    .run(sessionId, segmentId) as { changes?: number } | undefined
  return Number(result?.changes ?? 0)
}
