import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { QaStreamEvent } from '../../src/shared/domain'
import { createApplicationCore } from '../../src/main/core/app-core'
import { openDatabase } from '../../src/main/core/db'
import { FakeAsrProvider } from '../fakes/fake-asr-provider'
import { FakeClock, FakeDesktopHost } from '../fakes/fake-desktop-host'
import { FakeLlmClient } from '../fakes/fake-llm-client'

const TINY_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='

const tempDirs: string[] = []

function createTempDbPath(prefix = 'interview-assist-07-'): string {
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

function setupCore() {
  const dbPath = createTempDbPath()
  const desktopHost = new FakeDesktopHost()
  const asrProvider = new FakeAsrProvider()
  const llmClient = new FakeLlmClient()
  const clock = new FakeClock('2026-12-05T10:00:00.000Z')
  const core = createApplicationCore({
    dbPath,
    ports: { desktopHost, asrProvider, llmClient, clock }
  })
  core.updateLlmConfig({
    baseUrl: 'https://api.example.com/v1',
    model: 'gpt-4o-mini',
    apiKey: 'sk-vision-key-123456'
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

describe('ApplicationCore — Screenshot Q&A & Clipboard Image Persistence', () => {
  it.each(['text', 'screenshot'])('%s 提问前取消待发的停顿问题', async mode => {
    const { core, clock, llmClient, asrProvider } = setupCore()
    core.updateSettings({ silenceTriggerEnabled: true, silenceTimeoutMs: 600 })
    const { id } = core.createSession({ title: '手动优先', captureMode: 'dual' })
    await core.startAudioCapture(id)
    asrProvider.emitTranscript('system', {
      text: '请问线程池怎么配置？', startMs: 0, endMs: 1500, isFinal: true
    })
    const request = mode === 'text'
      ? core.askQuestion({ sessionId: id, questionText: '手动提问' })
      : core.triggerScreenshotQa(id)
    clock.advanceMs(1000)
    await request
    await new Promise(resolve => setImmediate(resolve))
    expect(llmClient.streamRequests).toHaveLength(1)
    core.close()
  })

  it('清空当前会话的问答、转写与关联图片，保留配置、其他会话及后续提问', async () => {
    const { core, asrProvider, llmClient } = setupCore()
    const resume = core.createResume({ title: '当前简历', content: '客户端' })
    const doc = core.createKnowledgeDocument({ title: '示例文档', content: '测试知识' })
    const session = core.createSession({
      title: '当前会话', position: '客户端', jd: '开发', captureMode: 'dual',
      hotwords: ['测试热词'], resumeId: resume.id, mountedKbIds: [doc.id]
    })
    const other = core.createSession({ title: '其他会话' })
    const keep = await core.askQuestion({ sessionId: other.id, imageDataUrl: TINY_PNG_DATA_URL })
    const otherBefore = core.getSessionDetail(other.id)
    const { id } = session
    const saved = await core.askQuestion({
      sessionId: id, imageDataUrl: TINY_PNG_DATA_URL, questionText: '要删除的旧问题'
    })
    await core.startAudioCapture(id)
    asrProvider.emitTranscript('system', {
      text: '要清除的转写', startMs: 0, endMs: 1500, isFinal: true
    })
    expect(() => core.clearSessionHistory(id, 1, 1)).toThrow('停止实时转写')
    await core.stopAudioCapture()
    const before = core.getSessionDetail(id)!
    expect(before.transcriptSegments).toHaveLength(1)
    expect(() => core.clearSessionHistory(id, 1, 0)).toThrow('历史记录已变化')
    expect(core.getSessionDetail(id)).toEqual(before)
    expect(existsSync(saved.imagePath!)).toBe(true)
    core.clearSessionHistory(id, 1, 1)
    expect(core.getSessionDetail(id)).toEqual({
      session: { ...before.session, qaCount: 0 }, qaRecords: [], transcriptSegments: []
    })
    expect(core.getSessionDetail(other.id)).toEqual(otherBefore)
    expect(existsSync(keep.imagePath!)).toBe(true)
    expect(existsSync(saved.imagePath!)).toBe(false)
    expect(await core.quickAnswer(id)).toBeNull()
    const fresh = await core.askQuestion({ sessionId: id, questionText: '重新开始' })
    expect(fresh.sequenceNo).toBe(1)
    expect(JSON.stringify(llmClient.streamRequests.at(-1)?.messages)).not.toMatch(/要清除的转写|要删除的旧问题/)
    core.close()
  })

  it('清空仅有转写的复盘会话，不影响正在采集的其他会话', async () => {
    const { core, asrProvider } = setupCore()
    const { id } = core.createSession({ title: '只有转写', captureMode: 'dual' })
    await core.startAudioCapture(id)
    asrProvider.emitTranscript('system', {
      text: '这是转写片段', startMs: 0, endMs: 1500, isFinal: true
    })
    await core.stopAudioCapture()
    const ended = core.endSession(id)
    const other = core.createSession({ title: '另一个', captureMode: 'dual' })
    await core.startAudioCapture(other.id)
    asrProvider.emitTranscript('system', {
      text: '另一场的提问', startMs: 0, endMs: 1200, isFinal: true
    })
    core.clearSessionHistory(id, 0, 1)
    expect(core.getSessionDetail(id)).toEqual({ session: ended, qaRecords: [], transcriptSegments: [] })
    expect(core.getAudioCaptureStatus().sessionId).toBe(other.id)
    expect((await core.quickAnswer(other.id))?.questionText).toContain('另一场')
    expect(() => core.clearSessionHistory('missing', 0, 0)).toThrow(/not found/i)
    core.close()
  })

  it('生成中拒绝清空，中断后清除临时回答', async () => {
    const { core, llmClient } = setupCore()
    const { id } = core.createSession()
    const stream = llmClient.enqueueControlledStream()
    const answer = core.askQuestion({ sessionId: id, questionText: '问题' })
    const ctrl = await stream
    expect(() => core.clearSessionHistory(id, 0, 0)).toThrow('本次提问完成')
    ctrl.emitChunk('### 核心要点\n- 测试正在生成的回答')
    ctrl.fail(new Error('测试中断'))
    await expect(answer).rejects.toThrow()
    expect(core.getActiveQaStream()?.interrupted).toBe(true)
    core.clearSessionHistory(id, 0, 0)
    expect(core.getActiveQaStream()).toBeNull()
    core.close()
  })

  it('附件路径指向其他会话时保留该图片，并提示清理不完整', async () => {
    const { dbPath, core } = setupCore()
    const { id } = core.createSession()
    const current = await core.askQuestion({ sessionId: id, questionText: '当前问题' })
    const other = await core.askQuestion({
      sessionId: core.createSession().id, imageDataUrl: TINY_PNG_DATA_URL
    })
    const db = openDatabase(dbPath)
    db.prepare('UPDATE qa_records SET image_path = ? WHERE id = ?').run(other.imagePath, current.id)
    db.close()
    expect(() => core.clearSessionHistory(id, 1, 0)).toThrow('1 个图片附件未能删除')
    expect(core.getSessionDetail(id)?.qaRecords).toHaveLength(0)
    expect(existsSync(other.imagePath!)).toBe(true)
    core.close()
  })

  it('清空转写失败时回滚问答删除，保留截图', async () => {
    const { dbPath, core, asrProvider } = setupCore()
    const { id } = core.createSession({ captureMode: 'dual' })
    const rec = await core.askQuestion({ sessionId: id, imageDataUrl: TINY_PNG_DATA_URL })
    await core.startAudioCapture(id)
    asrProvider.emitTranscript('system', {
      text: '回滚测试', startMs: 0, endMs: 1000, isFinal: true
    })
    await core.stopAudioCapture()
    const before = core.getSessionDetail(id)
    const db = openDatabase(dbPath)
    db.exec("CREATE TRIGGER reject_clear BEFORE DELETE ON transcript_segments BEGIN SELECT RAISE(ABORT, 'blocked'); END")
    db.close()
    expect(() => core.clearSessionHistory(id, 1, 1)).toThrow(/blocked/)
    expect(core.getSessionDetail(id)).toEqual(before)
    expect(existsSync(rec.imagePath!)).toBe(true)
    core.close()
  })

  it('transiently hides window before screen capture, restores immediately after, streams multimodal Q&A, and persists image', async () => {
    const { core, desktopHost, llmClient } = setupCore()
    const session = core.createSession({ title: '算法一面' })
    core.setActiveSession(session.id)
    desktopHost.visibilityLog = []

    const qaEvents: QaStreamEvent[] = []
    core.onQaStreamEvent((e) => qaEvents.push(e))

    const record = await core.triggerScreenshotQa(session.id)

    expect(record).not.toBeNull()
    expect(desktopHost.visibilityLog).toEqual(['hide', 'capture(hidden=true)', 'show'])
    expect(desktopHost.windowHidden).toBe(false)
    expect(record!.triggerType).toBe('screenshot')
    expect(record!.imagePath).toBeTruthy()
    expect(existsSync(record!.imagePath!)).toBe(true)

    // Verify multimodal message was sent to LLM
    const sentMessages = llmClient.streamRequests[0].messages
    const userMsg = sentMessages[sentMessages.length - 1]
    expect(Array.isArray(userMsg.content)).toBe(true)
    if (Array.isArray(userMsg.content)) {
      expect(userMsg.content.some((part) => part.type === 'image_url')).toBe(true)
    }

    // Can read image data URL back for UI preview
    const dataUrl = core.readQaImageDataUrl(record!.imagePath!)
    expect(dataUrl).toMatch(/^data:image\/png;base64,/)
    expect(qaEvents.some((e) => e.type === 'done')).toBe(true)

    core.close()
  })

  it('restores window visibility even if screen capture fails', async () => {
    const { core, desktopHost } = setupCore()
    const session = core.createSession({ title: '系统设计二面' })
    core.setActiveSession(session.id)
    desktopHost.visibilityLog = []
    desktopHost.captureScreenError = new Error('未能获取到屏幕画面')

    await expect(core.triggerScreenshotQa(session.id)).rejects.toThrow(/屏幕画面/)
    expect(desktopHost.visibilityLog).toEqual(['hide', 'capture(hidden=true)', 'show'])
    expect(desktopHost.windowHidden).toBe(false)

    core.close()
  })

  it('supports pasted clipboard image with optional text and deletes persisted image files when deleting session', async () => {
    const { core, llmClient } = setupCore()
    const session = core.createSession({ title: 'SQL 笔试加面' })

    const record = await core.askQuestion({
      sessionId: session.id,
      questionText: '请帮忙优化这张图里的慢查询 SQL',
      imageDataUrl: TINY_PNG_DATA_URL,
      triggerType: 'screenshot'
    })

    expect(record.questionText).toBe('请帮忙优化这张图里的慢查询 SQL')
    expect(record.imagePath).toBeTruthy()
    const savedPath = record.imagePath!
    expect(existsSync(savedPath)).toBe(true)

    const userMsg = llmClient.streamRequests[0].messages.at(-1)
    expect(Array.isArray(userMsg?.content)).toBe(true)

    // Deleting the session cleans up persisted screenshot attachments
    core.deleteSession(session.id)
    expect(existsSync(savedPath)).toBe(false)

    core.close()
  })

  it('surfaces a friendly Chinese error when the model does not support vision without breaking subsequent text Q&A', async () => {
    const { core, llmClient } = setupCore()
    const session = core.createSession({ title: '后端综合面' })

    const qaEvents: QaStreamEvent[] = []
    core.onQaStreamEvent((e) => qaEvents.push(e))

    llmClient.nextError = new Error(
      '当前配置的模型不支持图片输入，请更换支持视觉的多模态模型（如 GPT-4o、Qwen-VL 等），或继续使用语音与文字提问'
    )

    await expect(
      core.askQuestion({
        sessionId: session.id,
        questionText: '请看图回答',
        imageDataUrl: TINY_PNG_DATA_URL,
        triggerType: 'screenshot'
      })
    ).rejects.toThrow(/不支持图片/)

    expect(qaEvents.some((e) => e.type === 'error' && e.message.includes('不支持图片'))).toBe(true)
    expect(core.getActiveQaStream()).toBeNull()
    expect(core.getSessionDetail(session.id)?.qaRecords).toHaveLength(0)

    // Subsequent text Q&A continues normally
    llmClient.nextError = null
    const textRecord = await core.askQuestion({
      sessionId: session.id,
      questionText: 'Redis 持久化机制 RDB 和 AOF 有什么区别？',
      triggerType: 'text'
    })

    expect(textRecord.sequenceNo).toBe(1)
    expect(core.getSessionDetail(session.id)?.qaRecords).toHaveLength(1)

    core.close()
  })

  it('exports structured review Markdown with job context, numbered Q&A, source badges, and optional transcript timeline', async () => {
    const { core, desktopHost, asrProvider } = setupCore()

    const resume = core.createResume({
      title: '张三-前端架构简历',
      content: '主导跨端桌面客户端架构重构，首屏渲染耗时下降 45%。'
    })
    const kbDoc = core.createKnowledgeDocument({
      title: '性能优化笔记',
      content: '通过虚拟列表和增量水合降低长列表渲染压力。'
    })

    const session = core.createSession({
      title: '某大厂 / 前端架构一面',
      position: '高级前端工程师',
      jd: '负责桌面客户端性能与稳定性建设',
      resumeId: resume.id,
      mountedKbIds: [kbDoc.id],
      captureMode: 'dual'
    })

    core.updateSettings({ transcribeMyVoice: true })
    await core.startAudioCapture(session.id)
    asrProvider.emitTranscript('system', {
      text: '请介绍一下你在客户端性能优化方面的实践',
      startMs: 5000,
      endMs: 9000,
      isFinal: true
    })
    asrProvider.emitTranscript('mic', {
      text: '我在上个项目里重点优化了渲染管线和首屏加载',
      startMs: 12000,
      endMs: 17000,
      isFinal: true
    })

    await core.askQuestion({
      sessionId: session.id,
      questionText: '客户端性能优化怎么做？',
      triggerType: 'text'
    })
    await core.askQuestion({
      sessionId: session.id,
      questionText: '请分析这张火焰图瓶颈',
      imageDataUrl: TINY_PNG_DATA_URL,
      triggerType: 'screenshot'
    })

    core.endSession(session.id)

    // Export without transcripts
    const resWithout = await core.exportSessionMarkdown({
      sessionId: session.id,
      includeTranscripts: false
    })
    expect(resWithout.canceled).toBe(false)
    expect(resWithout.filePath).toBe('C:\\exports\\interview-review.md')
    expect(desktopHost.savedMarkdownFiles).toHaveLength(1)

    const file1 = desktopHost.savedMarkdownFiles[0]
    expect(file1.defaultFileName).toMatch(/\.md$/)
    expect(file1.defaultFileName).not.toMatch(/[\\/:*?"<>|]/)
    expect(file1.content).toContain('# 某大厂 / 前端架构一面')
    expect(file1.content).toContain('高级前端工程师')
    expect(file1.content).toContain('负责桌面客户端性能与稳定性建设')
    expect(file1.content).toContain('### 第 1 题：客户端性能优化怎么做？')
    expect(file1.content).toContain('### 第 2 题：请分析这张火焰图瓶颈')
    expect(file1.content).toContain('简历：张三-前端架构简历')
    expect(file1.content).toContain('知识库：性能优化笔记')
    expect(file1.content).toContain('核心要点')
    expect(file1.content).toContain('展开详述')
    expect(file1.content).not.toContain('完整转写片段时间轴')

    // Export with transcripts
    const resWith = await core.exportSessionMarkdown({
      sessionId: session.id,
      includeTranscripts: true
    })
    expect(resWith.canceled).toBe(false)
    const file2 = desktopHost.savedMarkdownFiles[1]
    expect(file2.content).toContain('## 完整转写片段时间轴')
    expect(file2.content).toContain('[00:05]')
    expect(file2.content).toContain('面试官')
    expect(file2.content).toContain('请介绍一下你在客户端性能优化方面的实践')
    expect(file2.content).toContain('[00:12]')
    expect(file2.content).toContain('我')

    // Cancel save dialog returns canceled=true
    desktopHost.nextSaveMarkdownResult = { canceled: true }
    const resCanceled = await core.exportSessionMarkdown({
      sessionId: session.id,
      includeTranscripts: false
    })
    expect(resCanceled.canceled).toBe(true)

    core.close()
  })

  it('triggers screenshot Q&A via global Alt+S shortcut and emits notice when no active session exists', async () => {
    const { core, desktopHost } = setupCore()
    const notices: string[] = []
    core.onDesktopEvent((event) => {
      if (event.type === 'shortcutAction' && event.action === 'screenshotQa' && event.message) {
        notices.push(event.message)
      }
    })

    // Pressing Alt+S with no active session emits a friendly notice
    expect(desktopHost.simulateShortcutPress('Alt+S')).toBe(true)
    expect(notices.some((m) => m.includes('没有活跃'))).toBe(true)

    // With an active session, Alt+S transiently hides, captures, restores, and creates a screenshot Q&A record
    const session = core.createSession({ title: '快捷键截屏面' })
    core.setActiveSession(session.id)
    desktopHost.visibilityLog = []

    expect(desktopHost.simulateShortcutPress('Alt+S')).toBe(true)
    await new Promise((resolve) => setTimeout(resolve, 30))

    expect(desktopHost.visibilityLog).toEqual(['hide', 'capture(hidden=true)', 'show'])
    const detail = core.getSessionDetail(session.id)
    expect(detail?.qaRecords).toHaveLength(1)
    expect(detail?.qaRecords[0].triggerType).toBe('screenshot')
    expect(detail?.qaRecords[0].imagePath).toBeTruthy()

    core.close()
  })
})
