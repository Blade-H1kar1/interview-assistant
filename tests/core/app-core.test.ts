import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createApplicationCore } from '../../src/main/core/app-core'
import { openDatabase, updateTranscriptSegmentsSpeaker } from '../../src/main/core/db'
import { FakeAsrProvider } from '../fakes/fake-asr-provider'
import { FakeClock, FakeDesktopHost } from '../fakes/fake-desktop-host'
import { FakeLlmClient } from '../fakes/fake-llm-client'

const tempDirs: string[] = []

function createTempDbPath(prefix = 'interview-assist-test-'): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return join(dir, 'interview-assist.db')
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('ApplicationCore — Settings & Theme Persistence', () => {
  it('initializes with light theme, content protection enabled, and persists theme toggle across restarts', () => {
    const dbPath = createTempDbPath()
    const desktopHost = new FakeDesktopHost()
    const clock = new FakeClock('2026-12-05T10:00:00.000Z')

    const core = createApplicationCore({
      dbPath,
      ports: { desktopHost, clock }
    })

    expect(core.getSettings()).toMatchObject({
      theme: 'light',
      contentProtectionEnabled: true,
      alwaysOnTop: false
    })
    expect(desktopHost.contentProtectionEnabled).toBe(true)
    expect(desktopHost.alwaysOnTop).toBe(false)

    const updated = core.updateSettings({
      theme: 'dark',
      contentProtectionEnabled: false,
      alwaysOnTop: true
    })

    expect(updated).toMatchObject({
      theme: 'dark',
      contentProtectionEnabled: false,
      alwaysOnTop: true
    })
    expect(desktopHost.contentProtectionEnabled).toBe(false)
    expect(desktopHost.alwaysOnTop).toBe(true)

    core.close()

    // Simulate client restart with same SQLite file
    const restartedHost = new FakeDesktopHost()
    const restartedCore = createApplicationCore({
      dbPath,
      ports: { desktopHost: restartedHost, clock }
    })

    expect(restartedCore.getSettings()).toMatchObject({
      theme: 'dark',
      contentProtectionEnabled: false,
      alwaysOnTop: true
    })
    expect(restartedHost.contentProtectionEnabled).toBe(false)
    expect(restartedHost.alwaysOnTop).toBe(true)

    restartedCore.close()
  })
})

describe('ApplicationCore — Interview Session Lifecycle', () => {
  it('creates a zero-config interview session with sensible defaults and persists across restart', () => {
    const dbPath = createTempDbPath('interview-assist-session-')
    const desktopHost = new FakeDesktopHost()
    const clock = new FakeClock('2026-12-05T10:00:00.000Z')

    const core = createApplicationCore({ dbPath, ports: { desktopHost, clock } })
    const created = core.createSession()

    const expectedDate = new Date('2026-12-05T10:00:00.000Z')
    const expectedTitle = `面试 ${expectedDate.getFullYear()}-${String(expectedDate.getMonth() + 1).padStart(2, '0')}-${String(expectedDate.getDate()).padStart(2, '0')} ${String(expectedDate.getHours()).padStart(2, '0')}:${String(expectedDate.getMinutes()).padStart(2, '0')}`
    expect(created.id).toBeTruthy()
    expect(created.title).toBe(expectedTitle)
    expect(created.position).toBe('')
    expect(created.jd).toBe('')
    expect(created.resumeId).toBeNull()
    expect(created.mountedKbIds).toEqual([])
    expect(created.status).toBe('active')
    expect(created.captureMode).toBe('dual')
    expect(created.createdAt).toBe('2026-12-05T10:00:00.000Z')
    expect(created.updatedAt).toBe('2026-12-05T10:00:00.000Z')

    core.close()

    const restarted = createApplicationCore({ dbPath, ports: { desktopHost, clock } })
    const sessions = restarted.listSessions()
    expect(sessions).toHaveLength(1)
    expect(sessions[0]).toEqual(created)

    const detail = restarted.getSessionDetail(created.id)
    expect(detail).toEqual({
      session: created,
      transcriptSegments: [],
      qaRecords: []
    })

    restarted.close()
  })

  it('creates and updates an interview session with optional job context and orders sessions by updatedAt desc', () => {
    const dbPath = createTempDbPath()
    const desktopHost = new FakeDesktopHost()
    const clock = new FakeClock('2026-12-05T10:00:00.000Z')

    const core = createApplicationCore({ dbPath, ports: { desktopHost, clock } })
    const first = core.createSession({
      position: '前端工程师'
    })
    expect(first.title).toBe('前端工程师')

    clock.advanceMs(60_000)
    const second = core.createSession({
      title: '后端架构一面',
      position: '高级后端',
      jd: '负责高并发分布式系统研发',
      captureMode: 'mic'
    })
    expect(second.title).toBe('后端架构一面')
    expect(second.captureMode).toBe('mic')

    expect(core.listSessions().map((s) => s.id)).toEqual([second.id, first.id])

    clock.advanceMs(60_000)
    const updatedFirst = core.updateSession(first.id, {
      title: 'Acme 前端终面',
      jd: 'Electron + React 桌面客户端架构设计',
      captureMode: 'mic'
    })

    expect(updatedFirst.title).toBe('Acme 前端终面')
    expect(updatedFirst.position).toBe('前端工程师')
    expect(updatedFirst.jd).toBe('Electron + React 桌面客户端架构设计')
    expect(updatedFirst.captureMode).toBe('mic')
    expect(updatedFirst.updatedAt).toBe('2026-12-05T10:02:00.000Z')

    expect(core.listSessions().map((s) => s.id)).toEqual([first.id, second.id])

    core.close()
  })

  it('transitions an interview session between active and ended (review) states and persists deletion', () => {
    const dbPath = createTempDbPath()
    const desktopHost = new FakeDesktopHost()
    const clock = new FakeClock('2026-12-05T10:00:00.000Z')

    const core = createApplicationCore({ dbPath, ports: { desktopHost, clock } })
    const session = core.createSession({ title: '系统设计复盘测试' })
    expect(session.status).toBe('active')

    clock.advanceMs(30_000)
    const ended = core.endSession(session.id)
    expect(ended.status).toBe('ended')
    expect(ended.updatedAt).toBe('2026-12-05T10:00:30.000Z')

    clock.advanceMs(30_000)
    const resumed = core.resumeSession(session.id)
    expect(resumed.status).toBe('active')
    expect(resumed.updatedAt).toBe('2026-12-05T10:01:00.000Z')

    core.deleteSession(session.id)
    expect(core.listSessions()).toEqual([])
    expect(core.getSessionDetail(session.id)).toBeNull()

    core.close()

    const restarted = createApplicationCore({ dbPath, ports: { desktopHost, clock } })
    expect(restarted.listSessions()).toEqual([])
    restarted.close()
  })

  it('rejects mutations on unknown session ids and returns null when reading unknown session detail', () => {
    const dbPath = createTempDbPath()
    const desktopHost = new FakeDesktopHost()
    const clock = new FakeClock('2026-12-05T10:00:00.000Z')

    const core = createApplicationCore({ dbPath, ports: { desktopHost, clock } })

    expect(core.getSessionDetail('missing-id')).toBeNull()
    expect(() => core.updateSession('missing-id', { title: '新标题' })).toThrow(/not found/i)
    expect(() => core.endSession('missing-id')).toThrow(/not found/i)
    expect(() => core.resumeSession('missing-id')).toThrow(/not found/i)
    expect(() => core.deleteSession('missing-id')).toThrow(/not found/i)

    core.close()
  })

  it('ignores legacy toggleStealth shortcut key when loading persisted settings', () => {
    const dbPath = createTempDbPath()
    const db = openDatabase(dbPath)
    db.prepare('INSERT INTO app_settings (key, value_json) VALUES (?, ?)').run(
      'app',
      JSON.stringify({
        theme: 'dark',
        shortcuts: {
          quickAnswer: 'Alt+Q',
          toggleFloating: 'Alt+F',
          toggleStealth: 'Alt+H',
          screenshotQa: 'Alt+S'
        }
      })
    )
    db.close()

    const core = createApplicationCore({
      dbPath,
      ports: { desktopHost: new FakeDesktopHost(), clock: new FakeClock() }
    })
    const settings = core.getSettings()
    expect(settings.theme).toBe('dark')
    expect(settings.shortcuts).toEqual({
      quickAnswer: 'Alt+Q',
      toggleFloating: 'Alt+F',
      screenshotQa: 'Alt+S',
      prevQuestion: 'Alt+Left',
      nextQuestion: 'Alt+Right',
      toggleClickThrough: 'Alt+T'
    })
    expect('toggleStealth' in settings.shortcuts).toBe(false)
    expect(settings.answerStyle).toBe('default')
    core.close()
  })

  it('deletes individual Q&A records (with attachments & LLM history cleanup) and transcript segments while updating session qaCount', async () => {
    const dbPath = createTempDbPath()
    const desktopHost = new FakeDesktopHost()
    const llmClient = new FakeLlmClient()
    const asrProvider = new FakeAsrProvider()
    const clock = new FakeClock('2026-12-05T10:00:00.000Z')

    const core = createApplicationCore({
      dbPath,
      ports: { desktopHost, llmClient, asrProvider, clock }
    })
    core.updateLlmConfig({
      baseUrl: 'https://api.example.com/v1',
      model: 'gpt-4o-mini',
      apiKey: 'sk-test-1234567890'
    })
    core.updateAsrConfig({
      provider: 'dashscope',
      dashscope: { model: 'paraformer-realtime-v2', apiKey: 'sk-dash-key' }
    })

    const session = core.createSession({ title: '双向删除测试', captureMode: 'dual' })
    expect(core.listSessions()[0].qaCount).toBe(0)

    const tinyPng =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
    const rec1 = await core.askQuestion({
      sessionId: session.id,
      questionText: '第一题：要被删除的误触发问题',
      imageDataUrl: tinyPng
    })
    expect(rec1.imagePath).toBeTruthy()
    expect(existsSync(rec1.imagePath!)).toBe(true)

    const rec2 = await core.askQuestion({
      sessionId: session.id,
      questionText: '第二题：保留的有效问题'
    })
    expect(core.listSessions()[0].qaCount).toBe(2)

    // Delete rec1 directly and verify remaining records re-sequence from 1
    const afterDeleteQa = core.deleteQaRecord(session.id, rec1.id)
    expect(afterDeleteQa.qaRecords.map((r) => r.id)).toEqual([rec2.id])
    expect(afterDeleteQa.qaRecords.map((r) => r.sequenceNo)).toEqual([1])
    expect(afterDeleteQa.session.qaCount).toBe(1)
    expect(core.listSessions()[0].qaCount).toBe(1)
    expect(existsSync(rec1.imagePath!)).toBe(false)

    // Subsequent LLM call must NOT contain deleted rec1 in history and gets sequenceNo = 2
    const rec3 = await core.askQuestion({
      sessionId: session.id,
      questionText: '第三题：追问'
    })
    expect(rec3.sequenceNo).toBe(2)
    const thirdMessages = llmClient.streamRequests[2].messages
    expect(
      thirdMessages.some(
        (m) => typeof m.content === 'string' && m.content.includes('要被删除的误触发问题')
      )
    ).toBe(false)
    expect(
      thirdMessages.some(
        (m) => typeof m.content === 'string' && m.content.includes('保留的有效问题')
      )
    ).toBe(true)

    // Emit transcript segment, delete it, then verify both quickAnswer and silence trigger ignore it
    core.updateSettings({ silenceTriggerEnabled: true, silenceTimeoutMs: 1500 })
    await core.startAudioCapture(session.id)
    asrProvider.emitTranscript('system', {
      text: '杂音误识别片段为什么会触发呢',
      startMs: 1000,
      endMs: 2000,
      isFinal: true
    })
    const segmentsBefore = core.getSessionDetail(session.id)!.transcriptSegments
    expect(segmentsBefore).toHaveLength(1)

    const afterDeleteSeg = core.deleteTranscriptSegment(session.id, segmentsBefore[0].id)
    expect(afterDeleteSeg.transcriptSegments).toHaveLength(0)

    const quickResult = await core.quickAnswer(session.id)
    expect(quickResult).toBeNull()

    clock.advanceMs(2000)
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(llmClient.streamRequests).toHaveLength(3)

    core.close()
  })

  it('persists isPinned, hotwords, floatingClickThrough, and updates transcript segment speakers via db helper', async () => {
    const dbPath = createTempDbPath()
    const desktopHost = new FakeDesktopHost()
    const llmClient = new FakeLlmClient()
    const clock = new FakeClock('2026-12-05T10:00:00.000Z')
    const core = createApplicationCore({ dbPath, ports: { desktopHost, llmClient, clock } })
    core.updateLlmConfig({
      baseUrl: 'https://api.example.com/v1',
      model: 'gpt-4o-mini',
      apiKey: 'sk-test-hotword-key'
    })

    const clickThroughState = core.setFloatingClickThrough(true)
    expect(clickThroughState.floatingClickThrough).toBe(true)
    expect(core.getSettings().floatingClickThrough).toBe(true)
    expect(desktopHost.floatingIgnoreMouseEvents).toBe(true)

    const resume = core.createResume({
      title: '后端简历',
      content: '熟悉 Kubernetes 与 Kafka',
      hotwords: ['Kubernetes', 'Kafka', 'Kubernetes']
    })
    expect(resume.hotwords).toEqual(['Kubernetes', 'Kafka'])
    const updatedResume = core.updateResume(resume.id, { hotwords: ['Raft', 'TiKV'] })
    expect(updatedResume.hotwords).toEqual(['Raft', 'TiKV'])

    const kb = core.createKnowledgeBase({
      name: '分布式存储',
      hotwords: ['LSM-Tree', 'RocksDB']
    })
    expect(kb.hotwords).toEqual(['LSM-Tree', 'RocksDB'])

    const doc = core.createKnowledgeDocument({
      kbId: kb.id,
      title: '必读核心架构',
      content: '核心内容',
      isPinned: true
    })
    expect(doc.isPinned).toBe(true)
    const unpinned = core.updateKnowledgeDocument(doc.id, { isPinned: false })
    expect(unpinned.isPinned).toBe(false)

    const session = core.createSession({
      title: '存储一面',
      position: '分布式存储架构师',
      jd: '熟悉 Paxos 与 Raft 一致性协议',
      hotwords: ['Paxos']
    })
    expect(session.hotwords).toEqual(['Paxos'])

    llmClient.nextChunks = ['["Paxos", "Raft"]']
    const extracted = await core.extractHotwords({ targetType: 'session', targetId: session.id })
    expect(extracted).toEqual({
      targetType: 'session',
      targetId: session.id,
      hotwords: ['Paxos', 'Raft']
    })

    core.close()

    const db = openDatabase(dbPath)
    db.prepare(
      `INSERT INTO transcript_segments (id, session_id, speaker, text, start_ms, end_ms, is_final, created_at)
       VALUES (?, ?, 'unknown', '测试文本', 0, 1000, 1, ?)`
    ).run('seg-1', session.id, '2026-12-05T10:01:00.000Z')
    const changed = updateTranscriptSegmentsSpeaker(db, session.id, ['seg-1'], 'interviewer')
    expect(changed).toBe(1)
    const row = db
      .prepare('SELECT speaker FROM transcript_segments WHERE id = ?')
      .get('seg-1') as { speaker: string }
    expect(row.speaker).toBe('interviewer')
    db.close()
  })
})
