import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DesktopEvent, QaStreamEvent, TranscriptStreamEvent } from '../../src/shared/domain'
import { createApplicationCore } from '../../src/main/core/app-core'
import { FakeAsrProvider } from '../fakes/fake-asr-provider'
import { FakeClock, FakeDesktopHost } from '../fakes/fake-desktop-host'
import { FakeLlmClient } from '../fakes/fake-llm-client'

const tempDirs: string[] = []

function createTempDbPath(prefix = 'interview-assist-floating-'): string {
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

function setupConfiguredCore(options?: {
  dbPath?: string
  desktopHost?: FakeDesktopHost
  asrProvider?: FakeAsrProvider
  llmClient?: FakeLlmClient
  clock?: FakeClock
}) {
  const dbPath = options?.dbPath ?? createTempDbPath()
  const desktopHost = options?.desktopHost ?? new FakeDesktopHost()
  const asrProvider = options?.asrProvider ?? new FakeAsrProvider()
  const llmClient = options?.llmClient ?? new FakeLlmClient()
  const clock = options?.clock ?? new FakeClock('2026-12-05T10:00:00.000Z')

  const core = createApplicationCore({
    dbPath,
    ports: { desktopHost, asrProvider, llmClient, clock }
  })

  core.updateLlmConfig({
    baseUrl: 'https://api.example.com/v1',
    model: 'gpt-4o-mini',
    apiKey: 'sk-test-1234567890'
  })
  core.updateAsrConfig({
    provider: 'tencent',
    tencent: {
      appId: '1250000001',
      secretId: 'AKID-test',
      secretKey: 'tencent-secret'
    }
  })

  return { dbPath, desktopHost, asrProvider, llmClient, clock, core }
}

describe('ApplicationCore — Floating Overlay, Stealth & Global Shortcuts', () => {
  it.each(['early', 'late', 'error', 'timeout', 'off'])('uses original negation and numbers with %s polish', async (timing) => {
    const { core, asrProvider, llmClient, clock, desktopHost } = setupConfiguredCore()
    const original = '没有使用 Redis 时，一万并发怎么处理？'
    const edited = '使用 Redis 时，十万并发怎么处理？'
    const session = core.createSession({ title: '原文', captureMode: 'dual' })
    core.updateSettings({
      transcriptPolishLevel: timing === 'off' ? 'off' : 'standard',
      silenceTriggerEnabled: true, silenceTimeoutMs: 600
    })
    await core.startAudioCapture(session.id)
    vi.useFakeTimers()
    try {
      let release!: (answer: string) => void
      llmClient.nextCompleteHandlers.push(async () => {
        if (timing === 'error') throw new Error('offline')
        if (timing === 'early') return edited
        return new Promise(resolve => { release = resolve })
      })
      asrProvider.emitTranscript('system', { text: original, startMs: 0, endMs: 1800, isFinal: true })
      await vi.advanceTimersByTimeAsync(0)
      clock.advanceMs(600)
      await vi.advanceTimersByTimeAsync(0)
      if (timing === 'timeout') {
        await vi.advanceTimersByTimeAsync(5001)
        expect(llmClient.completeRequests[0].signal?.aborted).toBe(true)
      }
      if (timing === 'late' || timing === 'timeout') release(edited)
      await vi.advanceTimersByTimeAsync(0)
      expect(llmClient.completeRequests).toHaveLength(timing === 'off' ? 0 : 1)
      expect(llmClient.streamRequests).toHaveLength(1)
      const prompt = JSON.stringify(llmClient.streamRequests[0].messages)
      expect(prompt).toContain(original)
      expect(prompt).not.toContain(edited)
      const detail = core.getSessionDetail(session.id)!
      expect(detail.qaRecords[0].questionText).toBe(original)
      const polished = timing === 'early' || timing === 'late'
      expect(detail.transcriptSegments[0].text).toBe(polished ? edited : original)
      expect(detail.transcriptSegments[0].rawText).toBe(polished ? original : undefined)
      await core.exportSessionMarkdown({ sessionId: session.id, includeTranscripts: true })
      expect(desktopHost.savedMarkdownFiles[0].content).toContain(polished ? edited : original)
    } finally {
      vi.useRealTimers()
      core.close()
    }
  })

  it.each(['end', 'switch', 'delete', 'close'])('cancels pending and running polish on %s', async (action) => {
    const { core, asrProvider, llmClient } = setupConfiguredCore()
    const session = core.createSession({ title: '精修取消', captureMode: 'dual' })
    core.updateSettings({ transcriptPolishLevel: 'standard' })
    core.setActiveSession(session.id)
    await core.startAudioCapture(session.id)
    let release!: (result: string) => void
    llmClient.nextCompleteHandlers.push(() => new Promise(resolve => { release = resolve }))
    for (const [i, text] of ['没有使用一万', '另一个问题'].entries()) {
      asrProvider.emitTranscript('system', { text, startMs: i * 1000, endMs: i * 1000 + 900, isFinal: true })
    }
    await new Promise<void>(resolve => setImmediate(resolve))
    const request = llmClient.completeRequests[0]
    if (action === 'end') {
      core.endSession(session.id)
      core.resumeSession(session.id)
      await core.startAudioCapture(session.id)
    }
    if (action === 'switch') core.setActiveSession(core.createSession({ title: '下一场' }).id)
    if (action === 'delete') core.deleteSession(session.id)
    if (action === 'close') core.close()
    release('使用十万')
    await new Promise<void>(resolve => setImmediate(resolve))
    try {
      expect(request.signal?.aborted).toBe(true)
      expect(llmClient.completeRequests).toHaveLength(1)
      expect(JSON.stringify(request.messages)).not.toContain('另一个问题')
      if (action === 'end' || action === 'switch') {
        expect(core.getSessionDetail(session.id)?.transcriptSegments.map(s => s.text))
          .toEqual(['没有使用一万', '另一个问题'])
      }
    } finally {
      if (action !== 'close') core.close()
    }
  })

  it.each(['mic', 'system'] as const)('keeps distinct answers when %s finishes first', async (first) => {
    const { core, asrProvider } = setupConfiguredCore()
    try {
      core.updateSettings({ transcribeMyVoice: true })
      const session = core.createSession({ title: '回声', captureMode: 'dual' })
      await core.startAudioCapture(session.id)
      const pairs = [
        ['用过Redis吗', '没用过Redis'],
        ['并发量是1000吗', '并发量是10000'],
        ['怎么保证消息顺序', '怎么保证消息顺序']
      ]
      for (const [i, [question, answer]] of pairs.entries()) {
        for (const channel of [first, first === 'mic' ? 'system' : 'mic'] as const) {
          asrProvider.emitTranscript(channel, {
            text: channel === 'mic' ? answer : question,
            startMs: i * 2000, endMs: i * 2000 + 1500, isFinal: true
          })
        }
      }
      const kept = core.getSessionDetail(session.id)!.transcriptSegments.filter(s => s.speaker === 'me')
      expect(kept.map(s => s.text)).toEqual(['没用过Redis', '并发量是10000'])
    } finally {
      core.close()
    }
  })

  it.each([['        ', '~'], ['\n\n      '], ['   ', '   ', '[SK', 'IP]']])(
    'keeps a silent result invisible even after whitespace %j',
    async (...chunks) => {
      const { core, asrProvider, llmClient, clock } = setupConfiguredCore()
      try {
        const session = core.createSession({ title: '空流', captureMode: 'dual' })
        core.updateSettings({ silenceTriggerEnabled: true, silenceTimeoutMs: 600 })
        core.setActiveSession(session.id)
        await core.startAudioCapture(session.id)
        const events: string[] = []
        core.onQaStreamEvent((event) => events.push(event.type))
        llmClient.nextChunks = chunks
        asrProvider.emitTranscript('system', {
          text: '消息队列怎么保证消息不丢失？', startMs: 100, endMs: 2000, isFinal: true
        })
        clock.advanceMs(5000)
        await new Promise<void>((resolve) => setImmediate(resolve))
        expect(events).toEqual(['checking', 'skipped'])
        expect(core.getSessionDetail(session.id)?.qaRecords).toEqual([])
      } finally {
        core.close()
      }
    }
  )

  it('switches seamlessly between main and floating mode without interrupting audio capture or in-flight LLM streaming', async () => {
    const { core, desktopHost, asrProvider, llmClient } = setupConfiguredCore()

    let releaseSecondChunk: (() => void) | null = null
    const firstChunkDelivered = new Promise<void>((resolve) => {
      const secondChunkGate = new Promise<void>((release) => {
        releaseSecondChunk = release
      })
      llmClient.streamChat = async (request, onDelta) => {
        llmClient.streamRequests.push(request)
        const chunk1 = '### 核心要点\n- 先说结论：切窗口不断流。\n\n'
        const chunk2 = '### 展开详述\n主进程集中托管音频与问答流，双窗口仅订阅状态广播。'
        onDelta(chunk1)
        resolve()
        await secondChunkGate
        onDelta(chunk2)
        return chunk1 + chunk2
      }
    })

    const session = core.createSession({ title: '前端架构一面', captureMode: 'dual' })
    core.setActiveSession(session.id)
    await core.startAudioCapture(session.id)

    const transcriptEvents: TranscriptStreamEvent[] = []
    const qaEvents: QaStreamEvent[] = []
    const desktopEvents: DesktopEvent[] = []
    core.onTranscriptStreamEvent((e) => transcriptEvents.push(e))
    core.onQaStreamEvent((e) => qaEvents.push(e))
    core.onDesktopEvent((e) => desktopEvents.push(e))

    // Start an in-flight Q&A stream
    const askPromise = core.askQuestion({
      sessionId: session.id,
      questionText: 'Electron 双窗口如何共享状态不断流？',
      triggerType: 'text'
    })
    await firstChunkDelivered

    // Switch to floating mode mid-stream
    const floatingState = core.setWindowMode('floating', session.id)
    expect(floatingState.mode).toBe('floating')
    expect(floatingState.activeSessionId).toBe(session.id)
    expect(desktopHost.windowMode).toBe('floating')

    // Audio capture must still be active and receiving transcripts
    expect(core.getAudioCaptureStatus().active).toBe(true)
    expect(asrProvider.getActiveStream('system')).toBeDefined()
    asrProvider.emitTranscript('system', {
      text: '那悬浮模式下如果网络抖动怎么处理？',
      startMs: 1000,
      endMs: 3200,
      isFinal: true
    })

    // Newly mounted floating window can hydrate the active in-flight stream immediately
    const snapshot = core.getActiveQaStream()
    expect(snapshot).not.toBeNull()
    expect(snapshot?.sessionId).toBe(session.id)
    expect(snapshot?.briefAnswer).toContain('切窗口不断流')

    // Switch back to main window before stream finishes
    const mainState = core.setWindowMode('main')
    expect(mainState.mode).toBe('main')
    expect(desktopHost.windowMode).toBe('main')

    // Let the LLM stream complete
    releaseSecondChunk!()
    const record = await askPromise

    expect(record.sequenceNo).toBe(1)
    expect(record.detailedAnswer).toContain('主进程集中托管音频与问答流')
    expect(core.getActiveQaStream()).toBeNull()
    expect(core.getAudioCaptureStatus().active).toBe(true)

    const detail = core.getSessionDetail(session.id)
    expect(detail?.transcriptSegments).toHaveLength(1)
    expect(detail?.qaRecords).toHaveLength(1)
    expect(transcriptEvents.some((e) => e.type === 'final')).toBe(true)
    expect(qaEvents.some((e) => e.type === 'done')).toBe(true)
    expect(desktopEvents.some((e) => e.type === 'windowState' && e.state.mode === 'floating')).toBe(
      true
    )

    core.close()
  })

  it('persists floating opacity and window bounds across restarts and syncs content protection toggle', () => {
    const dbPath = createTempDbPath()
    const desktopHost = new FakeDesktopHost()
    const clock = new FakeClock('2026-12-05T10:00:00.000Z')

    const core = createApplicationCore({ dbPath, ports: { desktopHost, clock } })
    const desktopEvents: DesktopEvent[] = []
    core.onDesktopEvent((e) => desktopEvents.push(e))

    expect(core.getSettings().contentProtectionEnabled).toBe(true)
    expect(core.getSettings().floatingOpacity).toBe(0.96)
    expect(desktopHost.contentProtectionEnabled).toBe(true)
    expect(desktopHost.floatingOpacity).toBe(0.96)

    // Update opacity and toggle content protection off
    core.updateSettings({
      floatingOpacity: 0.75,
      contentProtectionEnabled: false
    })
    expect(desktopHost.floatingOpacity).toBe(0.75)
    expect(desktopHost.contentProtectionEnabled).toBe(false)
    expect(
      desktopEvents.some(
        (e) => e.type === 'settingsChanged' && e.settings.contentProtectionEnabled === false
      )
    ).toBe(true)

    // User drags and resizes floating window
    desktopHost.simulateFloatingBoundsChanged({ x: 920, y: 140, width: 520, height: 600 })
    expect(core.getSettings().floatingBounds).toEqual({
      x: 920,
      y: 140,
      width: 520,
      height: 600
    })

    core.close()

    // Restart and verify persisted opacity, bounds, and contentProtection
    const restartedHost = new FakeDesktopHost()
    const restartedCore = createApplicationCore({
      dbPath,
      ports: { desktopHost: restartedHost, clock }
    })

    expect(restartedCore.getSettings().floatingOpacity).toBe(0.75)
    expect(restartedCore.getSettings().floatingBounds).toEqual({
      x: 920,
      y: 140,
      width: 520,
      height: 600
    })
    expect(restartedCore.getSettings().contentProtectionEnabled).toBe(false)
    expect(restartedHost.floatingOpacity).toBe(0.75)
    expect(restartedHost.floatingBounds).toEqual({
      x: 920,
      y: 140,
      width: 520,
      height: 600
    })
    expect(restartedHost.contentProtectionEnabled).toBe(false)

    restartedCore.close()
  })

  it('routes global shortcuts for floating toggle, quick answer, screenshot, and live customization without boss-key stealth', async () => {
    const { core, desktopHost, asrProvider } = setupConfiguredCore()

    const session = core.createSession({ title: '系统设计二面', captureMode: 'dual' })
    core.setActiveSession(session.id)
    await core.startAudioCapture(session.id)

    asrProvider.emitTranscript('system', {
      text: '请介绍一下你在分布式缓存一致性上的实践经验',
      startMs: 500,
      endMs: 3000,
      isFinal: true
    })

    const desktopEvents: DesktopEvent[] = []
    const qaEvents: QaStreamEvent[] = []
    core.onDesktopEvent((e) => desktopEvents.push(e))
    core.onQaStreamEvent((e) => qaEvents.push(e))

    // Default shortcuts registered on startup (no boss-key toggleStealth)
    expect(desktopHost.registeredShortcuts).toEqual({
      quickAnswer: 'Alt+Q',
      toggleFloating: 'Alt+F',
      screenshotQa: 'Alt+S',
      prevQuestion: 'Alt+Left',
      nextQuestion: 'Alt+Right',
      toggleClickThrough: 'Alt+T'
    })
    expect(desktopHost.simulateShortcutPress('Alt+H')).toBe(false)

    // Toggle floating via global shortcut
    expect(desktopHost.simulateShortcutPress('Alt+F')).toBe(true)
    expect(desktopHost.windowMode).toBe('floating')
    expect(desktopHost.simulateShortcutPress('Alt+F')).toBe(true)
    expect(desktopHost.windowMode).toBe('main')

    // Quick answer via global shortcut
    expect(desktopHost.simulateShortcutPress('Alt+Q')).toBe(true)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(qaEvents.some((e) => e.type === 'done')).toBe(true)
    expect(core.getSessionDetail(session.id)?.qaRecords).toHaveLength(1)

    // Screenshot shortcut emits shortcutAction event
    expect(desktopHost.simulateShortcutPress('Alt+S')).toBe(true)
    expect(
      desktopEvents.some((e) => e.type === 'shortcutAction' && e.action === 'screenshotQa')
    ).toBe(true)

    // Customize shortcuts and verify immediate re-registration + conflict surfacing
    desktopHost.failShortcuts.add('Ctrl+Shift+S')
    core.updateSettings({
      shortcuts: {
        quickAnswer: 'Ctrl+Shift+Q',
        toggleFloating: 'Ctrl+Shift+F',
        screenshotQa: 'Ctrl+Shift+S'
      }
    })

    expect(desktopHost.registeredShortcuts.toggleFloating).toBe('Ctrl+Shift+F')
    expect(core.getDesktopWindowState().shortcutErrors.screenshotQa).toContain('占用')
    expect(desktopHost.simulateShortcutPress('Alt+F')).toBe(false)
    expect(desktopHost.simulateShortcutPress('Ctrl+Shift+F')).toBe(true)
    expect(desktopHost.windowMode).toBe('floating')

    // Duplicate shortcuts across actions are rejected
    expect(() =>
      core.updateSettings({
        shortcuts: {
          quickAnswer: 'Alt+1',
          toggleFloating: 'Alt+1',
          screenshotQa: 'Alt+S'
        }
      })
    ).toThrow(/重复/)

    core.close()
    expect(desktopHost.unregisterCount).toBeGreaterThan(0)
  })

  it('returns to main window when ending the active session from floating mode and rejects floating mode without an active session', async () => {
    const { core, desktopHost } = setupConfiguredCore()

    expect(() => core.setWindowMode('floating')).toThrow(/请先打开/)

    const session = core.createSession({ title: '算法终面' })
    core.setActiveSession(session.id)
    await core.startAudioCapture(session.id)

    core.setWindowMode('floating', session.id)
    expect(desktopHost.windowMode).toBe('floating')

    core.endSession(session.id)
    expect(core.getDesktopWindowState().mode).toBe('main')
    expect(desktopHost.windowMode).toBe('main')
    expect(core.getAudioCaptureStatus().active).toBe(false)

    // Even historically ended sessions remain directly interactive and can enter floating mode
    const reopenedState = core.setWindowMode('floating', session.id)
    expect(reopenedState.mode).toBe('floating')
    expect(desktopHost.windowMode).toBe('floating')

    core.close()
  })

  it('handles prevQuestion, nextQuestion, and toggleClickThrough shortcuts, persists floatingClickThrough, and syncs ignoreMouseEvents across window modes', () => {
    const dbPath = createTempDbPath()
    const desktopHost = new FakeDesktopHost()
    const clock = new FakeClock('2026-12-05T10:00:00.000Z')

    const core = createApplicationCore({ dbPath, ports: { desktopHost, clock } })
    const session = core.createSession({ title: '悬浮穿透与切题测试' })
    core.setActiveSession(session.id)

    const desktopEvents: DesktopEvent[] = []
    core.onDesktopEvent((e) => desktopEvents.push(e))

    // In main mode initially, ignoreMouseEvents must be false
    expect(core.getSettings().floatingClickThrough).toBe(false)
    expect(desktopHost.floatingIgnoreMouseEvents).toBe(false)

    // prevQuestion and nextQuestion shortcuts emit shortcutAction with activeSessionId
    expect(desktopHost.simulateShortcutPress('Alt+Left')).toBe(true)
    expect(desktopHost.simulateShortcutPress('Alt+Right')).toBe(true)
    expect(
      desktopEvents.some(
        (e) => e.type === 'shortcutAction' && e.action === 'prevQuestion' && e.sessionId === session.id
      )
    ).toBe(true)
    expect(
      desktopEvents.some(
        (e) => e.type === 'shortcutAction' && e.action === 'nextQuestion' && e.sessionId === session.id
      )
    ).toBe(true)

    // Enter floating mode and toggle click-through via global shortcut
    core.setWindowMode('floating', session.id)
    expect(desktopHost.floatingIgnoreMouseEvents).toBe(false)

    expect(desktopHost.simulateShortcutPress('Alt+T')).toBe(true)
    expect(core.getSettings().floatingClickThrough).toBe(true)
    expect(core.getDesktopWindowState().floatingClickThrough).toBe(true)
    expect(desktopHost.floatingIgnoreMouseEvents).toBe(true)
    expect(
      desktopEvents.some(
        (e) =>
          e.type === 'shortcutAction' &&
          e.action === 'toggleClickThrough' &&
          e.sessionId === session.id
      )
    ).toBe(true)

    // Switching back to main mode always disables ignoreMouseEvents while keeping setting persisted
    core.setWindowMode('main')
    expect(desktopHost.floatingIgnoreMouseEvents).toBe(false)
    expect(core.getSettings().floatingClickThrough).toBe(true)

    // Switching back into floating mode restores ignoreMouseEvents from persisted setting
    core.setWindowMode('floating', session.id)
    expect(desktopHost.floatingIgnoreMouseEvents).toBe(true)

    // Toggling click-through off via shortcut disables ignoreMouseEvents
    expect(desktopHost.simulateShortcutPress('Alt+T')).toBe(true)
    expect(core.getSettings().floatingClickThrough).toBe(false)
    expect(desktopHost.floatingIgnoreMouseEvents).toBe(false)

    // Enable again via API and verify persistence across restart
    core.setFloatingClickThrough(true)
    expect(desktopHost.floatingIgnoreMouseEvents).toBe(true)
    core.close()

    const restartedHost = new FakeDesktopHost()
    const restartedCore = createApplicationCore({
      dbPath,
      ports: { desktopHost: restartedHost, clock }
    })
    expect(restartedCore.getSettings().floatingClickThrough).toBe(true)
    expect(restartedHost.floatingIgnoreMouseEvents).toBe(true)

    restartedCore.setWindowMode('main')
    expect(restartedHost.floatingIgnoreMouseEvents).toBe(false)

    restartedCore.setWindowMode('floating', session.id)
    expect(restartedHost.floatingIgnoreMouseEvents).toBe(true)

    restartedCore.close()
  })
})
