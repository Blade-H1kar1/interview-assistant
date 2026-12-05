import * as React from 'react'
import {
  AppWindow,
  Camera,
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  FileText,
  GripVertical,
  Loader2,
  SlidersHorizontal,
  Volume2,
  Zap
} from 'lucide-react'
import {
  isAsrConfigReady,
  isLlmConfigReady,
  MAX_FLOATING_OPACITY,
  MIN_FLOATING_OPACITY,
  type AppSettings,
  type AsrConfigSummary,
  type AudioCaptureStatus,
  type AudioChannel,
  type InterviewSessionDetail,
  type LlmConfigSummary,
  type QaRecord
} from '@shared/domain'
import type { InterimTranscriptState, StreamingQaState } from '@renderer/store/use-app-store'
import { MarkdownContent } from '@renderer/components/qa/MarkdownContent'
import { QualityTierBadge } from '@renderer/components/qa/QualityTierBadge'
import { Button } from '@renderer/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@renderer/components/ui/popover'
import { Slider } from '@renderer/components/ui/slider'
import { cn } from '@renderer/lib/cn'

interface FloatingOverlayViewProps {
  detail: InterviewSessionDetail | null
  settings: AppSettings
  llmConfig: LlmConfigSummary
  asrConfig: AsrConfigSummary
  audioCaptureStatus: AudioCaptureStatus
  interimTranscripts: Partial<Record<AudioChannel, InterimTranscriptState>>
  streamingQa: StreamingQaState | null
  busy: boolean
  error: string | null
  shortcutNotice: string | null
  onClearError: () => void
  onClearShortcutNotice: () => void
  onReturnToMain: () => Promise<void>
  onEndSession: (sessionId: string) => Promise<void>
  onQuickAnswer: (sessionId: string) => Promise<void>
  onScreenshotQa: (sessionId?: string) => Promise<void>
  onStartAudioCapture: (sessionId: string) => Promise<void>
  onStopAudioCapture: () => Promise<void>
  onUpdateSettings: (patch: Partial<AppSettings>) => Promise<void>
}

interface FloatingQaBodyProps {
  displayQa: StreamingQaState | QaRecord
  showingStreaming: boolean
  fontSize: number
  questionHeaderRef: React.RefObject<HTMLDivElement | null>
  scrollRef: React.RefObject<HTMLDivElement | null>
  answerContentRef: React.RefObject<HTMLDivElement | null>
  onScroll: () => void
}

function FloatingQaBody({
  displayQa,
  showingStreaming,
  fontSize,
  questionHeaderRef,
  scrollRef,
  answerContentRef,
  onScroll
}: FloatingQaBodyProps): React.JSX.Element {
  const hasBrief = Boolean(displayQa.briefAnswer)
  const detailedContent = displayQa.detailedAnswer || (!hasBrief ? displayQa.rawAnswer : '')

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Question Header */}
      <div ref={questionHeaderRef} className="shrink-0 px-5 pt-4 pb-3">
        <div className="flex items-center gap-2 text-xs">
          <span className="inline-flex items-center gap-1.5 font-medium text-[var(--accent)]">
            <Volume2 className="h-3.5 w-3.5" />
            <span>面试官 · 第 {displayQa.sequenceNo} 题</span>
          </span>
          {displayQa.qualityTier && <QualityTierBadge tier={displayQa.qualityTier} size="xs" />}
          {showingStreaming && (
            <span className="inline-flex items-center gap-1 text-[var(--text-muted)]">
              <Loader2 className="h-3 w-3 animate-spin" />
              <span>正在写答案</span>
            </span>
          )}
        </div>

        <h2 className="mt-1.5 text-[17px] font-semibold leading-snug tracking-tight text-[var(--text-primary)]">
          {displayQa.questionText}
        </h2>
      </div>

      {/* Inner Elevated Answer Card */}
      <div
        ref={scrollRef}
        onScroll={onScroll}
        className="floating-qa-markdown mx-4 mb-4 min-h-0 flex-1 overflow-y-auto rounded-xl border border-[var(--border-subtle)]/70 bg-[var(--bg-surface)] px-5 py-4 shadow-[0_1px_3px_rgba(15,23,42,0.04)]"
      >
        <div ref={answerContentRef}>
          {displayQa.sourceBadges.length > 0 && (
            <div className="mb-3 flex flex-wrap gap-1.5">
              {displayQa.sourceBadges.map((badge) => (
                <span
                  key={badge}
                  className="inline-flex items-center gap-1 rounded-md bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--accent)]"
                >
                  <FileText className="h-3 w-3 shrink-0" />
                  <span>{badge}</span>
                </span>
              ))}
            </div>
          )}

          {hasBrief && (
            <div>
              <MarkdownContent content={displayQa.briefAnswer} fontSize={fontSize} />
            </div>
          )}

          {detailedContent && (
            <div
              className={cn(
                hasBrief && 'mt-3.5 border-t border-[var(--border-subtle)]/80 pt-3.5'
              )}
            >
              {hasBrief && (
                <div className="mb-1.5 text-[11px] font-medium text-[var(--text-muted)]">
                  展开详述
                </div>
              )}
              <MarkdownContent content={detailedContent} fontSize={fontSize} />
            </div>
          )}

          {showingStreaming && !displayQa.rawAnswer && (
            <div className="text-xs text-[var(--text-muted)]">正在等待大模型首字返回…</div>
          )}
        </div>
      </div>
    </div>
  )
}

export function FloatingOverlayView({
  detail,
  settings,
  llmConfig,
  asrConfig,
  audioCaptureStatus,
  interimTranscripts,
  streamingQa,
  busy,
  error,
  shortcutNotice,
  onClearError,
  onClearShortcutNotice,
  onReturnToMain,
  onEndSession,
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
  const isActive = session?.status === 'active'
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

  React.useEffect(() => {
    setSelectedIndex(Math.max(0, qaRecords.length - 1))
  }, [session?.id, qaRecords.length])

  React.useEffect(() => {
    if (!activeStreaming) return
    const container = answerScrollRef.current
    if (!container || !stickToBottomRef.current) return
    container.scrollTop = container.scrollHeight
  }, [activeStreaming?.rawAnswer])

  // Dynamically fit floating window height to rendered content
  React.useEffect(() => {
    if (!window.interviewAssist?.resizeFloatingHeight) return

    let rafId: number | null = null
    const measureAndResize = (): void => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId)
      }
      rafId = requestAnimationFrame(() => {
        rafId = null
        const headerHeight = headerRef.current?.offsetHeight ?? 40
        const bannersHeight = bannersRef.current?.offsetHeight ?? 0
        // Outer padding (py-2 = 16px) + gap-2.5 (10px) + main border (2px)
        const chromeHeight = headerHeight + bannersHeight + 28

        let bodyHeight = 140
        if (displayQa) {
          const qHeaderHeight = questionHeaderRef.current?.offsetHeight ?? 72
          const contentHeight = answerContentRef.current?.offsetHeight ?? 48
          // Inner answer card py-4 (32px) + border (2px) + mb-4 (16px) + 4px breathing room
          bodyHeight = qHeaderHeight + contentHeight + 54
        } else if (emptyContentRef.current) {
          bodyHeight = emptyContentRef.current.offsetHeight + 40
        }

        window.interviewAssist.resizeFloatingHeight(chromeHeight + bodyHeight)
      })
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
      if (rafId !== null) cancelAnimationFrame(rafId)
    }
  }, [
    session?.id,
    displayQa?.questionText,
    displayQa?.rawAnswer,
    selectedIndex,
    error,
    shortcutNotice,
    settings.answerFontSize
  ])

  function handleAnswerScroll(): void {
    const container = answerScrollRef.current
    if (!container) return
    const distanceToBottom = container.scrollHeight - container.scrollTop - container.clientHeight
    stickToBottomRef.current = distanceToBottom < 64
  }

  async function handleToggleCapture(): Promise<void> {
    if (!session || !isActive) return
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
    if (!session || !isActive || !llmReady || activeStreaming) return
    stickToBottomRef.current = true
    await onQuickAnswer(session.id)
  }

  async function handleScreenshotQa(): Promise<void> {
    if (!session || !isActive || !llmReady || activeStreaming || capturingScreenshot) return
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
      : `第 ${displayQa?.sequenceNo ?? selectedIndex + 1} 题`

  return (
    <div
      style={{ opacity: settings.floatingOpacity }}
      className="flex h-full w-full flex-col gap-2.5 bg-transparent px-4 py-2 text-[var(--text-primary)]"
    >
      {/* Centered Floating Pill Top Bar */}
      <header
        ref={headerRef}
        className="app-drag-region mx-auto flex max-w-full shrink-0 items-center gap-2 rounded-full border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5"
      >
        <GripVertical className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />

        <button
          type="button"
          disabled={!session || !isActive || togglingCapture || (!asrReady && !isCapturingThisSession)}
          onClick={() => void handleToggleCapture()}
          title={
            isCapturingThisSession
              ? '点击停止监听'
              : asrReady
                ? '点击开始监听'
                : '请先在设置中配置语音识别密钥'
          }
          className="app-no-drag inline-flex shrink-0 items-center gap-1.5 text-xs font-medium transition-opacity hover:opacity-80 disabled:opacity-50 cursor-pointer"
        >
          {togglingCapture ? (
            <Loader2 className="h-3 w-3 animate-spin text-[var(--status-active-text)]" />
          ) : (
            <span
              className={cn(
                'h-2 w-2 rounded-full',
                isCapturingThisSession
                  ? 'bg-[var(--status-active-text)] animate-pulse'
                  : 'bg-[var(--text-muted)]/60'
              )}
            />
          )}
          <span
            className={cn(
              isCapturingThisSession
                ? 'text-[var(--status-active-text)]'
                : 'text-[var(--text-secondary)]'
            )}
          >
            {isCapturingThisSession ? '正在听面试官说话' : '点击开始监听'}
          </span>
        </button>

        <span className="h-3.5 w-px shrink-0 bg-[var(--border-subtle)]" />

        <span className="shrink-0 text-xs font-medium text-[var(--text-secondary)]">
          {questionCounterLabel}
        </span>

        {/* Compact Utility Actions */}
        <div className="app-no-drag flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            disabled={
              !session ||
              !isActive ||
              !llmReady ||
              Boolean(activeStreaming) ||
              (transcriptSegments.length === 0 && activeInterims.length === 0)
            }
            onClick={() => void handleQuickAnswer()}
            title={`快答（${settings.shortcuts.quickAnswer || '未设置快捷键'}）`}
            aria-label="快答"
            className="inline-flex h-6 w-6 items-center justify-center rounded-full text-[var(--accent)] hover:bg-[var(--accent-soft)] disabled:opacity-35 cursor-pointer"
          >
            <Zap className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            disabled={
              !session || !isActive || !llmReady || Boolean(activeStreaming) || capturingScreenshot
            }
            onClick={() => void handleScreenshotQa()}
            title={
              !llmReady
                ? '请先在设置中配置大模型'
                : `截屏提问（${settings.shortcuts.screenshotQa || '未设置快捷键'}）`
            }
            aria-label="截屏提问"
            className="inline-flex h-6 w-6 items-center justify-center rounded-full text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)] disabled:opacity-35 cursor-pointer"
          >
            {capturingScreenshot ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Camera className="h-3.5 w-3.5" />
            )}
          </button>

          <button
            type="button"
            onClick={() =>
              void onUpdateSettings({
                contentProtectionEnabled: !settings.contentProtectionEnabled
              })
            }
            title={
              settings.contentProtectionEnabled
                ? '防共享屏幕隐身：已开启（点击关闭）'
                : '防共享屏幕隐身：已关闭（点击开启）'
            }
            aria-label="切换防共享屏幕隐身"
            className={cn(
              'inline-flex h-6 w-6 items-center justify-center rounded-full transition-colors cursor-pointer',
              settings.contentProtectionEnabled
                ? 'text-[var(--status-active-text)] hover:bg-[var(--status-active-bg)]'
                : 'text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]'
            )}
          >
            {settings.contentProtectionEnabled ? (
              <EyeOff className="h-3.5 w-3.5" />
            ) : (
              <Eye className="h-3.5 w-3.5" />
            )}
          </button>

          <Popover>
            <PopoverTrigger asChild>
              <button
                type="button"
                title={`调节悬浮透明度（当前 ${opacityPercent}%）`}
                aria-label="调节窗口透明度"
                className="inline-flex h-6 w-6 items-center justify-center rounded-full text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
              </button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-52 p-3">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-[var(--text-primary)]">窗口透明度</span>
                <span className="text-[var(--text-secondary)]">{opacityPercent}%</span>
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
        </div>

        {/* Return to Main Window & End Session Pills */}
        <div className="app-no-drag flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => void onReturnToMain()}
            title={`回到主窗口（${settings.shortcuts.toggleFloating || '未设置快捷键'}）`}
            className="inline-flex items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-subtle)] cursor-pointer"
          >
            <AppWindow className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
            <span>回到主窗口</span>
          </button>

          {session && isActive && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void onEndSession(session.id)}
              title="结束面试并回到主窗口复盘"
              className="inline-flex items-center gap-1.5 rounded-full bg-[var(--text-primary)] px-3 py-1 text-xs font-medium text-[var(--bg-surface)] transition-opacity hover:opacity-90 disabled:opacity-40 cursor-pointer"
            >
              <span className="h-2 w-2 rounded-[2px] bg-current" />
              <span>结束</span>
            </button>
          )}
        </div>
      </header>

      {/* Main Floating Rounded Focus Card */}
      <div className="relative flex min-h-0 flex-1">
        {canPrev && (
          <button
            type="button"
            aria-label="上一题"
            title="上一题"
            onClick={() => setSelectedIndex((idx) => Math.max(0, idx - 1))}
            className="absolute left-0 top-1/2 z-10 flex h-8 w-8 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)] cursor-pointer"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
        )}

        {canNext && (
          <button
            type="button"
            aria-label="下一题"
            title="下一题"
            onClick={() => setSelectedIndex((idx) => Math.min(qaRecords.length - 1, idx + 1))}
            className="absolute right-0 top-1/2 z-10 flex h-8 w-8 translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)] cursor-pointer"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        )}

        <main className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-canvas)]">
          <div ref={bannersRef} className="shrink-0">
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
                <p className="text-xs text-[var(--text-secondary)]">当前没有活跃的面试会话</p>
                <Button variant="primary" size="sm" onClick={() => void onReturnToMain()}>
                  回到主窗口
                </Button>
              </div>
            </div>
          ) : !displayQa ? (
            <div className="flex flex-1 flex-col justify-center p-5">
              <div
                ref={emptyContentRef}
                className="rounded-xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-surface)] p-6 text-center"
              >
                <div className="text-sm font-semibold text-[var(--text-primary)]">
                  {session.title} · 等待首个提问
                </div>
                <p className="mt-2 text-xs leading-relaxed text-[var(--text-secondary)]">
                  {isCapturingThisSession
                    ? `正在实时监听，可按 ${settings.shortcuts.quickAnswer || 'Alt+Q'} 或点击顶部闪电按钮立即生成回答。`
                    : '点击顶部「点击开始监听」开启实时转写，或按快捷快答发起解答。'}
                </p>
              </div>
            </div>
          ) : (
            <FloatingQaBody
              displayQa={displayQa}
              showingStreaming={showingStreaming}
              fontSize={settings.answerFontSize}
              questionHeaderRef={questionHeaderRef}
              scrollRef={answerScrollRef}
              answerContentRef={answerContentRef}
              onScroll={handleAnswerScroll}
            />
          )}
        </main>
      </div>
    </div>
  )
}
