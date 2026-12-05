import { randomUUID } from 'node:crypto'
import {
  AppSettingsSchema,
  CreateInterviewSessionInputSchema,
  DEFAULT_APP_SETTINGS,
  UpdateAppSettingsInputSchema,
  UpdateInterviewSessionInputSchema,
  type AppSettings,
  type CaptureMode,
  type CreateInterviewSessionInput,
  type InterviewSession,
  type InterviewSessionDetail,
  type InterviewSessionStatus,
  type QaRecord,
  type QaTriggerType,
  type Speaker,
  type TranscriptSegment,
  type UpdateAppSettingsInput,
  type UpdateInterviewSessionInput
} from '@shared/domain'
import { openDatabase, type SqliteDb } from './db'
import type { Clock, ExternalPorts } from './ports'

export interface CreateApplicationCoreOptions {
  dbPath: string
  ports: ExternalPorts
}

export interface ApplicationCore {
  getSettings(): AppSettings
  updateSettings(patch: UpdateAppSettingsInput): AppSettings
  listSessions(): InterviewSession[]
  getSessionDetail(id: string): InterviewSessionDetail | null
  createSession(input?: CreateInterviewSessionInput): InterviewSession
  updateSession(id: string, input: UpdateInterviewSessionInput): InterviewSession
  endSession(id: string): InterviewSession
  resumeSession(id: string): InterviewSession
  deleteSession(id: string): void
  close(): void
}

const APP_SETTINGS_KEY = 'app'
const DEFAULT_SESSION_TITLE = '未命名面试会话'

const SYSTEM_CLOCK: Clock = {
  now: () => new Date()
}

interface SessionRow {
  id: string
  title: string
  company: string
  position: string
  jd: string
  tech_stack: string
  resume_id: string | null
  mounted_kb_ids_json: string
  status: InterviewSessionStatus
  capture_mode: CaptureMode
  created_at: string
  updated_at: string
}

interface TranscriptRow {
  id: string
  session_id: string
  speaker: Speaker
  text: string
  start_ms: number
  end_ms: number
  is_final: number
  created_at: string
}

interface QaRecordRow {
  id: string
  session_id: string
  sequence_no: number
  question_text: string
  trigger_type: QaTriggerType
  image_path: string | null
  brief_answer: string
  detailed_answer: string
  raw_answer: string
  source_badges_json: string
  created_at: string
}

function parseJsonStringArray(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : []
  } catch {
    return []
  }
}

function deriveSessionTitle(title: string, company: string, position: string): string {
  const trimmedTitle = title.trim()
  if (trimmedTitle) return trimmedTitle

  const parts = [company.trim(), position.trim()].filter(Boolean)
  if (parts.length > 0) return parts.join(' · ')

  return DEFAULT_SESSION_TITLE
}

function mapSessionRow(row: SessionRow): InterviewSession {
  return {
    id: row.id,
    title: row.title,
    company: row.company,
    position: row.position,
    jd: row.jd,
    techStack: row.tech_stack,
    resumeId: row.resume_id,
    mountedKbIds: parseJsonStringArray(row.mounted_kb_ids_json),
    status: row.status,
    captureMode: row.capture_mode,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
}

function mapTranscriptRow(row: TranscriptRow): TranscriptSegment {
  return {
    id: row.id,
    sessionId: row.session_id,
    speaker: row.speaker,
    text: row.text,
    startMs: row.start_ms,
    endMs: row.end_ms,
    isFinal: row.is_final === 1,
    createdAt: row.created_at
  }
}

function mapQaRecordRow(row: QaRecordRow): QaRecord {
  return {
    id: row.id,
    sessionId: row.session_id,
    sequenceNo: row.sequence_no,
    questionText: row.question_text,
    triggerType: row.trigger_type,
    imagePath: row.image_path,
    briefAnswer: row.brief_answer,
    detailedAnswer: row.detailed_answer,
    rawAnswer: row.raw_answer,
    sourceBadges: parseJsonStringArray(row.source_badges_json),
    createdAt: row.created_at
  }
}

export function createApplicationCore(options: CreateApplicationCoreOptions): ApplicationCore {
  const db: SqliteDb = openDatabase(options.dbPath)
  const { desktopHost } = options.ports
  const clock = options.ports.clock ?? SYSTEM_CLOCK
  const generateId = options.ports.idGenerator ?? randomUUID

  function readSettings(): AppSettings {
    const row = db
      .prepare('SELECT value_json FROM app_settings WHERE key = ?')
      .get(APP_SETTINGS_KEY) as { value_json?: string } | undefined

    if (!row?.value_json) {
      return { ...DEFAULT_APP_SETTINGS }
    }

    try {
      const parsed = JSON.parse(row.value_json)
      const result = AppSettingsSchema.safeParse({ ...DEFAULT_APP_SETTINGS, ...parsed })
      return result.success ? result.data : { ...DEFAULT_APP_SETTINGS }
    } catch {
      return { ...DEFAULT_APP_SETTINGS }
    }
  }

  function writeSettings(settings: AppSettings): void {
    db.prepare(
      `INSERT INTO app_settings (key, value_json)
       VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json`
    ).run(APP_SETTINGS_KEY, JSON.stringify(settings))
  }

  function syncDesktopHost(settings: AppSettings): void {
    desktopHost.setContentProtection(settings.contentProtectionEnabled)
    desktopHost.setAlwaysOnTop(settings.alwaysOnTop)
  }

  function findSessionById(id: string): InterviewSession | null {
    const row = db
      .prepare('SELECT * FROM interview_sessions WHERE id = ?')
      .get(id) as SessionRow | undefined
    return row ? mapSessionRow(row) : null
  }

  function requireSessionById(id: string): InterviewSession {
    const session = findSessionById(id)
    if (!session) {
      throw new Error(`Interview session not found: ${id}`)
    }
    return session
  }

  function setSessionStatus(id: string, status: InterviewSessionStatus): InterviewSession {
    requireSessionById(id)
    const nowIso = clock.now().toISOString()
    db.prepare('UPDATE interview_sessions SET status = ?, updated_at = ? WHERE id = ?').run(
      status,
      nowIso,
      id
    )
    return requireSessionById(id)
  }

  const initialSettings = readSettings()
  syncDesktopHost(initialSettings)

  return {
    getSettings(): AppSettings {
      return readSettings()
    },

    updateSettings(patch: UpdateAppSettingsInput): AppSettings {
      const validatedPatch = UpdateAppSettingsInputSchema.parse(patch)
      const nextSettings: AppSettings = {
        ...readSettings(),
        ...validatedPatch
      }
      writeSettings(nextSettings)
      syncDesktopHost(nextSettings)
      return nextSettings
    },

    listSessions(): InterviewSession[] {
      const rows = db
        .prepare('SELECT * FROM interview_sessions ORDER BY updated_at DESC, created_at DESC')
        .all() as unknown as SessionRow[]
      return rows.map(mapSessionRow)
    },

    getSessionDetail(id: string): InterviewSessionDetail | null {
      const session = findSessionById(id)
      if (!session) return null

      const transcriptRows = db
        .prepare('SELECT * FROM transcript_segments WHERE session_id = ? ORDER BY start_ms ASC, created_at ASC')
        .all(id) as unknown as TranscriptRow[]

      const qaRows = db
        .prepare('SELECT * FROM qa_records WHERE session_id = ? ORDER BY sequence_no ASC, created_at ASC')
        .all(id) as unknown as QaRecordRow[]

      return {
        session,
        transcriptSegments: transcriptRows.map(mapTranscriptRow),
        qaRecords: qaRows.map(mapQaRecordRow)
      }
    },

    createSession(input?: CreateInterviewSessionInput): InterviewSession {
      const parsed = CreateInterviewSessionInputSchema.parse(input) ?? {}
      const nowIso = clock.now().toISOString()
      const id = generateId()
      const company = (parsed.company ?? '').trim()
      const position = (parsed.position ?? '').trim()
      const title = deriveSessionTitle(parsed.title ?? '', company, position)
      const jd = (parsed.jd ?? '').trim()
      const techStack = (parsed.techStack ?? '').trim()
      const captureMode: CaptureMode = parsed.captureMode ?? 'dual'

      db.prepare(
        `INSERT INTO interview_sessions (
           id, title, company, position, jd, tech_stack,
           resume_id, mounted_kb_ids_json, status, capture_mode,
           created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, NULL, '[]', 'active', ?, ?, ?)`
      ).run(id, title, company, position, jd, techStack, captureMode, nowIso, nowIso)

      return requireSessionById(id)
    },

    updateSession(id: string, input: UpdateInterviewSessionInput): InterviewSession {
      const existing = requireSessionById(id)
      const parsed = UpdateInterviewSessionInputSchema.parse(input)
      const nowIso = clock.now().toISOString()

      const company = parsed.company !== undefined ? parsed.company.trim() : existing.company
      const position = parsed.position !== undefined ? parsed.position.trim() : existing.position
      const title =
        parsed.title !== undefined
          ? deriveSessionTitle(parsed.title, company, position)
          : existing.title
      const jd = parsed.jd !== undefined ? parsed.jd.trim() : existing.jd
      const techStack = parsed.techStack !== undefined ? parsed.techStack.trim() : existing.techStack
      const captureMode = parsed.captureMode ?? existing.captureMode

      db.prepare(
        `UPDATE interview_sessions
         SET title = ?, company = ?, position = ?, jd = ?, tech_stack = ?,
             capture_mode = ?, updated_at = ?
         WHERE id = ?`
      ).run(title, company, position, jd, techStack, captureMode, nowIso, id)

      return requireSessionById(id)
    },

    endSession(id: string): InterviewSession {
      return setSessionStatus(id, 'ended')
    },

    resumeSession(id: string): InterviewSession {
      return setSessionStatus(id, 'active')
    },

    deleteSession(id: string): void {
      requireSessionById(id)
      db.prepare('DELETE FROM interview_sessions WHERE id = ?').run(id)
    },

    close(): void {
      db.close()
    }
  }
}
