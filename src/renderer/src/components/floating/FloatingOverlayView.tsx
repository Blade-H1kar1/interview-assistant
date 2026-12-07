import * as React from 'react'
import {
  AppWindow,
  Camera,
  Captions,
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  FileText,
  GripVertical,
  Loader2,
  MousePointerClick,
  SlidersHorizontal,
  Zap
} from 'lucide-react'
import {
  isAsrConfigReady,
  isLlmConfigReady,
  MAX_FLOATING_OPACITY,
  MIN_FLOATING_OPACITY,
  SPEAKER_LABEL,
  type AppSettings,
  type AsrConfigSummary,
  type AudioCaptureStatus,
  type AudioChannel,
  type DesktopWindowState,
  type InterviewSessionDetail,
  type LlmConfigSummary,
  type QaRecord,
  type Speaker,
  type TurnPhase
} from '@shared/domain'
import type { InterimTranscriptState, StreamingQaState } from '@renderer/store/use-app-store'
import { MarkdownContent } from '@renderer/components/qa/MarkdownContent'
import { Button } from '@renderer/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@renderer/components/ui/popover'
import { Slider } from '@renderer/components/ui/slider'
import { SimpleTooltip } from '@renderer/components/ui/tooltip'
import { cn } from '@renderer/lib/cn'

interface FloatingOverlayViewProps {
  detail: InterviewSessionDetail | null
  settings: AppSettings
  desktopWindowState: DesktopWindowState
  llmConfig: LlmConfigSummary
  asrConfig: AsrConfigSummary
  audioCaptureStatus: AudioCaptureStatus
  turnPhase: TurnPhase
  interimTranscripts: Partial<Record<AudioChannel, InterimTranscriptState>>
  streamingQa: StreamingQaState | null
  qaCheckingSessionId: string | null
  error: string | null
  shortcutNotice: string | null
  onClearError: () => void
  onClearShortcutNotice: () => void
  onReturnToMain: () => Promise<void>
  onSetFloatingClickThrough: (enabled: boolean) => Promise<void>
  onQuickAnswer: (sessionId: string) => Promise<void>
  onScreenshotQa: (sessionId?: string) => Promise<void>
  onStartAudioCapture: (sessionId: string) => Promise<void>
  onStopAudioCapture: () => Promise<void>
  onUpdateSettings: (patch: Partial<AppSettings>) => Promise<void>
}

const SPEAKER_STRIP_BADGE_CLASS: Record<Speaker, string> = {
  interviewer: 'bg-[var(--accent-soft)] text-[var(--accent)]',
  me: 'bg-[var(--status-active-bg)] text-[var(--status-active-text)]',
  unknown: 'bg-[var(--bg-subtle)] text-[var(--text-secondary)]'
}

interface FloatingQaBodyProps {
  displayQa: StreamingQaState | QaRecord
  showingStreaming: boolean
  fontSize: number
  canPrev: boolean
  canNext: boolean
  onPrev: () => void
  onNext: () => void
  questionHeaderRef: React.RefObject<HTMLDivElement | null>
  scrollRef: React.RefObject<HTMLDivElement | null>
  answerContentRef: React.RefObject<HTMLDivElement | null>
  onScroll: () => void
}

function FloatingQaBody({
  displayQa,
  showingStreaming,
  fontSize,
  canPrev,
  canNext,
  onPrev,
  onNext,
  questionHeaderRef,
  scrollRef,
  answerContentRef,
  onScroll
}: FloatingQaBodyProps): React.JSX.Element {
  const hasBrief = Boolean(displayQa.briefAnswer)
  const detailedContent = displayQa.detailedAnswer || (!hasBrief ? displayQa.rawAnswer : '')

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Compact Question Header */}
      <div
        ref={questionHeaderRef}
        className="flex shrink-0 items-start justify-between gap-2.5 border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)]/55 px-4 py-2.5"
      >
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
          <h2 className="text-[13.5px] font-semibold leading-snug tracking-[-0.01em] text-[var(--text-primary)]">
            <span className="mr-1.5 inline-flex items-center rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono text-[11px] font-medium tabular-nums text-[var(--text-muted)]">
              #{displayQa.sequenceNo}
            </span>
            {displayQa.questionText}
          </h2>
          {displayQa.sourceBadges.map((badge) => (
            <span
              key={badge}
              className="inline-flex h-5 items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 text-[11px] font-medium text-[var(--text-secondary)]"
            >
              <FileText className="h-3 w-3 shrink-0 text-[var(--text-muted)]" />
              <span>{badge}</span>
            </span>
          ))}
          {showingStreaming && (
            <span className="inline-flex items-center gap-1 rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--accent)]">
              <Loader2 className="h-3 w-3 animate-spin" />
              <span>生成中</span>
            </span>
          )}
        </div>

        {(canPrev || canNext) && (
          <div className="flex shrink-0 items-center gap-0.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5">
            <button
              type="button"
              aria-label="上一题"
              title="上一题"
              disabled={!canPrev}
              onClick={onPrev}
              className="inline-flex h-5 w-5 items-center justify-center rounded text-[var(--text-secondary)] transition-colors duration-[120ms] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] disabled:opacity-30 cursor-pointer"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              aria-label="下一题"
              title="下一题"
              disabled={!canNext}
              onClick={onNext}
              className="inline-flex h-5 w-5 items-center justify-center rounded text-[var(--text-secondary)] transition-colors duration-[120ms] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] disabled:opacity-30 cursor-pointer"
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* Answer Body */}
      <div
        ref={scrollRef}
        onScroll={onScroll}
        className="floating-qa-markdown min-h-0 flex-1 overflow-y-auto px-4 py-3"
      >
        <div ref={answerContentRef} className="space-y-3">
          {hasBrief && (
            <div className="rounded-lg border border-[var(--border-subtle)] border-l-2 border-l-[var(--accent)] bg-[var(--bg-subtle)] px-3.5 py-2.5">
              <div className="mb-1 text-[11px] font-semibold tracking-wide text-[var(--accent)]">
                精简要点
              </div>
              <MarkdownContent
                content={displayQa.briefAnswer}
                fontSize={fontSize}
                isStreaming={showingStreaming}
              />
            </div>
          )}

          {detailedContent && (
            <div>
              {hasBrief && (
                <div className="mb-1 text-[11px] font-medium text-[var(--text-muted)]">
                  详细展开
                </div>
              )}
              <MarkdownContent
                content={detailedContent}
                fontSize={fontSize}
                isStreaming={showingStreaming}
              />
            </div>
          )}

          {showingStreaming && !displayQa.rawAnswer && (
            <div className="text-xs text-[var(--text-muted)]">正在等待首字返回…</div>
          )}
        </div>
      </div>
    </div>
  )
}

export function FloatingOverlayView({
  detail,
  settings,
  desktopWindowState,
  llmConfig,
  asrConfig,
  audioCaptureStatus,
  turnPhase,
  interimTranscripts,
  streamingQa,
  qaCheckingSessionId,
  error,
  shortcutNotice,
  onClearError,
  onClearShortcutNotice,
  onReturnToMain,
  onSetFloatingClickThrough,
  onQuickAnswer,
  onScreenshotQa,
  onStartAudioCapture,
  onStopAudioCapture,
  onUpdateSettings
}: FloatingOverlayViewProps): React.JSX.Element {
  const session = detail?.session ?? null
  const qaRecords = detail?.qaRecords ?? []
  const transcriptSegments = detail?.transcriptSegments ?? []
  const [selectedIndex, setSelectedIndex] = React.useState(Math.max(0, qaRecords.length - 1))
  const [togglingCapture, setTogglingCapture] = React.useState(false)
  const [capturingScreenshot, setCapturingScreenshot] = React.useState(false)
  const headerRef = React.useRef<HTMLElement | null>(null)
  const bannersRef = React.useRef<HTMLDivElement | null>(null)
  const questionHeaderRef = React.useRef<HTMLDivElement | null>(null)
  const answerScrollRef = React.useRef<HTMLDivElement | null>(null)
  const answerContentRef = React.useRef<HTMLDivElement | null>(null)
  const emptyContentRef = React.useRef<HTMLDivElement | null>(null)
  const stickToBottomRef = React.useRef(true)

  const activeStreaming =
    streamingQa && session && streamingQa.sessionId === session.id ? streamingQa : null
  const isCheckingQa = Boolean(session && qaCheckingSessionId === session.id && !activeStreaming)
  const llmReady = isLlmConfigReady(llmConfig)
  const asrReady = isAsrConfigReady(asrConfig)
  const isCapturingThisSession = Boolean(
    session && audioCaptureStatus.active && audioCaptureStatus.sessionId === session.id
  )
  const activeInterims = session
    ? Object.values(interimTranscripts).filter(
        (item): item is InterimTranscriptState => Boolean(item && item.sessionId === session.id)
      )
    : []

  const totalCount = qaRecords.length + (activeStreaming ? 1 : 0)
  const showingStreaming = Boolean(activeStreaming)
  const currentRecord = !showingStreaming && qaRecords.length > 0 ? qaRecords[selectedIndex] : null
  const displayQa = activeStreaming ?? currentRecord
  const canPrev = !showingStreaming && selectedIndex > 0
  const canNext = !showingStreaming && selectedIndex < qaRecords.length - 1
  const opacityPercent = Math.round(settings.floatingOpacity * 100)
  const clickThroughEnabled = desktopWindowState.floatingClickThrough
  const showLiveTranscript = settings.floatingShowLiveTranscript

  const latestLiveTranscript = React.useMemo(() => {
    if (activeInterims.length > 0) {
      const newest = [...activeInterims].sort((a, b) => b.endMs - a.endMs)[0]
      return {
        speaker: newest.speaker,
        text: newest.text,
        isInterim: true
      }
    }
    if (transcriptSegments.length > 0) {
      const last = transcriptSegments[transcriptSegments.length - 1]
      return {
        speaker: last.speaker,
        text: last.text,
        isInterim: false
      }
    }
    return null
  }, [activeInterims, transcriptSegments])

  const qaRecordsCountRef = React.useRef(qaRecords.length)
  qaRecordsCountRef.current = qaRecords.length

  React.useEffect(() => {
    setSelectedIndex(Math.max(0, qaRecords.length - 1))
  }, [session?.id, qaRecords.length])

  // Listen for global prevQuestion / nextQuestion shortcuts without requiring focus
  React.useEffect(() => {
    if (!window.interviewAssist?.onDesktopEvent) return
    return window.interviewAssist.onDesktopEvent((event) => {
      if (event.type !== 'shortcutAction') return
      if (event.action === 'prevQuestion') {
        setSelectedIndex((idx) => Math.max(0, idx - 1))
      } else if (event.action === 'nextQuestion') {
        setSelectedIndex((idx) =>
          qaRecordsCountRef.current > 0 ? Math.min(qaRecordsCountRef.current - 1, idx + 1) : 0
        )
      }
    })
  }, [])

  React.useEffect(() => {
    if (!activeStreaming) return
    const container = answerScrollRef.current
    if (!container || !stickToBottomRef.current) return
    container.scrollTop = container.scrollHeight
  }, [activeStreaming?.rawAnswer])

  // Dynamically fit floating window height to rendered content (throttled during streaming)
  React.useEffect(() => {
    if (!window.interviewAssist?.resizeFloatingHeight) return

    let rafId: number | null = null
    let throttleTimer: ReturnType<typeof setTimeout> | null = null
    let lastResizeAt = 0
    const RESIZE_THROTTLE_MS = 80

    const runResize = (): void => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId)
      }
      rafId = requestAnimationFrame(() => {
        rafId = null
        lastResizeAt = performance.now()
        const headerHeight = headerRef.current?.offsetHeight ?? 36
        const bannersHeight = bannersRef.current?.offsetHeight ?? 0
        // Outer hairline border (2px) + 4px buffer
        const chromeHeight = headerHeight + bannersHeight + 6

        let bodyHeight = 128
        if (displayQa) {
          const qHeaderHeight = questionHeaderRef.current?.offsetHeight ?? 48
          const contentHeight = answerContentRef.current?.offsetHeight ?? 48
          // Inner answer body py-3 (24px) + 12px buffer to prevent spurious scrollbar
          bodyHeight = qHeaderHeight + contentHeight + 36
        } else if (emptyContentRef.current) {
          bodyHeight = emptyContentRef.current.offsetHeight + 36
        }

        window.interviewAssist.resizeFloatingHeight(chromeHeight + bodyHeight)
      })
    }

    const measureAndResize = (): void => {
      const elapsed = performance.now() - lastResizeAt
      if (elapsed >= RESIZE_THROTTLE_MS) {
        if (throttleTimer !== null) {
          clearTimeout(throttleTimer)
          throttleTimer = null
        }
        runResize()
      } else if (throttleTimer === null) {
        throttleTimer = setTimeout(() => {
          throttleTimer = null
          runResize()
        }, RESIZE_THROTTLE_MS - elapsed)
      }
    }

    measureAndResize()

    const observer = new ResizeObserver(measureAndResize)
    for (const el of [
      headerRef.current,
      bannersRef.current,
      questionHeaderRef.current,
      answerContentRef.current,
      emptyContentRef.current
    ]) {
      if (el) observer.observe(el)
    }

    return () => {
      observer.disconnect()
      if (throttleTimer !== null) clearTimeout(throttleTimer)
      if (rafId !== null) cancelAnimationFrame(rafId)
    }
  }, [
    session?.id,
    displayQa?.questionText,
    showingStreaming,
    selectedIndex,
    error,
    shortcutNotice,
    clickThroughEnabled,
    showLiveTranscript,
    settings.answerFontSize
  ])

  function handleAnswerScroll(): void {
    const container = answerScrollRef.current
    if (!container) return
    const distanceToBottom = container.scrollHeight - container.scrollTop - container.clientHeight
    stickToBottomRef.current = distanceToBottom < 64
  }

  async function handleToggleCapture(): Promise<void> {
    if (!session) return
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

  async function handleQuickAnswer(): Promise<void> {
    if (!session || !llmReady || activeStreaming) return
    stickToBottomRef.current = true
    await onQuickAnswer(session.id)
  }

  async function handleScreenshotQa(): Promise<void> {
    if (!session || !llmReady || activeStreaming || capturingScreenshot) return
    stickToBottomRef.current = true
    setCapturingScreenshot(true)
    try {
      await onScreenshotQa(session.id)
    } finally {
      setCapturingScreenshot(false)
    }
  }

  const questionCounterLabel =
    totalCount === 0
      ? '等待提问'
      : `${displayQa?.sequenceNo ?? selectedIndex + 1} / ${totalCount}`

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Linear Precision Top Toolbar */}
        <header
          ref={headerRef}
          className="app-drag-region flex h-9 w-full shrink-0 items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3"
        >
          {/* Left Group: Drag Grip, Live Status Pill, Question Counter */}
          <div className="flex min-w-0 items-center gap-2">
            <GripVertical className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />

            <button
              type="button"
              disabled={!session || togglingCapture || (!asrReady && !isCapturingThisSession)}
              onClick={() => void handleToggleCapture()}
              title={
                isCapturingThisSession
                  ? '停止监听'
                  : asrReady
                    ? '开始监听'
                    : '请先在设置中配置语音识别'
              }
              className={cn(
                'app-no-drag inline-flex h-6 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-[11px] font-medium transition-colors duration-[120ms] disabled:opacity-45 cursor-pointer',
                isCapturingThisSession
                  ? 'bg-[var(--status-active-bg)] text-[var(--status-active-text)]'
                  : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]'
              )}
            >
              {togglingCapture ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <span
                  className={cn(
                    'h-1.5 w-1.5 rounded-full',
                    isCapturingThisSession
                      ? 'bg-[var(--status-active-text)] animate-pulse'
                      : 'bg-[var(--text-muted)]'
                  )}
                />
              )}
              <span>{isCapturingThisSession ? '监听中' : '开始监听'}</span>
            </button>

            <span className="truncate font-mono text-[11px] font-medium tabular-nums text-[var(--text-muted)]">
              {questionCounterLabel}
            </span>
            {isCheckingQa && (
              <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--accent)]">
                <Loader2 className="h-2.5 w-2.5 animate-spin" />
                <span>识别中</span>
              </span>
            )}
            {isCapturingThisSession && turnPhase === 'user_speaking' && !isCheckingQa && (
              <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[var(--bg-subtle)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-secondary)]">
                <span>作答中·已锁定</span>
              </span>
            )}
          </div>

          {/* Right Group: Compact Linear Icon Controls + Return to Main */}
          <div className="app-no-drag flex shrink-0 items-center gap-0.5">
            <SimpleTooltip
              label="手动快答"
              shortcut={settings.shortcuts.quickAnswer || undefined}
            >
              <button
                type="button"
                disabled={
                  !session ||
                  !llmReady ||
                  Boolean(activeStreaming) ||
                  (transcriptSegments.length === 0 && activeInterims.length === 0)
                }
                onClick={() => void handleQuickAnswer()}
                aria-label="手动快答"
                className="inline-flex h-6 w-6 items-center justify-center rounded-md text-[var(--text-secondary)] transition-colors duration-[120ms] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] disabled:opacity-35 cursor-pointer"
              >
                <Zap className="h-3.5 w-3.5" />
              </button>
            </SimpleTooltip>

            <SimpleTooltip
              label={!llmReady ? '请先在设置中配置大模型' : '截屏提问'}
              shortcut={llmReady ? settings.shortcuts.screenshotQa || undefined : undefined}
            >
              <button
                type="button"
                disabled={
                  !session || !llmReady || Boolean(activeStreaming) || capturingScreenshot
                }
                onClick={() => void handleScreenshotQa()}
                aria-label="截屏提问"
                className="inline-flex h-6 w-6 items-center justify-center rounded-md text-[var(--text-secondary)] transition-colors duration-[120ms] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] disabled:opacity-35 cursor-pointer"
              >
                {capturingScreenshot ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Camera className="h-3.5 w-3.5" />
                )}
              </button>
            </SimpleTooltip>

            <span className="mx-1 h-3.5 w-px shrink-0 bg-[var(--border-subtle)]" />

            <SimpleTooltip
              label={showLiveTranscript ? '实时转写条：已显示' : '实时转写条：已隐藏'}
            >
              <button
                type="button"
                onClick={() =>
                  void onUpdateSettings({
                    floatingShowLiveTranscript: !showLiveTranscript
                  })
                }
                aria-label="切换实时转写条"
                aria-pressed={showLiveTranscript}
                className={cn(
                  'inline-flex h-6 w-6 items-center justify-center rounded-md transition-colors duration-[120ms] cursor-pointer',
                  showLiveTranscript
                    ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]'
                )}
              >
                <Captions className="h-3.5 w-3.5" />
              </button>
            </SimpleTooltip>

            <SimpleTooltip
              label={clickThroughEnabled ? '鼠标穿透：已开启' : '鼠标穿透：已关闭'}
              shortcut={settings.shortcuts.toggleClickThrough || undefined}
            >
              <button
                type="button"
                onClick={() => void onSetFloatingClickThrough(!clickThroughEnabled)}
                aria-label="切换鼠标穿透"
                aria-pressed={clickThroughEnabled}
                className={cn(
                  'inline-flex h-6 w-6 items-center justify-center rounded-md transition-colors duration-[120ms] cursor-pointer',
                  clickThroughEnabled
                    ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]'
                )}
              >
                <MousePointerClick className="h-3.5 w-3.5" />
              </button>
            </SimpleTooltip>

            <SimpleTooltip
              label={
                settings.contentProtectionEnabled
                  ? '共享屏幕隐身：已开启'
                  : '共享屏幕隐身：已关闭'
              }
            >
              <button
                type="button"
                onClick={() =>
                  void onUpdateSettings({
                    contentProtectionEnabled: !settings.contentProtectionEnabled
                  })
                }
                aria-label="切换共享屏幕隐身"
                className={cn(
                  'inline-flex h-6 w-6 items-center justify-center rounded-md transition-colors duration-[120ms] cursor-pointer',
                  settings.contentProtectionEnabled
                    ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]'
                )}
              >
                {settings.contentProtectionEnabled ? (
                  <EyeOff className="h-3.5 w-3.5" />
                ) : (
                  <Eye className="h-3.5 w-3.5" />
                )}
              </button>
            </SimpleTooltip>

            <Popover>
              <SimpleTooltip label={`窗口透明度 ${opacityPercent}%`}>
                <PopoverTrigger asChild>
                  <button
                    type="button"
                    aria-label="调节窗口透明度"
                    className="inline-flex h-6 w-6 items-center justify-center rounded-md text-[var(--text-secondary)] transition-colors duration-[120ms] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    <SlidersHorizontal className="h-3.5 w-3.5" />
                  </button>
                </PopoverTrigger>
              </SimpleTooltip>
              <PopoverContent align="end" className="w-52 p-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-[var(--text-primary)]">窗口透明度</span>
                  <span className="tabular-nums text-[var(--text-secondary)]">{opacityPercent}%</span>
                </div>
                <div className="mt-2.5">
                  <Slider
                    min={Math.round(MIN_FLOATING_OPACITY * 100)}
                    max={Math.round(MAX_FLOATING_OPACITY * 100)}
                    step={1}
                    value={[opacityPercent]}
                    onValueChange={([value]) => {
                      if (typeof value === 'number') {
                        void onUpdateSettings({ floatingOpacity: Number((value / 100).toFixed(2)) })
                      }
                    }}
                  />
                </div>
              </PopoverContent>
            </Popover>

            <span className="mx-1 h-3.5 w-px shrink-0 bg-[var(--border-subtle)]" />

            <SimpleTooltip
              label="返回主窗口"
              shortcut={settings.shortcuts.toggleFloating || undefined}
            >
              <button
                type="button"
                onClick={() => void onReturnToMain()}
                className="inline-flex h-6 items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2 text-[11px] font-medium text-[var(--text-secondary)] transition-colors duration-[120ms] hover:border-[var(--border-strong)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <AppWindow className="h-3 w-3" />
                <span>主窗口</span>
              </button>
            </SimpleTooltip>
          </div>
        </header>

        {/* Main Floating Answer Body */}
        <main className="relative flex min-h-0 flex-1 flex-col overflow-hidden bg-[var(--bg-canvas)]">
          <div ref={bannersRef} className="shrink-0">
            {clickThroughEnabled && (
              <div className="flex items-center justify-between gap-2 border-b border-[var(--accent)]/25 bg-[var(--accent-soft)] px-4 py-1.5 text-[11px] text-[var(--accent)]">
                <span className="inline-flex items-center gap-1.5 truncate font-medium">
                  <MousePointerClick className="h-3 w-3 shrink-0" />
                  <span className="truncate">
                    鼠标穿透已开启 · 按 {settings.shortcuts.toggleClickThrough || 'Alt+T'} 退出穿透
                  </span>
                </span>
              </div>
            )}

            {showLiveTranscript && session && (
              <div className="flex items-center gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-4 py-1.5 text-xs">
                {latestLiveTranscript ? (
                  <>
                    <span
                      className={cn(
                        'shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium leading-none',
                        SPEAKER_STRIP_BADGE_CLASS[latestLiveTranscript.speaker]
                      )}
                    >
                      {SPEAKER_LABEL[latestLiveTranscript.speaker]}
                    </span>
                    <span
                      className={cn(
                        'min-w-0 flex-1 truncate text-xs',
                        latestLiveTranscript.isInterim
                          ? 'italic text-[var(--text-secondary)]'
                          : 'text-[var(--text-primary)]'
                      )}
                    >
                      {latestLiveTranscript.text}
                    </span>
                  </>
                ) : (
                  <span className="truncate text-[11px] text-[var(--text-muted)]">
                    {isCapturingThisSession ? '实时转写中，等待语音输入…' : '暂无转写片段'}
                  </span>
                )}
              </div>
            )}

            {error && (
              <div
                role="alert"
                className="flex items-center justify-between gap-2 border-b border-[var(--danger)]/30 bg-[var(--danger-soft)] px-4 py-1.5 text-[11px] text-[var(--danger)]"
              >
                <span className="truncate">{error}</span>
                <button
                  type="button"
                  onClick={onClearError}
                  className="shrink-0 font-medium underline cursor-pointer"
                >
                  关闭
                </button>
              </div>
            )}

            {shortcutNotice && (
              <div className="flex items-center justify-between gap-2 border-b border-[var(--accent)]/25 bg-[var(--accent-soft)] px-4 py-1.5 text-[11px] text-[var(--accent)]">
                <span className="truncate">{shortcutNotice}</span>
                <button
                  type="button"
                  onClick={onClearShortcutNotice}
                  className="shrink-0 font-medium underline cursor-pointer"
                >
                  知道了
                </button>
              </div>
            )}
          </div>

          {!session ? (
            <div className="flex flex-1 flex-col items-center justify-center p-5 text-center">
              <div ref={emptyContentRef} className="flex flex-col items-center gap-3">
                <p className="text-xs text-[var(--text-secondary)]">当前没有打开的面试会话</p>
                <Button variant="primary" size="sm" onClick={() => void onReturnToMain()}>
                  返回主窗口
                </Button>
              </div>
            </div>
          ) : !displayQa ? (
            <div className="flex flex-1 flex-col justify-center p-5">
              <div
                ref={emptyContentRef}
                className="rounded-lg border border-dashed border-[var(--border-strong)] bg-[var(--bg-subtle)] p-5 text-center"
              >
                <div className="text-[13px] font-semibold text-[var(--text-primary)]">
                  {session.title} · 等待提问
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-[var(--text-secondary)]">
                  {isCapturingThisSession
                    ? `实时监听中，可按 ${settings.shortcuts.quickAnswer || 'Alt + Q'} 或点击顶部闪电按钮立即作答。`
                    : '点击顶部「开始监听」启动实时转写，或按快捷键发起快答。'}
                </p>
              </div>
            </div>
          ) : (
            <FloatingQaBody
              displayQa={displayQa}
              showingStreaming={showingStreaming}
              fontSize={settings.answerFontSize}
              canPrev={canPrev}
              canNext={canNext}
              onPrev={() => setSelectedIndex((idx) => Math.max(0, idx - 1))}
              onNext={() => setSelectedIndex((idx) => Math.min(qaRecords.length - 1, idx + 1))}
              questionHeaderRef={questionHeaderRef}
              scrollRef={answerScrollRef}
              answerContentRef={answerContentRef}
              onScroll={handleAnswerScroll}
            />
          )}
      </main>
    </div>
  )
}
