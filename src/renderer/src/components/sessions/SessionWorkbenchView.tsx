import * as React from 'react'
import {
  Activity,
  ArrowLeft,
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Eye,
  EyeOff,
  Headphones,
  Image as ImageIcon,
  Loader2,
  Mic,
  MicOff,
  PictureInPicture2,
  Pin,
  RefreshCw,
  Scan,
  Send,
  Settings,
  SlidersHorizontal,
  Smartphone,
  Square,
  Trash2,
  Volume2,
  X,
  Zap
} from 'lucide-react'
import {
  formatTimestampMs,
  isAsrConfigReady,
  isLlmConfigReady,
  isMicTranscriptionRequired,
  isPhoneMicDeviceId,
  PHONE_MIC_DEVICE_ID,
  SPEAKER_LABEL,
  type AppSettings,
  type AskQuestionInput,
  type AsrConfigSummary,
  type AudioCaptureStatus,
  type AudioChannel,
  type CaptureMode,
  type ExportSessionMarkdownInput,
  type ExportSessionMarkdownResult,
  type InterviewSessionDetail,
  type KnowledgeDocument,
  type LlmConfigSummary,
  type ManualSpeaker,
  type Resume,
  type Speaker,
  type UpdateInterviewSessionInput
} from '@shared/domain'
import {
  selectQaDisplay,
  useAppStore,
  type AsrErrorState,
  type AsrReconnectNotice,
  type InterimTranscriptState,
  type StreamingQaState
} from '@renderer/store/use-app-store'
import {
  runAudioSelfCheck,
  type AudioLevels,
  type AudioSelfCheckChannelResult,
  type AudioSelfCheckResult
} from '@renderer/lib/audio-capture'
import { AnswerPreferencesDialog } from '@renderer/components/qa/AnswerPreferencesDialog'
import { MarkdownContent } from '@renderer/components/qa/MarkdownContent'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  AlertDialogTrigger
} from '@renderer/components/ui/alert-dialog'
import { Badge } from '@renderer/components/ui/badge'
import { Button } from '@renderer/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@renderer/components/ui/popover'
import { Switch } from '@renderer/components/ui/switch'
import { Textarea } from '@renderer/components/ui/textarea'
import { SimpleTooltip } from '@renderer/components/ui/tooltip'
import { cn } from '@renderer/lib/cn'
import { MarkdownExportPopover } from './MarkdownExportPopover'

function ClearHistoryButton({
  detail,
  interrupted,
  disabledReason
}: {
  detail: InterviewSessionDetail
  interrupted: boolean
  disabledReason: string
}): React.JSX.Element {
  const clearHistory = useAppStore((state) => state.clearSessionHistory)
  const { session, qaRecords, transcriptSegments } = detail
  const empty = !qaRecords.length && !transcriptSegments.length && !interrupted
  const disabled = Boolean(disabledReason) || empty
  const hint = disabledReason || (empty ? '暂无历史记录' : '清空本次面试会话的问答记录和转写片段')
  return (
    <AlertDialog>
      <SimpleTooltip label={hint}>
        <span className="inline-flex">
          <AlertDialogTrigger asChild>
            <Button
              variant="ghost"
              size="sm"
              disabled={disabled}
              className="enabled:hover:bg-[var(--danger-soft)] enabled:hover:text-[var(--danger)]"
            >
              <Trash2 className="h-3.5 w-3.5" />
              清空历史
            </Button>
          </AlertDialogTrigger>
        </span>
      </SimpleTooltip>
      <AlertDialogContent>
        <AlertDialogTitle>清空历史记录</AlertDialogTitle>
        <AlertDialogDescription className="break-words">
          确定清空「{session.title}」中的 {qaRecords.length} 条问答记录及关联图片、
          {transcriptSegments.length} 条转写片段吗？{interrupted && '未完成的回答也会清除。'}
          保留面试会话、岗位上下文、简历、知识库和热词。此操作无法撤销。
        </AlertDialogDescription>
        <div className="mt-5 flex justify-end gap-2">
          <AlertDialogCancel asChild>
            <Button variant="secondary" size="sm">取消</Button>
          </AlertDialogCancel>
          <AlertDialogAction asChild>
            <Button
              variant="danger"
              size="sm"
              disabled={disabled}
              onClick={() => void clearHistory(session.id, qaRecords.length, transcriptSegments.length)}
            >
              确认清空
            </Button>
          </AlertDialogAction>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  )
}

interface SessionWorkbenchViewProps {
  detail: InterviewSessionDetail
  resumes: Resume[]
  knowledgeDocuments: KnowledgeDocument[]
  settings: AppSettings
  llmConfig: LlmConfigSummary
  asrConfig: AsrConfigSummary
  audioCaptureStatus: AudioCaptureStatus
  audioLevels: AudioLevels
  asrReconnectNotice: AsrReconnectNotice | null
  asrError: AsrErrorState | null
  interimTranscripts: Partial<Record<AudioChannel, InterimTranscriptState>>
  streamingQa: StreamingQaState | null
  qaCheckingSessionId: string | null
  busy: boolean
  onBack: () => void
  onOpenSettings: () => void
  onUpdateSettings: (patch: Partial<AppSettings>) => Promise<void>
  onUpdateSession: (id: string, input: UpdateInterviewSessionInput) => Promise<void>
  onAskQuestion: (input: AskQuestionInput) => Promise<void>
  onQuickAnswer: (sessionId: string) => Promise<void>
  onDeleteQaRecord: (sessionId: string, qaRecordId: string) => Promise<void>
  onDeleteTranscriptSegment: (sessionId: string, segmentId: string) => Promise<void>
  onUpdateTranscriptSegmentSpeaker: (
    sessionId: string,
    segmentId: string,
    speaker: ManualSpeaker
  ) => Promise<void>
  onTriggerScreenshotQa: (sessionId?: string) => Promise<void>
  onExportSessionMarkdown: (
    input: ExportSessionMarkdownInput
  ) => Promise<ExportSessionMarkdownResult | null>
  onEnterFloatingMode: (sessionId: string) => Promise<void>
  onStartAudioCapture: (sessionId: string) => Promise<void>
  onStopAudioCapture: () => Promise<void>
  onClearAsrError: () => void
}

const SPEAKER_BADGE_CLASS: Record<Speaker, string> = {
  interviewer: 'bg-[var(--accent-soft)] text-[var(--accent)]',
  me: 'bg-[var(--status-active-bg)] text-[var(--status-active-text)]',
  unknown: 'bg-[var(--bg-subtle)] text-[var(--text-secondary)]'
}

function nextManualSpeaker(current: Speaker): ManualSpeaker {
  return current === 'interviewer' ? 'me' : 'interviewer'
}

const WORKBENCH_WIDTHS_STORAGE_KEY = 'interview-assist:workbench-column-widths'
const LEFT_COL_DEFAULT = 224
const LEFT_COL_MIN = 160
const LEFT_COL_MAX = 420
const RIGHT_COL_DEFAULT = 320
const RIGHT_COL_MIN = 240
const RIGHT_COL_MAX = 520
const CENTER_COL_MIN = 360

interface WorkbenchColumnWidths {
  left: number
  right: number
}

function clampNumber(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

function loadStoredColumnWidths(): WorkbenchColumnWidths {
  if (typeof window === 'undefined') {
    return { left: LEFT_COL_DEFAULT, right: RIGHT_COL_DEFAULT }
  }
  try {
    const raw = window.localStorage.getItem(WORKBENCH_WIDTHS_STORAGE_KEY)
    if (!raw) return { left: LEFT_COL_DEFAULT, right: RIGHT_COL_DEFAULT }
    const parsed = JSON.parse(raw) as Partial<WorkbenchColumnWidths>
    return {
      left:
        typeof parsed.left === 'number' && Number.isFinite(parsed.left)
          ? clampNumber(Math.round(parsed.left), LEFT_COL_MIN, LEFT_COL_MAX)
          : LEFT_COL_DEFAULT,
      right:
        typeof parsed.right === 'number' && Number.isFinite(parsed.right)
          ? clampNumber(Math.round(parsed.right), RIGHT_COL_MIN, RIGHT_COL_MAX)
          : RIGHT_COL_DEFAULT
    }
  } catch {
    return { left: LEFT_COL_DEFAULT, right: RIGHT_COL_DEFAULT }
  }
}

function saveColumnWidths(widths: WorkbenchColumnWidths): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(WORKBENCH_WIDTHS_STORAGE_KEY, JSON.stringify(widths))
  } catch {
    // Ignore storage quota or private-mode restrictions
  }
}

const MIC_ERROR_PATTERN =
  /麦克风|Requested device not found|NotFoundError|NotAllowedError|audioinput/i

function renderSelfCheckBadge(result?: AudioSelfCheckChannelResult): React.JSX.Element | null {
  if (!result) return null
  if (result.status === 'detected') {
    return <Badge tone="active">{result.message}</Badge>
  }
  if (result.status === 'error') {
    return <Badge tone="danger">采集异常</Badge>
  }
  return <Badge tone="neutral">{result.message}</Badge>
}

export function SessionWorkbenchView({
  detail,
  settings,
  llmConfig,
  asrConfig,
  audioCaptureStatus,
  audioLevels,
  asrReconnectNotice,
  asrError,
  interimTranscripts,
  streamingQa,
  qaCheckingSessionId,
  busy,
  onBack,
  onOpenSettings,
  onUpdateSettings,
  onUpdateSession,
  onAskQuestion,
  onQuickAnswer,
  onDeleteQaRecord,
  onDeleteTranscriptSegment,
  onUpdateTranscriptSegmentSpeaker,
  onTriggerScreenshotQa,
  onExportSessionMarkdown,
  onEnterFloatingMode,
  onStartAudioCapture,
  onStopAudioCapture,
  onClearAsrError
}: SessionWorkbenchViewProps): React.JSX.Element {
  const { session, transcriptSegments } = detail
  const { qaRecords, activeStreaming } = selectQaDisplay(detail, streamingQa)
  const phoneMicStatus = useAppStore((s) => s.phoneMicStatus)
  const setPhoneMicDialogOpen = useAppStore((s) => s.setPhoneMicDialogOpen)
  const isPhoneMicSelected = isPhoneMicDeviceId(settings.micDeviceId)
  const isPhoneMicStreaming =
    isPhoneMicSelected && phoneMicStatus.clientStreaming && !phoneMicStatus.clientMuted
  const [prefsOpen, setPrefsOpen] = React.useState(false)
  const [selfCheckOpen, setSelfCheckOpen] = React.useState(false)
  const [selfChecking, setSelfChecking] = React.useState(false)
  const [selfCheckLevels, setSelfCheckLevels] = React.useState<AudioLevels>({ system: 0, mic: 0 })
  const [selfCheckResult, setSelfCheckResult] = React.useState<AudioSelfCheckResult | null>(null)
  const selfCheckAbortRef = React.useRef<AbortController | null>(null)
  const [questionInput, setQuestionInput] = React.useState('')
  const [pastedImageDataUrl, setPastedImageDataUrl] = React.useState<string | null>(null)
  const [capturingScreenshot, setCapturingScreenshot] = React.useState(false)
  const [currentRecordImageUrl, setCurrentRecordImageUrl] = React.useState<string | null>(null)
  const [selectedIndex, setSelectedIndex] = React.useState(Math.max(0, qaRecords.length - 1))
  const [togglingCapture, setTogglingCapture] = React.useState(false)
  const [copiedSegmentId, setCopiedSegmentId] = React.useState<string | null>(null)
  const [columnWidths, setColumnWidths] = React.useState<WorkbenchColumnWidths>(() =>
    loadStoredColumnWidths()
  )
  const [resizingSide, setResizingSide] = React.useState<'left' | 'right' | null>(null)
  const workbenchBodyRef = React.useRef<HTMLDivElement | null>(null)
  const columnWidthsRef = React.useRef(columnWidths)
  columnWidthsRef.current = columnWidths
  const answerScrollRef = React.useRef<HTMLDivElement | null>(null)
  const transcriptScrollRef = React.useRef<HTMLDivElement | null>(null)
  const questionListScrollRef = React.useRef<HTMLDivElement | null>(null)
  const stickToBottomRef = React.useRef(true)
  const prevQaCountRef = React.useRef(qaRecords.length)
  const prevSessionIdRef = React.useRef(session.id)

  const isCheckingQa = Boolean(qaCheckingSessionId === session.id && !activeStreaming)
  const llmReady = isLlmConfigReady(llmConfig)
  const asrReady = isAsrConfigReady(asrConfig)
  const isCapturingThisSession =
    audioCaptureStatus.active && audioCaptureStatus.sessionId === session.id
  const clearDisabledReason = isCapturingThisSession || togglingCapture
    ? '请先停止实时转写，再清空历史'
    : busy || isCheckingQa || activeStreaming || capturingScreenshot
      ? '请等待当前操作完成'
      : ''
  const activeReconnectNotice =
    asrReconnectNotice && asrReconnectNotice.sessionId === session.id ? asrReconnectNotice : null
  const activeAsrError =
    asrError && (asrError.sessionId === null || asrError.sessionId === session.id)
      ? asrError
      : null
  const showMicLiveBar =
    session.captureMode === 'mic' || isMicTranscriptionRequired(settings)

  React.useEffect(() => {
    return () => {
      selfCheckAbortRef.current?.abort()
    }
  }, [])

  React.useEffect(() => {
    if (isCapturingThisSession && selfChecking) {
      selfCheckAbortRef.current?.abort()
    }
  }, [isCapturingThisSession, selfChecking])

  async function handleToggleSelfCheck(): Promise<void> {
    if (selfChecking) {
      selfCheckAbortRef.current?.abort()
      return
    }
    const controller = new AbortController()
    selfCheckAbortRef.current = controller
    setSelfChecking(true)
    setSelfCheckResult(null)
    setSelfCheckLevels({ system: 0, mic: 0 })
    try {
      const result = await runAudioSelfCheck({
        captureMode: session.captureMode,
        micDeviceId: settings.micDeviceId,
        durationMs: 3000,
        signal: controller.signal,
        onLevel: setSelfCheckLevels
      })
      setSelfCheckResult(result)
    } finally {
      if (selfCheckAbortRef.current === controller) {
        selfCheckAbortRef.current = null
      }
      setSelfChecking(false)
      setSelfCheckLevels({ system: 0, mic: 0 })
    }
  }
  const activeInterims = Object.values(interimTranscripts).filter(
    (item): item is InterimTranscriptState => Boolean(item && item.sessionId === session.id)
  )
  const totalCount = qaRecords.length + (activeStreaming ? 1 : 0)

  // Auto-scroll right transcript timeline on new final/interim items
  React.useEffect(() => {
    const el = transcriptScrollRef.current
    if (!el) return
    el.scrollTop = el.scrollHeight
  }, [transcriptSegments.length, activeInterims.map((i) => i.text).join('|')])

  // Keep selectedIndex smooth: jump to newest when session switches or a new Q&A arrives;
  // clamp to adjacent valid item when records are deleted.
  React.useLayoutEffect(() => {
    const sessionChanged = prevSessionIdRef.current !== session.id
    const countIncreased = qaRecords.length > prevQaCountRef.current

    if (sessionChanged || countIncreased) {
      setSelectedIndex(Math.max(0, qaRecords.length - 1))
    } else {
      setSelectedIndex((prev) => Math.max(0, Math.min(prev, qaRecords.length - 1)))
    }

    prevSessionIdRef.current = session.id
    prevQaCountRef.current = qaRecords.length
  }, [session.id, qaRecords.length])

  // Auto-scroll left question list when new item or streaming placeholder appears
  React.useEffect(() => {
    const el = questionListScrollRef.current
    if (!el) return
    el.scrollTop = el.scrollHeight
  }, [qaRecords.length, Boolean(activeStreaming)])

  // Follow live streaming output cleanly without teleprompter hijacking
  React.useEffect(() => {
    if (!activeStreaming) return
    const container = answerScrollRef.current
    if (!container || !stickToBottomRef.current) return
    container.scrollTop = container.scrollHeight
  }, [activeStreaming?.rawAnswer])

  function startResize(side: 'left' | 'right', event: React.PointerEvent<HTMLDivElement>): void {
    event.preventDefault()
    const startX = event.clientX
    const startWidths = columnWidthsRef.current
    const containerWidth = workbenchBodyRef.current?.clientWidth ?? 0
    const zoomScale = settings.uiFontScale || 1

    setResizingSide(side)
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'

    const handlePointerMove = (moveEvent: PointerEvent): void => {
      const deltaX = (moveEvent.clientX - startX) / zoomScale
      if (side === 'left') {
        const maxAllowed =
          containerWidth > 0
            ? Math.min(LEFT_COL_MAX, Math.max(LEFT_COL_MIN, containerWidth - startWidths.right - CENTER_COL_MIN))
            : LEFT_COL_MAX
        const nextLeft = clampNumber(Math.round(startWidths.left + deltaX), LEFT_COL_MIN, maxAllowed)
        setColumnWidths((prev) => (prev.left === nextLeft ? prev : { ...prev, left: nextLeft }))
      } else {
        const maxAllowed =
          containerWidth > 0
            ? Math.min(RIGHT_COL_MAX, Math.max(RIGHT_COL_MIN, containerWidth - startWidths.left - CENTER_COL_MIN))
            : RIGHT_COL_MAX
        const nextRight = clampNumber(Math.round(startWidths.right - deltaX), RIGHT_COL_MIN, maxAllowed)
        setColumnWidths((prev) => (prev.right === nextRight ? prev : { ...prev, right: nextRight }))
      }
    }

    const handlePointerUp = (): void => {
      window.removeEventListener('pointermove', handlePointerMove)
      window.removeEventListener('pointerup', handlePointerUp)
      window.removeEventListener('pointercancel', handlePointerUp)
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
      setResizingSide(null)
      saveColumnWidths(columnWidthsRef.current)
    }

    window.addEventListener('pointermove', handlePointerMove)
    window.addEventListener('pointerup', handlePointerUp)
    window.addEventListener('pointercancel', handlePointerUp)
  }

  function resetColumnWidth(side: 'left' | 'right'): void {
    const next: WorkbenchColumnWidths =
      side === 'left'
        ? { ...columnWidthsRef.current, left: LEFT_COL_DEFAULT }
        : { ...columnWidthsRef.current, right: RIGHT_COL_DEFAULT }
    setColumnWidths(next)
    saveColumnWidths(next)
  }

  // Keep left/right widths bounded when the outer window is resized narrower
  React.useEffect(() => {
    const container = workbenchBodyRef.current
    if (!container || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width ?? container.clientWidth
      if (!width || width <= 0) return
      setColumnWidths((prev) => {
        const overflow = prev.left + prev.right + CENTER_COL_MIN - width
        if (overflow <= 0) return prev
        const nextRight = clampNumber(
          Math.round(prev.right - overflow),
          RIGHT_COL_MIN,
          RIGHT_COL_MAX
        )
        const remainingOverflow = prev.left + nextRight + CENTER_COL_MIN - width
        const nextLeft =
          remainingOverflow > 0
            ? clampNumber(Math.round(prev.left - remainingOverflow), LEFT_COL_MIN, LEFT_COL_MAX)
            : prev.left
        if (nextLeft === prev.left && nextRight === prev.right) return prev
        return { left: nextLeft, right: nextRight }
      })
    })
    observer.observe(container)
    return () => observer.disconnect()
  }, [])

  async function handleToggleCapture(): Promise<void> {
    setTogglingCapture(true)
    try {
      if (isCapturingThisSession) {
        await onStopAudioCapture()
      } else {
        await onStartAudioCapture(session.id)
      }
    } finally {
      setTogglingCapture(false)
    }
  }

  async function handleToggleCaptureMode(): Promise<void> {
    const nextMode: CaptureMode = session.captureMode === 'dual' ? 'mic' : 'dual'
    await onUpdateSession(session.id, { captureMode: nextMode })
  }

  function handleAnswerScroll(): void {
    const container = answerScrollRef.current
    if (!container) return
    const distanceToBottom = container.scrollHeight - container.scrollTop - container.clientHeight
    stickToBottomRef.current = distanceToBottom < 80
  }

  async function handleSendQuestion(): Promise<void> {
    const trimmed = questionInput.trim()
    const attachedImage = pastedImageDataUrl
    if ((!trimmed && !attachedImage) || activeStreaming) return
    stickToBottomRef.current = true
    setQuestionInput('')
    setPastedImageDataUrl(null)
    try {
      await onAskQuestion({
        sessionId: session.id,
        questionText: trimmed,
        imageDataUrl: attachedImage ?? undefined,
        triggerType: attachedImage ? 'screenshot' : 'text'
      })
    } catch {
      setQuestionInput(trimmed)
      setPastedImageDataUrl(attachedImage)
    }
  }

  function handleInputPaste(event: React.ClipboardEvent<HTMLTextAreaElement>): void {
    if (Boolean(activeStreaming)) return
    const items = event.clipboardData?.items
    if (!items) return
    for (const item of Array.from(items)) {
      if (item.type.startsWith('image/')) {
        const blob = item.getAsFile()
        if (!blob) continue
        event.preventDefault()
        const reader = new FileReader()
        reader.onload = () => {
          if (typeof reader.result === 'string') {
            setPastedImageDataUrl(reader.result)
          }
        }
        reader.readAsDataURL(blob)
        return
      }
    }
  }

  async function handleScreenshotQaClick(): Promise<void> {
    if (!llmReady || activeStreaming || capturingScreenshot) return
    stickToBottomRef.current = true
    setCapturingScreenshot(true)
    try {
      await onTriggerScreenshotQa(session.id)
    } finally {
      setCapturingScreenshot(false)
    }
  }

  function handleInputKeyDown(event: React.KeyboardEvent<HTMLTextAreaElement>): void {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      void handleSendQuestion()
    }
  }

  async function handleQuickAnswerSegment(segmentId: string, text: string): Promise<void> {
    if (!llmReady || activeStreaming || !text.trim()) return
    stickToBottomRef.current = true
    await onAskQuestion({
      sessionId: session.id,
      questionText: text.trim(),
      triggerType: 'manual',
      segmentId
    })
  }

  async function handleManualQuickAnswer(): Promise<void> {
    if (!llmReady || activeStreaming) return
    stickToBottomRef.current = true
    await onQuickAnswer(session.id)
  }

  async function handleCopySegment(segmentId: string, text: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text)
      setCopiedSegmentId(segmentId)
      window.setTimeout(() => {
        setCopiedSegmentId((current) => (current === segmentId ? null : current))
      }, 1500)
    } catch {
      // Clipboard API may be unavailable in restricted contexts
    }
  }

  const showingStreaming = Boolean(activeStreaming)
  const safeSelectedIndex =
    qaRecords.length > 0 ? Math.max(0, Math.min(selectedIndex, qaRecords.length - 1)) : 0
  const displayQa = activeStreaming ?? qaRecords[safeSelectedIndex]
  const currentRecord = displayQa && 'id' in displayQa ? displayQa : null

  React.useEffect(() => {
    const imagePath = currentRecord?.imagePath ?? null
    if (!imagePath || !window.interviewAssist?.readQaImageDataUrl) {
      setCurrentRecordImageUrl(null)
      return
    }
    let cancelled = false
    void window.interviewAssist.readQaImageDataUrl(imagePath).then((url) => {
      if (!cancelled) {
        setCurrentRecordImageUrl(url)
      }
    })
    return () => {
      cancelled = true
    }
  }, [currentRecord?.id, currentRecord?.imagePath])

  return (
    <div className="flex h-full flex-col overflow-hidden">
      {/* Compact Single-Row Workbench Header */}
      <header className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-4">
        <div className="flex min-w-0 items-center gap-2">
          <Button variant="ghost" size="sm" onClick={onBack} className="shrink-0 px-2">
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>返回</span>
          </Button>
          <div className="h-4 w-px shrink-0 bg-[var(--border-subtle)]" />
          <div className="flex min-w-0 items-center gap-2">
            <h1 className="truncate text-[13px] font-semibold tracking-tight text-[var(--text-primary)]">
              {session.title}
            </h1>
            <SimpleTooltip label="切换双路模式 / 单麦模式">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleToggleCaptureMode()}
                className="inline-flex h-5 shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2 text-[11px] font-medium text-[var(--text-secondary)] transition-colors duration-[120ms] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] disabled:opacity-45 cursor-pointer"
              >
                {session.captureMode === 'dual' ? (
                  <Headphones className="h-3 w-3" />
                ) : (
                  <Mic className="h-3 w-3" />
                )}
                <span>{session.captureMode === 'dual' ? '双路模式' : '单麦模式'}</span>
              </button>
            </SimpleTooltip>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <SimpleTooltip
            label={!asrReady && !isCapturingThisSession ? '请先在设置中配置语音识别' : isCapturingThisSession ? '停止实时转写' : '启动实时转写'}
          >
            <Button
              variant={isCapturingThisSession ? 'secondary' : 'primary'}
              size="sm"
              disabled={togglingCapture || (!asrReady && !isCapturingThisSession)}
              onClick={() => void handleToggleCapture()}
              className="mr-1"
            >
              {togglingCapture ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : isCapturingThisSession ? (
                <MicOff className="h-3.5 w-3.5 text-[var(--danger)]" />
              ) : (
                <Mic className="h-3.5 w-3.5" />
              )}
              <span>{isCapturingThisSession ? '停止监听' : '开始监听'}</span>
            </Button>
          </SimpleTooltip>

          <SimpleTooltip
            label={!llmReady ? '请先在设置中配置大模型' : '隐藏本窗并截屏提问'}
            shortcut={llmReady ? settings.shortcuts.screenshotQa || undefined : undefined}
          >
            <Button
              variant="ghost"
              size="sm"
              disabled={!llmReady || Boolean(activeStreaming) || capturingScreenshot}
              onClick={() => void handleScreenshotQaClick()}
            >
              {capturingScreenshot ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--accent)]" />
              ) : (
                <Scan className="h-3.5 w-3.5" />
              )}
              <span>截屏提问</span>
            </Button>
          </SimpleTooltip>

          <SimpleTooltip
            label="基于最新未答转写片段立即解答"
            shortcut={settings.shortcuts.quickAnswer || undefined}
          >
            <Button
              variant="ghost"
              size="sm"
              disabled={
                !llmReady ||
                Boolean(activeStreaming) ||
                (transcriptSegments.length === 0 && activeInterims.length === 0)
              }
              onClick={() => void handleManualQuickAnswer()}
            >
              <Zap className="h-3.5 w-3.5" />
              <span>手动快答</span>
            </Button>
          </SimpleTooltip>

          <SimpleTooltip
            label="切换悬浮模式"
            shortcut={settings.shortcuts.toggleFloating || undefined}
          >
            <Button
              variant="ghost"
              size="sm"
              onClick={() => void onEnterFloatingMode(session.id)}
            >
              <PictureInPicture2 className="h-3.5 w-3.5" />
              <span>悬浮模式</span>
            </Button>
          </SimpleTooltip>

          <div className="mx-1 h-4 w-px bg-[var(--border-subtle)]" />

          <SimpleTooltip label="答题设置">
            <Button
              variant="ghost"
              size="icon"
              aria-label="答题设置"
              onClick={() => setPrefsOpen(true)}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
            </Button>
          </SimpleTooltip>

          <SimpleTooltip
            label={
              settings.contentProtectionEnabled ? '共享屏幕隐身：已开启' : '共享屏幕隐身：已关闭'
            }
          >
            <Button
              variant="ghost"
              size="icon"
              aria-label="切换共享屏幕隐身"
              aria-pressed={settings.contentProtectionEnabled}
              onClick={() =>
                void onUpdateSettings({
                  contentProtectionEnabled: !settings.contentProtectionEnabled
                })
              }
              className={cn(
                settings.contentProtectionEnabled &&
                  'bg-[var(--accent-soft)] text-[var(--accent)] hover:bg-[var(--accent-soft)] hover:text-[var(--accent)]'
              )}
            >
              {settings.contentProtectionEnabled ? (
                <EyeOff className="h-3.5 w-3.5" />
              ) : (
                <Eye className="h-3.5 w-3.5" />
              )}
            </Button>
          </SimpleTooltip>

          <SimpleTooltip label={settings.alwaysOnTop ? '窗口置顶：已开启' : '窗口置顶：已关闭'}>
            <Button
              variant="ghost"
              size="icon"
              aria-label="切换窗口置顶"
              aria-pressed={settings.alwaysOnTop}
              onClick={() => void onUpdateSettings({ alwaysOnTop: !settings.alwaysOnTop })}
              className={cn(
                settings.alwaysOnTop &&
                  'bg-[var(--accent-soft)] text-[var(--accent)] hover:bg-[var(--accent-soft)] hover:text-[var(--accent)]'
              )}
            >
              <Pin className="h-3.5 w-3.5" />
            </Button>
          </SimpleTooltip>

          <MarkdownExportPopover
            sessionId={session.id}
            disabled={busy}
            iconOnly
            onExport={onExportSessionMarkdown}
          />
          {/* A change to the session or counts closes an open confirmation. */}
          <ClearHistoryButton
            key={[session.id, detail.qaRecords.length, transcriptSegments.length, qaRecords.length].join(':')}
            detail={detail}
            interrupted={qaRecords.length > detail.qaRecords.length}
            disabledReason={clearDisabledReason}
          />
        </div>
      </header>

      {/* Three-Column Workbench Body */}
      <div ref={workbenchBodyRef} className="flex min-h-0 flex-1 overflow-hidden">
        {/* Column 1 (Left): Question List */}
        <aside
          aria-label="问题列"
          style={{ width: `${columnWidths.left}px` }}
          className="flex shrink-0 flex-col bg-[var(--bg-canvas)]"
        >
          <div className="flex h-10 shrink-0 items-center justify-between px-3.5">
            <span className="text-xs font-medium text-[var(--text-secondary)]">问题列</span>
            <span className="text-[11px] tabular-nums text-[var(--text-muted)]">
              共 {totalCount} 题
            </span>
          </div>

          <div ref={questionListScrollRef} className="flex-1 overflow-y-auto px-2 pb-3">
            {qaRecords.length === 0 && !activeStreaming ? (
              <div className="px-2 py-4 text-xs leading-relaxed text-[var(--text-muted)]">
                暂无问答记录，触发提问后将在此按序展示
              </div>
            ) : (
              <div className="space-y-0.5">
                {qaRecords.map((record, index) => {
                  const selected = !showingStreaming && index === safeSelectedIndex
                  return (
                    <div
                      key={'id' in record ? record.id : record.requestId}
                      className={cn(
                        'group flex items-start gap-2 rounded-md px-2.5 py-2 transition-colors duration-[120ms]',
                        selected
                          ? 'bg-[var(--accent-soft)]'
                          : 'hover:bg-[var(--bg-surface-hover)]'
                      )}
                    >
                      <button
                        type="button"
                        onClick={() => setSelectedIndex(index)}
                        className="flex min-w-0 flex-1 items-start gap-2 text-left cursor-pointer"
                      >
                        <span
                          className={cn(
                            'mt-0.5 shrink-0 font-mono text-[11px] font-medium tabular-nums',
                            selected ? 'text-[var(--accent)]' : 'text-[var(--text-muted)]'
                          )}
                        >
                          #{record.sequenceNo}
                        </span>
                        <p
                          className={cn(
                            'line-clamp-3 text-xs leading-snug',
                            selected
                              ? 'font-medium text-[var(--text-primary)]'
                              : 'text-[var(--text-secondary)] group-hover:text-[var(--text-primary)]'
                          )}
                        >
                          {record.questionText}
                        </p>
                      </button>

                      {'id' in record && <button
                        type="button"
                        title="删除问答记录"
                        aria-label={`删除第 ${record.sequenceNo} 题`}
                        onClick={(e) => {
                          e.stopPropagation()
                          void onDeleteQaRecord(session.id, record.id)
                        }}
                        className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-[var(--text-muted)] opacity-0 transition-opacity hover:bg-[var(--danger-soft)] hover:text-[var(--danger)] group-hover:opacity-100 focus:opacity-100 cursor-pointer"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>}
                    </div>
                  )
                })}

                {activeStreaming && (
                  <div className="flex items-start gap-2 rounded-md bg-[var(--accent-soft)]/70 px-2.5 py-2">
                    <span className="mt-0.5 inline-flex shrink-0 items-center gap-1 font-mono text-[11px] font-medium tabular-nums text-[var(--accent)]">
                      <Loader2 className="h-3 w-3 animate-spin" />
                      #{activeStreaming.sequenceNo}
                    </span>
                    <p className="line-clamp-3 text-xs font-medium leading-snug text-[var(--text-primary)]">
                      {activeStreaming.questionText}
                    </p>
                  </div>
                )}
              </div>
            )}
          </div>
        </aside>

        {/* Left Column Resize Handle */}
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="调整问题列宽度"
          title="拖拽调整宽度，双击恢复默认"
          onPointerDown={(event) => startResize('left', event)}
          onDoubleClick={() => resetColumnWidth('left')}
          className="group relative w-px shrink-0 cursor-col-resize select-none bg-[var(--border-subtle)]"
        >
          <div
            className={cn(
              'absolute inset-y-0 -left-1.5 -right-1.5 z-10 flex justify-center',
              resizingSide === 'left' && 'bg-[var(--accent-soft)]/40'
            )}
          >
            <div
              className={cn(
                'h-full w-0.5 transition-colors duration-[120ms]',
                resizingSide === 'left'
                  ? 'bg-[var(--accent)]'
                  : 'bg-transparent group-hover:bg-[var(--border-strong)]'
              )}
            />
          </div>
        </div>

        {/* Column 2 (Center): Document-Style Q&A Reading Stage */}
        <section
          aria-label="问答详情"
          className="flex min-w-0 flex-1 flex-col overflow-hidden bg-[var(--bg-canvas)]"
        >
          <div
            ref={answerScrollRef}
            onScroll={handleAnswerScroll}
            className="flex-1 overflow-y-auto px-8 py-5"
          >
            {!displayQa ? (
              <div className="mx-auto mt-16 max-w-md text-center">
                <h2 className="text-[14px] font-semibold text-[var(--text-primary)]">
                  等待提问触发
                </h2>
                <p className="mt-2 text-xs leading-relaxed text-[var(--text-secondary)]">
                  开启顶部实时监听，或在右下角输入问题与贴图，答案将在此流式输出。
                </p>
              </div>
            ) : (
              <article className="w-full space-y-5">
                {/* Top Meta Row: Source Citations + Compact Pagination */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {displayQa.sourceBadges.map((badge) => (
                      <span
                        key={badge}
                        className="inline-flex h-6 items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2 text-[11px] font-medium text-[var(--text-secondary)]"
                      >
                        <BookOpen className="h-3 w-3 shrink-0 text-[var(--text-muted)]" />
                        <span>{badge}</span>
                      </span>
                    ))}
                    {showingStreaming && (
                      <Badge tone="active">
                        <Loader2 className="h-3 w-3 animate-spin" />
                        <span>生成中</span>
                      </Badge>
                    )}
                    {isCheckingQa && (
                      <span className="inline-flex h-6 items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2.5 text-[11px] font-medium text-[var(--text-secondary)]">
                        <Loader2 className="h-3 w-3 animate-spin text-[var(--accent)]" />
                        <span>识别提问中…</span>
                      </span>
                    )}
                  </div>

                  <div className="ml-auto flex items-center gap-1">
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label="上一题"
                      disabled={showingStreaming || safeSelectedIndex <= 0}
                      onClick={() => setSelectedIndex((idx) => Math.max(0, idx - 1))}
                    >
                      <ChevronLeft className="h-3.5 w-3.5" />
                    </Button>

                    <span className="min-w-[44px] text-center text-xs tabular-nums text-[var(--text-secondary)]">
                      {showingStreaming
                        ? `${displayQa.sequenceNo} / ${totalCount}`
                        : `${safeSelectedIndex + 1} / ${qaRecords.length}`}
                    </span>

                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label="下一题"
                      disabled={showingStreaming || safeSelectedIndex >= qaRecords.length - 1}
                      onClick={() =>
                        setSelectedIndex((idx) => Math.min(qaRecords.length - 1, idx + 1))
                      }
                    >
                      <ChevronRight className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>

                {/* Question Title */}
                <div>
                  <h2 className="text-[18px] font-semibold leading-snug tracking-[-0.015em] text-[var(--text-primary)]">
                    <span className="mr-2 font-mono text-[16px] font-medium tabular-nums text-[var(--text-muted)]">
                      #{displayQa.sequenceNo}
                    </span>
                    {displayQa.questionText}
                  </h2>

                  {!showingStreaming && currentRecordImageUrl && (
                    <div className="mt-3 overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-2">
                      <img
                        src={currentRecordImageUrl}
                        alt="提问截图"
                        className="max-h-64 w-auto rounded object-contain"
                      />
                    </div>
                  )}
                </div>

                {/* Brief Answer Callout */}
                {displayQa.briefAnswer ? (
                  <div className="rounded-lg border border-[var(--border-subtle)] border-l-2 border-l-[var(--accent)] bg-[var(--bg-subtle)] px-4 py-3.5">
                    <div className="mb-2 text-[11px] font-medium text-[var(--accent)]">
                      精简要点
                    </div>
                    <MarkdownContent
                      content={displayQa.briefAnswer}
                      fontSize={settings.answerFontSize}
                      isStreaming={showingStreaming}
                    />
                  </div>
                ) : null}

                {/* Detailed Document Prose */}
                {(displayQa.detailedAnswer || (!displayQa.briefAnswer && displayQa.rawAnswer)) && (
                  <div className="pt-0.5">
                    {displayQa.briefAnswer && (
                      <div className="mb-2.5 text-[11px] font-medium text-[var(--text-muted)]">
                        详细展开
                      </div>
                    )}
                    <MarkdownContent
                      content={displayQa.detailedAnswer || displayQa.rawAnswer}
                      fontSize={settings.answerFontSize}
                      isStreaming={showingStreaming}
                    />
                  </div>
                )}

                {showingStreaming && !displayQa.rawAnswer && (
                  <div className="text-xs text-[var(--text-muted)]">正在等待首字返回…</div>
                )}
              </article>
            )}
          </div>
        </section>

        {/* Right Column Resize Handle */}
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="调整实时转写栏宽度"
          title="拖拽调整宽度，双击恢复默认"
          onPointerDown={(event) => startResize('right', event)}
          onDoubleClick={() => resetColumnWidth('right')}
          className="group relative w-px shrink-0 cursor-col-resize select-none bg-[var(--border-subtle)]"
        >
          <div
            className={cn(
              'absolute inset-y-0 -left-1.5 -right-1.5 z-10 flex justify-center',
              resizingSide === 'right' && 'bg-[var(--accent-soft)]/40'
            )}
          >
            <div
              className={cn(
                'h-full w-0.5 transition-colors duration-[120ms]',
                resizingSide === 'right'
                  ? 'bg-[var(--accent)]'
                  : 'bg-transparent group-hover:bg-[var(--border-strong)]'
              )}
            />
          </div>
        </div>

        {/* Column 3 (Right): Transcript Timeline + Manual Question Input */}
        <section
          aria-label="实时转写"
          style={{ width: `${columnWidths.right}px` }}
          className="flex shrink-0 flex-col bg-[var(--bg-canvas)]"
        >
          <div className="flex h-10 shrink-0 items-center justify-between border-b border-[var(--border-subtle)] px-3.5">
            <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--text-secondary)]">
              <span>实时转写</span>
              {isCapturingThisSession && (
                <Badge tone="active">
                  <span className="h-1.5 w-1.5 rounded-full bg-current animate-pulse" />
                  <span>监听中</span>
                </Badge>
              )}
            </div>
            <div className="flex items-center gap-1.5">
              <SimpleTooltip label="手机麦克风（扫码连接）">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setPhoneMicDialogOpen(true)}
                  className="h-6 px-1.5 text-[11px]"
                >
                  <Smartphone className="h-3 w-3" />
                  <span>手机麦</span>
                  {isPhoneMicStreaming && (
                    <span className="h-1.5 w-1.5 rounded-full bg-[var(--status-active-text)]" />
                  )}
                </Button>
              </SimpleTooltip>
              {!isCapturingThisSession && (
                <Popover
                  open={selfCheckOpen}
                  onOpenChange={(nextOpen) => {
                    setSelfCheckOpen(nextOpen)
                    if (!nextOpen) {
                      selfCheckAbortRef.current?.abort()
                    }
                  }}
                >
                  <PopoverTrigger asChild>
                    <Button variant="ghost" size="sm" className="h-6 px-1.5 text-[11px]">
                      <Activity className="h-3 w-3" />
                      <span>音频自检</span>
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent align="end" className="w-64 p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[var(--text-primary)]">
                        面试前音频自检
                      </span>
                      <Button
                        type="button"
                        variant={selfChecking ? 'danger' : 'primary'}
                        size="sm"
                        onClick={() => void handleToggleSelfCheck()}
                        className="h-6 px-2 text-[11px]"
                      >
                        {selfChecking ? (
                          <Square className="h-2.5 w-2.5" />
                        ) : (
                          <Activity className="h-3 w-3" />
                        )}
                        <span>{selfChecking ? '停止' : '开始检测'}</span>
                      </Button>
                    </div>
                    <p className="mt-1 text-[11px] text-[var(--text-muted)]">
                      本地检测 3 秒，不消耗云端识别额度
                    </p>
                    <div className="mt-2.5 space-y-2">
                      {session.captureMode === 'dual' && (
                        <div className="space-y-1">
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="inline-flex items-center gap-1 text-[var(--text-secondary)]">
                              <Volume2 className="h-3 w-3 text-[var(--text-muted)]" />
                              <span>系统音频</span>
                            </span>
                            {renderSelfCheckBadge(selfCheckResult?.system)}
                          </div>
                          <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-surface-hover)]">
                            <div
                              className="h-full rounded-full bg-[var(--accent)] transition-all duration-[120ms]"
                              style={{ width: `${Math.round(selfCheckLevels.system * 100)}%` }}
                            />
                          </div>
                          {selfCheckResult?.system?.status === 'error' && (
                            <p className="text-[11px] text-[var(--danger)]">
                              {selfCheckResult.system.message}
                            </p>
                          )}
                        </div>
                      )}
                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="inline-flex items-center gap-1 text-[var(--text-secondary)]">
                            {isPhoneMicSelected ? (
                              <Smartphone className="h-3 w-3 text-[var(--text-muted)]" />
                            ) : (
                              <Mic className="h-3 w-3 text-[var(--text-muted)]" />
                            )}
                            <span>{isPhoneMicSelected ? '手机麦' : '麦克风'}</span>
                          </span>
                          {renderSelfCheckBadge(selfCheckResult?.mic)}
                        </div>
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-surface-hover)]">
                          <div
                            className="h-full rounded-full bg-[var(--status-active-text)] transition-all duration-[120ms]"
                            style={{ width: `${Math.round(selfCheckLevels.mic * 100)}%` }}
                          />
                        </div>
                        {selfCheckResult?.mic?.status === 'error' && (
                          <p className="text-[11px] text-[var(--danger)]">
                            {selfCheckResult.mic.message}
                          </p>
                        )}
                      </div>
                    </div>
                  </PopoverContent>
                </Popover>
              )}
              <span className="text-[11px] tabular-nums text-[var(--text-muted)]">
                共 {transcriptSegments.length} 条
              </span>
            </div>
          </div>

          {/* Live Audio Level Bars while capturing */}
          {isCapturingThisSession && (
            <div className="flex items-center gap-3 border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3.5 py-2">
              {session.captureMode === 'dual' && (
                <div className="flex min-w-0 flex-1 items-center gap-1.5">
                  <Volume2 className="h-3 w-3 shrink-0 text-[var(--text-muted)]" />
                  <span className="shrink-0 text-[11px] text-[var(--text-secondary)]">系统</span>
                  <div className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-[var(--bg-surface-hover)]">
                    <div
                      className="h-full rounded-full bg-[var(--accent)] transition-all duration-[120ms]"
                      style={{ width: `${Math.round(audioLevels.system * 100)}%` }}
                    />
                  </div>
                </div>
              )}
              {showMicLiveBar && (
                <div className="flex min-w-0 flex-1 items-center gap-1.5">
                  {isPhoneMicSelected ? (
                    <Smartphone className="h-3 w-3 shrink-0 text-[var(--text-muted)]" />
                  ) : (
                    <Mic className="h-3 w-3 shrink-0 text-[var(--text-muted)]" />
                  )}
                  <span className="shrink-0 text-[11px] text-[var(--text-secondary)]">
                    {isPhoneMicSelected ? '手机麦' : '麦克风'}
                  </span>
                  <div className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-[var(--bg-surface-hover)]">
                    <div
                      className="h-full rounded-full bg-[var(--status-active-text)] transition-all duration-[120ms]"
                      style={{ width: `${Math.round(audioLevels.mic * 100)}%` }}
                    />
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ASR Reconnecting / Reconnect Failed Status Banner */}
          {activeReconnectNotice && (
            <div className="flex items-center gap-2 border-b border-[var(--accent)]/25 bg-[var(--accent-soft)] px-3.5 py-2 text-[11px] text-[var(--accent)]">
              <Loader2 className="h-3 w-3 shrink-0 animate-spin" />
              <span className="min-w-0 flex-1 truncate">
                语音识别重连中（{activeReconnectNotice.attempt}/{activeReconnectNotice.maxAttempts}）…
              </span>
            </div>
          )}

          {activeAsrError && !activeReconnectNotice && (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--danger)]/30 bg-[var(--danger-soft)] px-3.5 py-2 text-[11px] text-[var(--danger)]"
            >
              <span className="min-w-0 flex-1 truncate">{activeAsrError.message}</span>
              <div className="flex shrink-0 items-center gap-1">
                {MIC_ERROR_PATTERN.test(activeAsrError.message) && (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      if (!isPhoneMicSelected) {
                        void onUpdateSettings({ micDeviceId: PHONE_MIC_DEVICE_ID })
                      }
                      setPhoneMicDialogOpen(true)
                    }}
                    className="h-6 px-2 text-[11px]"
                  >
                    <Smartphone className="h-3 w-3" />
                    <span>扫码用手机当麦克风</span>
                  </Button>
                )}
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={togglingCapture}
                  onClick={() => void onStartAudioCapture(session.id)}
                  className="h-6 px-2 text-[11px]"
                >
                  <RefreshCw className={cn('h-3 w-3', togglingCapture && 'animate-spin')} />
                  <span>重新连接</span>
                </Button>
                <button
                  type="button"
                  aria-label="关闭语音识别错误提示"
                  onClick={onClearAsrError}
                  className="inline-flex h-5 w-5 items-center justify-center rounded text-[var(--danger)] hover:bg-[var(--danger-soft)] cursor-pointer"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            </div>
          )}

          {session.captureMode === 'dual' && (
            <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-3.5 py-2.5">
              <div className="min-w-0">
                <div className="text-xs font-medium text-[var(--text-primary)]">转写我的发言</div>
                {settings.keywordTriggerEnabled && (
                  <div className="mt-0.5 text-[11px] text-[var(--text-muted)]">触发词已启用</div>
                )}
              </div>
              <Switch
                aria-label="转写我的发言"
                checked={isMicTranscriptionRequired(settings)}
                disabled={settings.keywordTriggerEnabled}
                onCheckedChange={(checked) => void onUpdateSettings({ transcribeMyVoice: checked })}
              />
            </div>
          )}

          <div ref={transcriptScrollRef} className="flex-1 overflow-y-auto px-3.5 py-3">
            {transcriptSegments.length === 0 && activeInterims.length === 0 ? (
              <div className="space-y-3 py-4 text-xs leading-relaxed text-[var(--text-muted)]">
                <p>开始监听后，转写片段将在此按说话人显示</p>
                {!asrReady && (
                  <Button variant="secondary" size="sm" onClick={onOpenSettings}>
                    <Settings className="h-3.5 w-3.5" />
                    <span>配置语音识别</span>
                  </Button>
                )}
              </div>
            ) : (
              <div className="space-y-4">
                {transcriptSegments.map((segment) => (
                  <div key={segment.id} className="group">
                    <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--text-muted)]">
                      <SimpleTooltip label="点击切换说话人">
                        <button
                          type="button"
                          aria-label={`切换说话人（当前：${SPEAKER_LABEL[segment.speaker]}）`}
                          onClick={() =>
                            void onUpdateTranscriptSegmentSpeaker(
                              session.id,
                              segment.id,
                              nextManualSpeaker(segment.speaker)
                            )
                          }
                          className={cn(
                            'rounded-full border border-transparent px-2 py-0.5 text-[11px] font-medium leading-none transition-colors duration-[120ms] hover:border-[var(--border-strong)] cursor-pointer',
                            SPEAKER_BADGE_CLASS[segment.speaker]
                          )}
                        >
                          {SPEAKER_LABEL[segment.speaker]}
                        </button>
                      </SimpleTooltip>

                      <div className="ml-auto flex items-center gap-1">
                        <div className="flex items-center gap-0.5 opacity-0 transition-opacity duration-[120ms] group-hover:opacity-100 focus-within:opacity-100">
                          <button
                            type="button"
                            onClick={() => void handleCopySegment(segment.id, segment.text)}
                            title="复制转写片段"
                            className="inline-flex h-5 items-center gap-0.5 rounded px-1.5 text-[11px] text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] cursor-pointer"
                          >
                            {copiedSegmentId === segment.id ? (
                              <Check className="h-3 w-3 text-[var(--status-active-text)]" />
                            ) : (
                              <Copy className="h-3 w-3" />
                            )}
                          </button>

                          <button
                            type="button"
                            disabled={!llmReady || Boolean(activeStreaming)}
                            onClick={() => void handleQuickAnswerSegment(segment.id, segment.rawText ?? segment.text)}
                            title={!llmReady ? '请先在设置中配置大模型' : '基于该转写片段立即解答'}
                            className="inline-flex h-5 items-center gap-0.5 rounded bg-[var(--accent-soft)] px-1.5 text-[11px] font-medium text-[var(--accent)] transition-opacity hover:opacity-90 disabled:opacity-40 cursor-pointer"
                          >
                            <Zap className="h-3 w-3" />
                            <span>快答</span>
                          </button>

                          <button
                            type="button"
                            title="删除转写片段"
                            aria-label="删除转写片段"
                            onClick={() => void onDeleteTranscriptSegment(session.id, segment.id)}
                            className="inline-flex h-5 w-5 items-center justify-center rounded text-[var(--text-muted)] transition-colors hover:bg-[var(--danger-soft)] hover:text-[var(--danger)] cursor-pointer"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>

                        <span className="font-mono text-[11px] tabular-nums">
                          {formatTimestampMs(segment.startMs)}
                        </span>
                      </div>
                    </div>
                    <p className="mt-1.5 text-[13px] leading-relaxed text-[var(--text-primary)]">
                      {segment.text}
                    </p>
                    {segment.rawText && (
                      <details className="mt-1 text-xs text-[var(--text-muted)]">
                        <summary className="cursor-pointer">查看原文</summary>
                        <p>{segment.rawText}</p>
                      </details>
                    )}
                  </div>
                ))}

                {activeInterims.map((interim) => (
                  <div
                    key={`interim-${interim.channel}`}
                    className="rounded-md border border-dashed border-[var(--accent)]/40 bg-[var(--accent-soft)]/30 p-2.5"
                  >
                    <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                      <span
                        className={cn(
                          'rounded px-1.5 py-0.5 text-[11px] font-medium leading-none',
                          SPEAKER_BADGE_CLASS[interim.speaker]
                        )}
                      >
                        {interim.speaker === 'unknown'
                          ? '识别中'
                          : `${SPEAKER_LABEL[interim.speaker]} · 识别中`}
                      </span>
                      <span className="font-mono text-[11px] tabular-nums">
                        {formatTimestampMs(interim.startMs)}
                      </span>
                    </div>
                    <p className="mt-1.5 text-xs leading-relaxed text-[var(--text-secondary)] italic">
                      {interim.text}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Manual Question Input (Fixed Bottom of Right Column) */}
          <div className="border-t border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3">
            {!llmReady ? (
              <div className="flex items-center justify-between gap-2 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-2 text-xs text-[var(--text-secondary)]">
                <span>尚未配置大模型</span>
                <Button variant="primary" size="sm" onClick={onOpenSettings}>
                  <Settings className="h-3.5 w-3.5" />
                  <span>去配置</span>
                </Button>
              </div>
            ) : (
              <div className="space-y-2">
                {pastedImageDataUrl && (
                  <div className="flex items-center justify-between gap-2 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <img
                        src={pastedImageDataUrl}
                        alt="待发送的粘贴截图"
                        className="h-11 w-14 shrink-0 rounded border border-[var(--border-subtle)] object-cover"
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1 text-xs font-medium text-[var(--text-primary)]">
                          <ImageIcon className="h-3.5 w-3.5 text-[var(--accent)]" />
                          <span>已附加截图</span>
                        </div>
                        <p className="truncate text-[11px] text-[var(--text-muted)]">
                          可直接发送或补充说明
                        </p>
                      </div>
                    </div>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label="移除粘贴图片"
                      onClick={() => setPastedImageDataUrl(null)}
                    >
                      <X className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                )}

                <Textarea
                  rows={2}
                  disabled={Boolean(activeStreaming)}
                  value={questionInput}
                  onChange={(e) => setQuestionInput(e.target.value)}
                  onKeyDown={handleInputKeyDown}
                  onPaste={handleInputPaste}
                  placeholder="输入补充问题或 Ctrl + V 粘贴截图…"
                  className="min-h-[58px] resize-none text-xs"
                />
                <div className="flex items-center justify-between">
                  <span className="text-[11px] text-[var(--text-muted)]">
                    {activeStreaming
                      ? '正在生成回答…'
                      : isCheckingQa
                        ? '正在识别提问…'
                        : 'Enter 发送 · Shift + Enter 换行'}
                  </span>
                  <Button
                    variant="primary"
                    size="sm"
                    disabled={
                      Boolean(activeStreaming) ||
                      (!questionInput.trim() && !pastedImageDataUrl)
                    }
                    onClick={() => void handleSendQuestion()}
                  >
                    {activeStreaming ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Send className="h-3.5 w-3.5" />
                    )}
                    <span>发送</span>
                  </Button>
                </div>
              </div>
            )}
          </div>
        </section>
      </div>

      <AnswerPreferencesDialog
        open={prefsOpen}
        settings={settings}
        onOpenChange={setPrefsOpen}
        onUpdateSettings={onUpdateSettings}
      />
    </div>
  )
}
