import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createApplicationCore } from '../../src/main/core/app-core'
import { FakeClock, FakeDesktopHost } from '../fakes/fake-desktop-host'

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

    expect(created.id).toBeTruthy()
    expect(created.title).toBe('未命名面试会话')
    expect(created.company).toBe('')
    expect(created.position).toBe('')
    expect(created.jd).toBe('')
    expect(created.techStack).toBe('')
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
      company: 'Acme Tech',
      position: '前端工程师',
      techStack: 'React, TypeScript'
    })
    expect(first.title).toBe('Acme Tech · 前端工程师')

    clock.advanceMs(60_000)
    const second = core.createSession({
      title: '后端架构一面',
      company: 'Beta Cloud',
      position: '高级后端',
      jd: '负责高并发分布式系统研发',
      techStack: 'Go, PostgreSQL',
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
    expect(updatedFirst.company).toBe('Acme Tech')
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
})
