import * as React from 'react'
import {
  Camera,
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  GripHorizontal,
  Loader2,
  Maximize2,
  Radio,
  SlidersHorizontal,
  Square,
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
import { Badge } from '@renderer/components/ui/badge'
import { Button } from '@renderer/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@renderer/components/ui/popover'
import { Slider } from '@renderer/components/ui/slider'
import { cn } from '@renderer/lib/cn'

interface FloatingQaCardProps {
  displayQa: StreamingQaState | QaRecord
  showingStreaming: boolean
  selectedIndex: number
  totalRecords: number
  fontSize: number
  onPrev: () => void
  onNext: () => void
}

function FloatingQaCard({
  displayQa,
  showingStreaming,
  selectedIndex,
  totalRecords,
  fontSize,
  onPrev,
  onNext
}: FloatingQaCardProps): React.JSX.Element {
  const detailedContent = displayQa.detailedAnswer || (!displayQa.briefAnswer ? displayQa.rawAnswer : '')

  return (
    <article className="space-y-3">
      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge tone="accent">第 {displayQa.sequenceNo} 题</Badge>
            {showingStreaming && (
              <Badge tone="active">
                <Loader2 className="h-3 w-3 animate-spin" />
                <span>流式生成中</span>
              </Badge>
            )}
          </div>

          <div className="flex items-center gap-0.5">
            <Button
              variant="ghost"
              size="icon"
              className="h-6 w-6"
              aria-label="上一题"
              title="上一题"
              disabled={showingStreaming || selectedIndex <= 0}
              onClick={onPrev}
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="h-6 w-6"
              aria-label="下一题"
              title="下一题"
              disabled={showingStreaming || selectedIndex >= totalRecords - 1}
              onClick={onNext}
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>

        {displayQa.sourceBadges.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1">
            {displayQa.sourceBadges.map((badge) => (
              <Badge key={badge} tone="neutral">
                {badge}
              </Badge>
            ))}
          </div>
        )}

        <h2 className="mt-2 text-sm font-semibold leading-snug text-[var(--text-primary)]">
          {displayQa.questionText}
        </h2>
      </div>

      {displayQa.briefAnswer && (
        <div className="rounded-xl border border-[var(--accent)]/30 bg-[var(--accent-soft)]/50 p-3.5">
          <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-[var(--accent)]">
            核心要点
          </div>
          <MarkdownContent content={displayQa.briefAnswer} fontSize={fontSize} />
        </div>
      )}

      {detailedContent && (
        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5">
          {displayQa.briefAnswer && (
            <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
              展开详述
            </div>
          )}
          <MarkdownContent content={detailedContent} fontSize={fontSize} />
        </div>
      )}

      {showingStreaming && !displayQa.rawAnswer && (
        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5 text-xs text-[var(--text-muted)]">
          正在等待大模型首字返回…
        </div>
      )}
    </article>
  )
}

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
  const answerScrollRef = React.useRef<HTMLDivElement | null>(null)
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

  React.useEffect(() => {
    setSelectedIndex(Math.max(0, qaRecords.length - 1))
  }, [session?.id, qaRecords.length])

  React.useEffect(() => {
    if (!activeStreaming) return
    const container = answerScrollRef.current
    if (!container || !stickToBottomRef.current) return
    container.scrollTop = container.scrollHeight
  }, [activeStreaming?.rawAnswer])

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

  const opacityPercent = Math.round(settings.floatingOpacity * 100)

  return (
    <div className="flex h-full w-full flex-col overflow-hidden border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Frameless Draggable Top Bar */}
      <header className="app-drag-region flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5">
        <div className="flex min-w-0 items-center gap-1.5">
          <GripHorizontal className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />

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
            className={cn(
              'app-no-drag inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium transition-colors cursor-pointer disabled:opacity-50',
              isCapturingThisSession
                ? 'bg-[var(--status-active-bg)] text-[var(--status-active-text)]'
                : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            )}
          >
            {togglingCapture ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : isCapturingThisSession ? (
              <span className="h-1.5 w-1.5 rounded-full bg-current animate-pulse" />
            ) : (
              <Radio className="h-3 w-3" />
            )}
            <span>{isCapturingThisSession ? '监听中' : '未监听'}</span>
          </button>

          <span className="truncate text-[11px] font-medium text-[var(--text-secondary)]">
            {totalCount === 0
              ? '0 / 0 题'
              : showingStreaming
                ? `第 ${displayQa?.sequenceNo ?? 0} / ${totalCount} 题`
                : `第 ${selectedIndex + 1} / ${qaRecords.length} 题`}
          </span>
        </div>

        <div className="app-no-drag flex shrink-0 items-center gap-1">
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
            className="inline-flex items-center gap-1 rounded-md bg-[var(--accent-soft)] px-2 py-1 text-[11px] font-medium text-[var(--accent)] transition-opacity hover:opacity-90 disabled:opacity-40 cursor-pointer"
          >
            <Zap className="h-3 w-3" />
            <span>快答</span>
          </button>

          <button
            type="button"
            disabled={!session || !isActive}
            onClick={() => void onScreenshotQa(session?.id)}
            title={`截屏提问（${settings.shortcuts.screenshotQa || '未设置快捷键'}）`}
            className="inline-flex h-6 w-6 items-center justify-center rounded-md text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)] disabled:opacity-40 cursor-pointer"
            aria-label="截屏提问"
          >
            <Camera className="h-3.5 w-3.5" />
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
              'inline-flex h-6 w-6 items-center justify-center rounded-md transition-colors cursor-pointer',
              settings.contentProtectionEnabled
                ? 'bg-[var(--status-active-bg)] text-[var(--status-active-text)]'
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
                className="inline-flex h-6 w-6 items-center justify-center rounded-md text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)] cursor-pointer"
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

          <button
            type="button"
            onClick={() => void onReturnToMain()}
            title={`回到主窗口（${settings.shortcuts.toggleFloating || '未设置快捷键'}）`}
            className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
          >
            <Maximize2 className="h-3 w-3" />
            <span>回到主窗口</span>
          </button>

          {session && isActive && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void onEndSession(session.id)}
              title="结束面试并回到主窗口复盘"
              className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-[var(--danger)] hover:bg-[var(--danger-soft)] disabled:opacity-40 cursor-pointer"
            >
              <Square className="h-3 w-3" />
              <span>结束</span>
            </button>
          )}
        </div>
      </header>

      {error && (
        <div
          role="alert"
          className="flex items-center justify-between gap-2 border-b border-[var(--danger)]/30 bg-[var(--danger-soft)] px-3 py-1.5 text-[11px] text-[var(--danger)]"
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
        <div className="flex items-center justify-between gap-2 border-b border-[var(--accent)]/25 bg-[var(--accent-soft)] px-3 py-1.5 text-[11px] text-[var(--accent)]">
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

      {/* Focus Q&A Card */}
      <div
        ref={answerScrollRef}
        onScroll={handleAnswerScroll}
        className="flex-1 overflow-y-auto p-3"
      >
        {!session ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 text-center">
            <p className="text-xs text-[var(--text-secondary)]">当前没有活跃的面试会话</p>
            <Button variant="primary" size="sm" onClick={() => void onReturnToMain()}>
              回到主窗口
            </Button>
          </div>
        ) : !displayQa ? (
          <div className="rounded-xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-surface)] p-5 text-center">
            <div className="text-xs font-semibold text-[var(--text-primary)]">
              {session.title} · 等待首个提问
            </div>
            <p className="mt-1.5 text-[11px] leading-relaxed text-[var(--text-secondary)]">
              {isCapturingThisSession
                ? `正在实时监听，可按 ${settings.shortcuts.quickAnswer || 'Alt+Q'} 或点击顶部「快答」立即生成回答。`
                : '点击顶部「未监听」开启实时转写，或按快捷快答发起解答。'}
            </p>
          </div>
        ) : (
          <FloatingQaCard
            displayQa={displayQa}
            showingStreaming={showingStreaming}
            selectedIndex={selectedIndex}
            totalRecords={qaRecords.length}
            fontSize={settings.answerFontSize}
            onPrev={() => setSelectedIndex((idx) => Math.max(0, idx - 1))}
            onNext={() => setSelectedIndex((idx) => Math.min(qaRecords.length - 1, idx + 1))}
          />
        )}
      </div>
    </div>
  )
}
