import { afterEach, expect, it, vi } from 'vitest'
import { DEFAULT_AUDIO_CAPTURE_STATUS, DEFAULT_DESKTOP_WINDOW_STATE } from '@shared/domain'
import { rendererAudioCapture } from '@renderer/lib/audio-capture'
import { useAppStore } from './use-app-store'

const state = useAppStore.getState
const interim = {
  type: 'interim', sessionId: 'new', channel: 'system', text: '识别中',
  speaker: 'interviewer', startMs: 0, endMs: 100
} as const
const final = {
  type: 'final', sessionId: 'new', channel: 'system',
  segment: { ...interim, id: 's', isFinal: true, createdAt: '2026-12-01', text: '原文' }
} as const
const detail = (id: string) => ({ session: { id }, transcriptSegments: [], qaRecords: [] })

afterEach(() => {
  useAppStore.setState(useAppStore.getInitialState(), true)
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('新请求开始后，旧请求的中止只标记旧答案，不打断新请求', () => {
  const send = state().handleQaStreamEvent
  const start = {
    type: 'start', requestId: 'first', sessionId: 'new', sequenceNo: 1,
    questionText: '问题', triggerType: 'silence', sourceBadges: [] as string[]
  } as const
  const delta = {
    type: 'delta', requestId: 'first', sessionId: 'new', delta: '答',
    rawAnswer: '答', briefAnswer: '答', detailedAnswer: ''
  } as const
  send(start)
  send(delta)
  send({ ...start, requestId: 'second', sequenceNo: 2 })
  send({ type: 'aborted', requestId: 'first', sessionId: 'new' })
  expect(state().streamingQa?.interrupted).toBe(true)
  send({ ...delta, requestId: 'second' })
  expect(state().streamingQa?.requestId).toBe('second')
})

it('打开面试会话时按到达顺序重放转写，旧会话消息不能覆盖或清除识别中文字', async () => {
  vi.stubGlobal('window', { interviewAssist: {
    getSessionDetail: async (id: string) => detail(id),
    setActiveSession: async (id: string) => ({ ...DEFAULT_DESKTOP_WINDOW_STATE, activeSessionId: id })
  } })
  await state().openSession('old')
  const opening = state().openSession('new')
  const send = state().handleTranscriptStreamEvent
  send(final)
  send({ type: 'segmentUpdated', sessionId: 'new', segmentId: 's', text: '纠偏' })
  send(interim)
  await opening
  expect(state().activeSessionDetail?.transcriptSegments).toMatchObject([{ text: '纠偏' }])
  send({ ...interim, sessionId: 'old', text: '过期' })
  send({ type: 'interimCleared', sessionId: 'old', channel: 'system' })
  send({ ...final, sessionId: 'old' })
  expect(state().interimTranscripts.system?.text).toBe('识别中')
})

const desktop = (activeSessionId: string | null) => ({ ...DEFAULT_DESKTOP_WINDOW_STATE, activeSessionId })

function mockBootstrap(search: string, id: string | null, getSessionDetail: (id: string) => Promise<ReturnType<typeof detail>>) {
  const initial = useAppStore.getInitialState()
  vi.stubGlobal('window', { location: { search }, interviewAssist: {
    getSettings: () => initial.settings,
    getDesktopWindowState: () => desktop(id),
    getLlmConfig: () => initial.llmConfig,
    getAsrConfig: () => initial.asrConfig,
    getVoiceprintProfile: () => initial.voiceprintProfile,
    getPhoneMicStatus: () => initial.phoneMicStatus,
    getAudioCaptureStatus: () => initial.audioCaptureStatus,
    getActiveQaStream: () => null,
    listSessions: () => [], listResumes: () => [], listKnowledgeDocuments: () => [],
    getSessionDetail
  } })
}

it('主窗口启动期间开始录音时，按最新录音状态加载详情并重放转写', async () => {
  mockBootstrap('', null, async (id) => detail(id))
  vi.spyOn(rendererAudioCapture, 'sync').mockResolvedValue(undefined)
  const boot = state().bootstrap()
  const send = state().handleTranscriptStreamEvent
  send({ type: 'status', status: { ...DEFAULT_AUDIO_CAPTURE_STATUS, active: true, sessionId: 'new' } })
  send(final)
  send(interim)
  await boot
  expect(state().activeSessionDetail?.transcriptSegments).toHaveLength(1)
  expect(state().interimTranscripts.system?.text).toBe('识别中')
})

it('悬浮窗口启动与切换面试会话期间保留转写，迟到的详情不能覆盖新会话', async () => {
  let resolveOld!: (value: ReturnType<typeof detail>) => void
  const old = new Promise<ReturnType<typeof detail>>((resolve) => { resolveOld = resolve })
  mockBootstrap('?window=floating', 'new', async (id) => id === 'old' ? old : detail(id))
  const boot = state().bootstrap()
  state().handleTranscriptStreamEvent(final)
  await boot
  expect(state().activeSessionDetail?.transcriptSegments).toHaveLength(1)
  const switchTo = (id: string) => state().handleDesktopEvent({ type: 'windowState', state: desktop(id) })
  switchTo('old')
  switchTo('latest')
  state().handleTranscriptStreamEvent({ ...interim, sessionId: 'latest' })
  await vi.waitFor(() => expect(state().interimTranscripts.system?.sessionId).toBe('latest'))
  resolveOld(detail('old'))
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(state().activeSessionDetail?.session.id).toBe('latest')
})

it('清空历史后移除对应会话的中断回答和临时转写，忽略其他会话的清空事件', async () => {
  vi.stubGlobal('window', { interviewAssist: {
    listSessions: async () => [],
    getSessionDetail: async (id: string) => detail(id),
    setActiveSession: async (id: string) => desktop(id)
  } })
  await state().openSession('new')
  state().handleTranscriptStreamEvent(final)
  state().handleTranscriptStreamEvent(interim)
  const send = state().handleQaStreamEvent
  const request = { sessionId: 'new', requestId: 'partial' }
  send({
    ...request, type: 'start', sequenceNo: 1, questionText: '问题',
    triggerType: 'silence', sourceBadges: []
  })
  send({ ...request, type: 'delta', delta: '答', rawAnswer: '答', briefAnswer: '答', detailedAnswer: '' })
  send({ ...request, type: 'aborted' })
  const cleared = (sessionId: string) =>
    state().handleDesktopEvent({ type: 'sessionChanged', sessionId, historyCleared: true })
  cleared('other')
  expect(state().streamingQa?.interrupted).toBe(true)
  expect(state().interimTranscripts.system?.text).toBe('识别中')
  expect(state().activeSessionDetail?.transcriptSegments).toHaveLength(1)
  cleared('new')
  expect(state().streamingQa).toBeNull()
  expect(state().interimTranscripts).toEqual({})
  await vi.waitFor(() => expect(state().activeSessionDetail?.transcriptSegments).toHaveLength(0))
})
