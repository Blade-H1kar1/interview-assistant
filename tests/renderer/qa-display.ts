import { app, BrowserWindow, ipcMain } from 'electron'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { strict as assert } from 'node:assert'
import {
  DEFAULT_APP_SETTINGS, DEFAULT_ASR_CONFIG, DEFAULT_AUDIO_CAPTURE_STATUS,
  DEFAULT_DESKTOP_WINDOW_STATE, DEFAULT_LLM_CONFIG, DEFAULT_PHONE_MIC_STATUS,
  DEFAULT_VOICEPRINT_PROFILE_SUMMARY, type QaStreamEvent, type StreamingQaSnapshot
} from '../../src/shared/domain'
import { IPC_CHANNELS as ipc } from '../../src/shared/ipc'

app.setPath('userData', mkdtempSync(join(tmpdir(), 'qa-display-')))
const sessionId = 'test'
const session = {
  id: sessionId, title: '合成面试', position: '', jd: '', status: 'active',
  mountedKbIds: [], hotwords: [], captureMode: 'dual', qaCount: 1
}
const question = {
  sessionId, sequenceNo: 2, questionText: '为什么？', triggerType: 'silence' as const,
  sourceBadges: []
}
const body = (text: string) => ({ rawAnswer: text, briefAnswer: text, detailedAnswer: '' })
const saved = {
  ...question, ...body('已保存的答案。'), id: 'first', sequenceNo: 1,
  questionText: '上一题', imagePath: null, createdAt: new Date().toISOString()
}
let snapshot: StreamingQaSnapshot | null = null
const fixtures = {
  [ipc.SETTINGS_GET]: { ...DEFAULT_APP_SETTINGS, floatingShowLiveTranscript: true },
  [ipc.DESKTOP_GET_STATE]: { ...DEFAULT_DESKTOP_WINDOW_STATE, activeSessionId: sessionId },
  [ipc.LLM_CONFIG_GET]: DEFAULT_LLM_CONFIG,
  [ipc.ASR_CONFIG_GET]: DEFAULT_ASR_CONFIG,
  [ipc.VOICEPRINT_GET_PROFILE]: DEFAULT_VOICEPRINT_PROFILE_SUMMARY,
  [ipc.PHONE_MIC_GET_STATUS]: DEFAULT_PHONE_MIC_STATUS,
  [ipc.AUDIO_GET_STATUS]: { ...DEFAULT_AUDIO_CAPTURE_STATUS, active: true, sessionId },
  [ipc.SESSIONS_LIST]: [session],
  [ipc.RESUMES_LIST]: [],
  [ipc.KB_DOCS_LIST]: []
}
for (const [channel, value] of Object.entries(fixtures)) ipcMain.handle(channel, () => value)
ipcMain.handle(ipc.QA_GET_ACTIVE_STREAM, () => snapshot)
ipcMain.handle(ipc.SESSIONS_GET, ({ sender }) => {
  sender.send(ipc.TRANSCRIPT_STREAM_EVENT, {
    type: 'final', sessionId, channel: 'system',
    segment: {
      id: 'live', sessionId, text: '启动期间的转写', speaker: 'interviewer',
      startMs: 0, endMs: 500, isFinal: true, createdAt: saved.createdAt
    }
  })
  return { session, qaRecords: [saved], transcriptSegments: [] }
})

async function readAnswer(win: BrowserWindow): Promise<string> {
  return win.webContents.executeJavaScript(`
    new Promise(resolve => {
      const read = () => Array.from(document.querySelectorAll('.qa-markdown'), el => el.innerText).join('')
      requestAnimationFrame(() => requestAnimationFrame(() => resolve(read())))
    })
  `)
}

async function openView(mode: string, expected: string): Promise<BrowserWindow> {
  const win = new BrowserWindow({
    width: mode === 'main' ? 1280 : 500, height: 800, show: false,
    webPreferences: {
      preload: resolve('out/preload/index.js'), backgroundThrottling: false, offscreen: true
    }
  })
  await win.loadFile(resolve('out/renderer/index.html'), { query: { window: mode } })
  for (let i = 0; i < 60; i++) {
    if ((await readAnswer(win)) !== expected) continue
    assert.ok(await win.webContents.executeJavaScript("document.body.innerText.includes('启动期间的转写')"), mode)
    return win
  }
  throw new Error(`${mode} 启动后未显示预期正文`)
}

async function replay(): Promise<void> {
  const windows = [await openView('main', saved.rawAnswer), await openView('floating', saved.rawAnswer)]
  let expected = saved.rawAnswer
  async function send(event: QaStreamEvent): Promise<void> {
    await Promise.all(windows.map(async (win, index) => {
      win.webContents.send(ipc.QA_STREAM_EVENT, event)
      assert.equal(await readAnswer(win), expected, `${index} ${event.type} ${event.requestId}`)
    }))
  }
  for (const type of ['skipped', 'aborted', 'error'] as const) {
    const requestId = type
    await send({ type: 'checking', sessionId, requestId })
    await send({ type: 'start', requestId, ...question })
    await send({ type: 'delta', requestId, sessionId, delta: ' ', ...body(' ') })
    await send(type === 'error'
      ? { type, requestId, sessionId, message: '测试失败' }
      : { type, requestId, sessionId })
  }
  await send({ type: 'start', ...question, requestId: 'partial' })
  expected = '仍在阅读的答案。'
  await send({ type: 'delta', sessionId, requestId: 'partial', delta: expected, ...body(expected) })
  await send({ type: 'start', ...question, requestId: 'next' })
  await send({ type: 'aborted', sessionId, requestId: 'partial' })
  for (const win of windows) {
    assert.equal(await win.webContents.executeJavaScript("document.body.innerText.includes('生成中')"), false)
  }
  await send({ type: 'aborted', sessionId, requestId: 'next' })
  snapshot = { ...question, requestId: 'partial', ...body(expected), interrupted: true }
  windows[1].destroy()
  windows[1] = await openView('floating', expected)
  await send({ type: 'checking', sessionId, requestId: 'skip' })
  await send({ type: 'skipped', sessionId, requestId: 'skip' })
  const samples: number[] = []
  for (let i = 0; i < 20; i++) {
    const requestId = `new-${i}`
    const next = { ...question, sequenceNo: i + 2 }
    await send({ type: 'start', ...next, requestId })
    expected = `新答案第 ${i + 1} 句。`
    const start = performance.now()
    await send({ type: 'delta', sessionId, requestId, delta: expected, ...body(expected) })
    samples.push(performance.now() - start)
    if (i === 0) {
      await send({ type: 'error', sessionId, requestId: 'partial', message: '过期错误' })
      await send({ type: 'aborted', sessionId, requestId: 'partial' })
      await send({ type: 'done', sessionId, requestId: 'partial', record: saved })
    }
    const record = { ...saved, ...next, id: requestId, ...body(expected) }
    await send({ type: 'done', sessionId, requestId, record })
  }
  samples.sort((a, b) => a - b)
  console.log('双窗口 IPC 至两帧后 DOM 校验（毫秒）', JSON.stringify(samples))
}

app.whenReady().then(replay).then(() => app.exit(0), (error) => {
  console.error(error)
  app.exit(1)
})
