import * as React from 'react'
import {
  ArrowLeft,
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Eye,
  EyeOff,
  Headphones,
  Image as ImageIcon,
  List,
  Loader2,
  MessageSquareText,
  Mic,
  MicOff,
  PictureInPicture2,
  Pin,
  Play,
  Radio,
  Send,
  Settings,
  SlidersHorizontal,
  Square,
  Trash2,
  X,
  Zap
} from 'lucide-react'
import {
  formatTimestampMs,
  isAsrConfigReady,
  isLlmConfigReady,
  isMicTranscriptionRequired,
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
  type KnowledgeBase,
  type LlmConfigSummary,
  type Resume,
  type Speaker,
  type UpdateInterviewSessionInput
} from '@shared/domain'
import type { InterimTranscriptState, StreamingQaState } from '@renderer/store/use-app-store'
import { AnswerPreferencesDialog } from '@renderer/components/qa/AnswerPreferencesDialog'
import { MarkdownContent } from '@renderer/components/qa/MarkdownContent'
import { QualityTierBadge } from '@renderer/components/qa/QualityTierBadge'
import { Badge } from '@renderer/components/ui/badge'
import { Button } from '@renderer/components/ui/button'
import { Switch } from '@renderer/components/ui/switch'
import { Textarea } from '@renderer/components/ui/textarea'
import { cn } from '@renderer/lib/cn'
import { MarkdownExportPopover } from './MarkdownExportPopover'

interface SessionWorkbenchViewProps {
  detail: InterviewSessionDetail
  resumes: Resume[]
  knowledgeBases: KnowledgeBase[]
  settings: AppSettings
  llmConfig: LlmConfigSummary
  asrConfig: AsrConfigSummary
  audioCaptureStatus: AudioCaptureStatus
  interimTranscripts: Partial<Record<AudioChannel, InterimTranscriptState>>
  streamingQa: StreamingQaState | null
  busy: boolean
  onBack: () => void
  onOpenSettings: () => void
  onUpdateSettings: (patch: Partial<AppSettings>) => Promise<void>
  onUpdateSession: (id: string, input: UpdateInterviewSessionInput) => Promise<void>
  onEndSession: (id: string) => Promise<void>
  onResumeSession: (id: string) => Promise<void>
  onAskQuestion: (input: AskQuestionInput) => Promise<void>
  onQuickAnswer: (sessionId: string) => Promise<void>
  onDeleteQaRecord: (sessionId: string, qaRecordId: string) => Promise<void>
  onDeleteTranscriptSegment: (sessionId: string, segmentId: string) => Promise<void>
  onTriggerScreenshotQa: (sessionId?: string) => Promise<void>
  onExportSessionMarkdown: (
    input: ExportSessionMarkdownInput
  ) => Promise<ExportSessionMarkdownResult | null>
  onEnterFloatingMode: (sessionId: string) => Promise<void>
  onStartAudioCapture: (sessionId: string) => Promise<void>
  onStopAudioCapture: () => Promise<void>
}

const SPEAKER_BADGE_CLASS: Record<Speaker, string> = {
  interviewer: 'bg-[var(--accent-soft)] text-[var(--accent)]',
  me: 'bg-[var(--status-active-bg)] text-[var(--status-active-text)]',
  unknown: 'bg-[var(--bg-subtle)] text-[var(--text-secondary)]'
}

export function SessionWorkbenchView({
  detail,
  resumes,
  knowledgeBases,
  settings,
  llmConfig,
  asrConfig,
  audioCaptureStatus,
  interimTranscripts,
  streamingQa,
  busy,
  onBack,
  onOpenSettings,
  onUpdateSettings,
  onUpdateSession,
  onEndSession,
  onResumeSession,
  onAskQuestion,
  onQuickAnswer,
  onDeleteQaRecord,
  onDeleteTranscriptSegment,
  onTriggerScreenshotQa,
  onExportSessionMarkdown,
  onEnterFloatingMode,
  onStartAudioCapture,
  onStopAudioCapture
}: SessionWorkbenchViewProps): React.JSX.Element {
  const { session, transcriptSegments, qaRecords } = detail
  const [prefsOpen, setPrefsOpen] = React.useState(false)
  const [questionInput, setQuestionInput] = React.useState('')
  const [pastedImageDataUrl, setPastedImageDataUrl] = React.useState<string | null>(null)
  const [capturingScreenshot, setCapturingScreenshot] = React.useState(false)
  const [currentRecordImageUrl, setCurrentRecordImageUrl] = React.useState<string | null>(null)
  const [selectedIndex, setSelectedIndex] = React.useState(Math.max(0, qaRecords.length - 1))
  const [togglingCapture, setTogglingCapture] = React.useState(false)
  const [copiedSegmentId, setCopiedSegmentId] = React.useState<string | null>(null)
  const answerScrollRef = React.useRef<HTMLDivElement | null>(null)
  const transcriptScrollRef = React.useRef<HTMLDivElement | null>(null)
  const questionListScrollRef = React.useRef<HTMLDivElement | null>(null)
  const stickToBottomRef = React.useRef(true)
  const prevQaCountRef = React.useRef(qaRecords.length)
  const prevSessionIdRef = React.useRef(session.id)

  const activeStreaming = streamingQa && streamingQa.sessionId === session.id ? streamingQa : null
  const isActive = session.status === 'active'
  const llmReady = isLlmConfigReady(llmConfig)
  const asrReady = isAsrConfigReady(asrConfig)
  const isCapturingThisSession =
    audioCaptureStatus.active && audioCaptureStatus.sessionId === session.id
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
  React.useEffect(() => {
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
    if ((!trimmed && !attachedImage) || activeStreaming || !isActive) return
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
    if (!isActive || Boolean(activeStreaming)) return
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
    if (!isActive || !llmReady || activeStreaming || capturingScreenshot) return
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
    if (!isActive || !llmReady || activeStreaming || !text.trim()) return
    stickToBottomRef.current = true
    await onAskQuestion({
      sessionId: session.id,
      questionText: text.trim(),
      triggerType: 'manual',
      segmentId
    })
  }

  async function handleManualQuickAnswer(): Promise<void> {
    if (!isActive || !llmReady || activeStreaming) return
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

  const linkedResume = session.resumeId
    ? resumes.find((item) => item.id === session.resumeId) ?? null
    : null
  const mountedKbs = knowledgeBases.filter((kb) => session.mountedKbIds.includes(kb.id))

  const contextItems = [
    session.company && `公司：${session.company}`,
    session.position && `职位：${session.position}`,
    session.techStack && `技术栈：${session.techStack}`,
    linkedResume && `简历：${linkedResume.title}`,
    mountedKbs.length > 0 && `知识库：${mountedKbs.map((kb) => kb.name).join('、')}`
  ].filter(Boolean) as string[]

  const showingStreaming = Boolean(activeStreaming)
  const safeSelectedIndex =
    qaRecords.length > 0 ? Math.max(0, Math.min(selectedIndex, qaRecords.length - 1)) : 0
  const currentRecord = !showingStreaming && qaRecords.length > 0 ? qaRecords[safeSelectedIndex] : null
  const displayQa = activeStreaming ?? currentRecord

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
      <header className="flex items-center justify-between gap-3 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-2.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <Button variant="ghost" size="sm" onClick={onBack} className="shrink-0">
            <ArrowLeft className="h-4 w-4" />
            <span>返回列表</span>
          </Button>
          <div className="h-4 w-px shrink-0 bg-[var(--border-subtle)]" />
          <div className="flex min-w-0 items-center gap-2">
            <h1 className="truncate text-sm font-semibold text-[var(--text-primary)]">
              {session.title}
            </h1>
            <Badge tone={isActive ? 'active' : 'ended'} className="shrink-0 whitespace-nowrap">
              {isActive ? '实时辅助态' : '复盘态'}
            </Badge>
            <button
              type="button"
              disabled={!isActive || busy}
              onClick={() => void handleToggleCaptureMode()}
              title="点击一键切换双路模式 / 单麦模式"
              className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:opacity-50 cursor-pointer"
            >
              {session.captureMode === 'dual' ? (
                <Headphones className="h-3 w-3" />
              ) : (
                <Mic className="h-3 w-3" />
              )}
              <span>{session.captureMode === 'dual' ? '双路模式' : '单麦模式'}</span>
            </button>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {isActive && (
            <>
              <Button
                variant={isCapturingThisSession ? 'secondary' : 'primary'}
                size="sm"
                disabled={togglingCapture || (!asrReady && !isCapturingThisSession)}
                title={!asrReady ? '请先在设置中配置语音识别密钥' : undefined}
                onClick={() => void handleToggleCapture()}
              >
                {togglingCapture ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : isCapturingThisSession ? (
                  <MicOff className="h-3.5 w-3.5 text-[var(--danger)]" />
                ) : (
                  <Radio className="h-3.5 w-3.5" />
                )}
                <span>{isCapturingThisSession ? '停止监听' : '开始监听'}</span>
              </Button>

              <Button
                variant="secondary"
                size="sm"
                disabled={!llmReady || Boolean(activeStreaming) || capturingScreenshot}
                title={
                  !llmReady
                    ? '请先在设置中配置大模型'
                    : `瞬时隐藏本窗口并截取屏幕发送给大模型解答（${settings.shortcuts.screenshotQa || '未设置快捷键'}）`
                }
                onClick={() => void handleScreenshotQaClick()}
              >
                {capturingScreenshot ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--accent)]" />
                ) : (
                  <Camera className="h-3.5 w-3.5 text-[var(--accent)]" />
                )}
                <span>截屏提问</span>
              </Button>

              <Button
                variant="secondary"
                size="sm"
                disabled={
                  !llmReady ||
                  Boolean(activeStreaming) ||
                  (transcriptSegments.length === 0 && activeInterims.length === 0)
                }
                title={`抓取最新未答转写片段立即发起解答（${settings.shortcuts.quickAnswer || '未设置快捷键'}）`}
                onClick={() => void handleManualQuickAnswer()}
              >
                <Zap className="h-3.5 w-3.5 text-[var(--accent)]" />
                <span>手动快答</span>
              </Button>

              <Button
                variant="secondary"
                size="sm"
                title={`切换至悬浮模式（${settings.shortcuts.toggleFloating || '未设置快捷键'}）`}
                onClick={() => void onEnterFloatingMode(session.id)}
              >
                <PictureInPicture2 className="h-3.5 w-3.5" />
                <span>悬浮模式</span>
              </Button>
            </>
          )}

          <Button variant="secondary" size="sm" onClick={() => setPrefsOpen(true)}>
            <SlidersHorizontal className="h-3.5 w-3.5" />
            <span>答题设置</span>
          </Button>

          <div className="mx-0.5 h-4 w-px bg-[var(--border-subtle)]" />

          {/* Compact Desktop Privacy & Pin Toggles (replaces hidden sidebar controls) */}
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
              'inline-flex h-8 w-8 items-center justify-center rounded-lg border transition-colors cursor-pointer',
              settings.contentProtectionEnabled
                ? 'border-[var(--status-active-text)]/30 bg-[var(--status-active-bg)] text-[var(--status-active-text)]'
                : 'border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
            )}
          >
            {settings.contentProtectionEnabled ? (
              <EyeOff className="h-4 w-4" />
            ) : (
              <Eye className="h-4 w-4" />
            )}
          </button>

          <button
            type="button"
            onClick={() => void onUpdateSettings({ alwaysOnTop: !settings.alwaysOnTop })}
            title={settings.alwaysOnTop ? '窗口置顶：已开启（点击关闭）' : '窗口置顶：已关闭（点击开启）'}
            aria-label="切换窗口置顶"
            className={cn(
              'inline-flex h-8 w-8 items-center justify-center rounded-lg border transition-colors cursor-pointer',
              settings.alwaysOnTop
                ? 'border-[var(--accent)]/40 bg-[var(--accent-soft)] text-[var(--accent)]'
                : 'border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
            )}
          >
            <Pin className="h-4 w-4" />
          </button>

          <div className="mx-0.5 h-4 w-px bg-[var(--border-subtle)]" />

          {isActive ? (
            <Button
              variant="secondary"
              size="sm"
              disabled={busy}
              onClick={() => void onEndSession(session.id)}
            >
              <Square className="h-3.5 w-3.5" />
              <span>结束面试</span>
            </Button>
          ) : (
            <>
              <MarkdownExportPopover
                sessionId={session.id}
                disabled={busy}
                onExport={onExportSessionMarkdown}
              />

              <Button
                variant="primary"
                size="sm"
                disabled={busy}
                onClick={() => void onResumeSession(session.id)}
              >
                <Play className="h-3.5 w-3.5" />
                <span>继续面试</span>
              </Button>
            </>
          )}
        </div>
      </header>

      {/* Read-only Job Context & Linked Materials Summary Strip */}
      {contextItems.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-4 py-1.5 text-xs text-[var(--text-secondary)]">
          {contextItems.map((item) => (
            <span key={item} className="truncate">
              {item}
            </span>
          ))}
        </div>
      )}

      {/* Three-Column Workbench Body: Left (Question List) | Center (Focus Q&A) | Right (Transcripts + Input) */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Column 1 (Left): Question List */}
        <aside
          aria-label="问题列"
          className="flex w-60 shrink-0 flex-col border-r border-[var(--border-subtle)] bg-[var(--bg-surface)]"
        >
          <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-3.5 py-2.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
              <List className="h-3.5 w-3.5 text-[var(--accent)]" />
              <span>问题列</span>
            </div>
            <span className="text-[11px] text-[var(--text-muted)]">共 {totalCount} 题</span>
          </div>

          <div ref={questionListScrollRef} className="flex-1 overflow-y-auto p-2">
            {qaRecords.length === 0 && !activeStreaming ? (
              <div className="rounded-lg border border-dashed border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3.5 text-xs leading-relaxed text-[var(--text-muted)]">
                暂无问答记录。触发提问后将在此列出全部题目，点击即可快速切换回看。
              </div>
            ) : (
              <div className="space-y-1">
                {qaRecords.map((record, index) => {
                  const selected = !showingStreaming && index === safeSelectedIndex
                  return (
                    <div
                      key={record.id}
                      className={cn(
                        'group flex items-start gap-1.5 rounded-lg border px-2.5 py-2 transition-colors',
                        selected
                          ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                          : 'border-transparent hover:border-[var(--border-subtle)] hover:bg-[var(--bg-subtle)]'
                      )}
                    >
                      <button
                        type="button"
                        onClick={() => setSelectedIndex(index)}
                        className="min-w-0 flex-1 text-left cursor-pointer"
                      >
                        <div className="flex items-center gap-1.5">
                          <span
                            className={cn(
                              'shrink-0 text-[11px] font-semibold',
                              selected ? 'text-[var(--accent)]' : 'text-[var(--text-secondary)]'
                            )}
                          >
                            #{record.sequenceNo}
                          </span>
                          {record.qualityTier && (
                            <QualityTierBadge tier={record.qualityTier} size="xs" />
                          )}
                        </div>
                        <p className="mt-1 line-clamp-2 text-xs leading-snug text-[var(--text-primary)]">
                          {record.questionText}
                        </p>
                      </button>

                      <button
                        type="button"
                        title="直接删除该问答记录"
                        aria-label={`删除第 ${record.sequenceNo} 题`}
                        onClick={(e) => {
                          e.stopPropagation()
                          void onDeleteQaRecord(session.id, record.id)
                        }}
                        className="mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded text-[var(--text-muted)] opacity-0 transition-opacity hover:bg-[var(--danger-soft)] hover:text-[var(--danger)] group-hover:opacity-100 focus:opacity-100 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )
                })}

                {activeStreaming && (
                  <div className="rounded-lg border border-dashed border-[var(--accent)] bg-[var(--accent-soft)]/50 px-2.5 py-2">
                    <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[var(--accent)]">
                      <Loader2 className="h-3 w-3 animate-spin shrink-0" />
                      <span>#{activeStreaming.sequenceNo}</span>
                      {activeStreaming.qualityTier && (
                        <QualityTierBadge tier={activeStreaming.qualityTier} size="xs" />
                      )}
                    </div>
                    <p className="mt-1 line-clamp-2 text-xs leading-snug text-[var(--text-primary)]">
                      {activeStreaming.questionText}
                    </p>
                  </div>
                )}
              </div>
            )}
          </div>
        </aside>

        {/* Column 2 (Center): Focus Q&A Area */}
        <section
          aria-label="焦点问答"
          className="flex min-w-0 flex-1 flex-col overflow-hidden bg-[var(--bg-canvas)]"
        >
          <div className="flex items-center justify-between gap-3 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-5 py-2.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
              <MessageSquareText className="h-3.5 w-3.5 text-[var(--accent)]" />
              <span>焦点问答</span>
            </div>

            <div className="flex items-center gap-1">
              <Button
                variant="ghost"
                size="icon"
                aria-label="上一题"
                title="上一题"
                disabled={showingStreaming || safeSelectedIndex <= 0}
                onClick={() => setSelectedIndex((idx) => Math.max(0, idx - 1))}
              >
                <ChevronLeft className="h-4 w-4" />
              </Button>

              <span className="min-w-[74px] text-center text-xs text-[var(--text-secondary)]">
                {totalCount === 0
                  ? '0 / 0 题'
                  : showingStreaming
                    ? `第 ${displayQa?.sequenceNo ?? 0} / ${totalCount} 题`
                    : `第 ${safeSelectedIndex + 1} / ${qaRecords.length} 题`}
              </span>

              <Button
                variant="ghost"
                size="icon"
                aria-label="下一题"
                title="下一题"
                disabled={showingStreaming || safeSelectedIndex >= qaRecords.length - 1}
                onClick={() =>
                  setSelectedIndex((idx) => Math.min(qaRecords.length - 1, idx + 1))
                }
              >
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>
          </div>

          <div
            ref={answerScrollRef}
            onScroll={handleAnswerScroll}
            className="flex-1 overflow-y-auto px-6 py-5"
          >
            {!displayQa ? (
              <div className="mx-auto mt-14 max-w-lg rounded-xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-surface)] p-7 text-center">
                <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                  {isActive ? '等待首个提问触发' : '本场面试会话暂无问答记录'}
                </h2>
                <p className="mt-2 text-xs leading-relaxed text-[var(--text-secondary)]">
                  {isActive
                    ? '开启顶部实时监听，或在右下角输入面试官的问题与贴图发送后，此处将以清晰阅读器排版流式输出回答。'
                    : '当前处于复盘态，已持久化保存本场面试会话的岗位上下文、转写片段与问答记录。'}
                </p>
              </div>
            ) : (
              <article className="mx-auto max-w-3xl space-y-4">
                <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Badge tone="accent">第 {displayQa.sequenceNo} 题</Badge>
                      {displayQa.qualityTier && (
                        <QualityTierBadge tier={displayQa.qualityTier} size="sm" />
                      )}
                      {showingStreaming && (
                        <Badge tone="active">
                          <Loader2 className="h-3 w-3 animate-spin" />
                          <span>流式生成中</span>
                        </Badge>
                      )}
                    </div>
                    {displayQa.sourceBadges.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {displayQa.sourceBadges.map((badge) => (
                          <Badge key={badge} tone="neutral">
                            {badge}
                          </Badge>
                        ))}
                      </div>
                    )}
                  </div>

                  <h2 className="mt-3 text-base font-semibold leading-snug text-[var(--text-primary)]">
                    {displayQa.questionText}
                  </h2>

                  {!showingStreaming && currentRecordImageUrl && (
                    <div className="mt-3 overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2">
                      <img
                        src={currentRecordImageUrl}
                        alt="提问截图"
                        className="max-h-64 w-auto rounded object-contain"
                      />
                    </div>
                  )}
                </div>

                {displayQa.briefAnswer ? (
                  <div className="rounded-xl border border-[var(--accent)]/30 bg-[var(--accent-soft)]/50 p-5">
                    <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-[var(--accent)]">
                      核心要点
                    </div>
                    <MarkdownContent
                      content={displayQa.briefAnswer}
                      fontSize={settings.answerFontSize}
                    />
                  </div>
                ) : null}

                {(displayQa.detailedAnswer || (!displayQa.briefAnswer && displayQa.rawAnswer)) && (
                  <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5">
                    {displayQa.briefAnswer && (
                      <div className="mb-2.5 text-xs font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
                        展开详述
                      </div>
                    )}
                    <MarkdownContent
                      content={displayQa.detailedAnswer || displayQa.rawAnswer}
                      fontSize={settings.answerFontSize}
                    />
                  </div>
                )}

                {showingStreaming && !displayQa.rawAnswer && (
                  <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 text-xs text-[var(--text-muted)]">
                    正在等待大模型首字返回…
                  </div>
                )}
              </article>
            )}
          </div>
        </section>

        {/* Column 3 (Right): Transcript Timeline + Manual Question Input */}
        <section
          aria-label="对话记录"
          className="flex w-[32%] min-w-[290px] max-w-[400px] shrink-0 flex-col border-l border-[var(--border-subtle)] bg-[var(--bg-surface)]"
        >
          <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-4 py-2.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
              <Mic className="h-3.5 w-3.5 text-[var(--accent)]" />
              <span>对话记录</span>
              {isCapturingThisSession && (
                <span className="inline-flex items-center gap-1 rounded-full bg-[var(--status-active-bg)] px-2 py-0.5 text-[10px] font-medium text-[var(--status-active-text)]">
                  <span className="h-1.5 w-1.5 rounded-full bg-current animate-pulse" />
                  监听中
                </span>
              )}
            </div>
            <span className="text-[11px] text-[var(--text-muted)]">
              共 {transcriptSegments.length} 条
            </span>
          </div>

          {isActive && session.captureMode === 'dual' && (
            <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-4 py-2 text-[11px] text-[var(--text-secondary)]">
              <span>
                {settings.keywordTriggerEnabled
                  ? '同时转写我的发言（触发词触发已自动启用）'
                  : '同时转写我的发言（关闭可省一半识别费用）'}
              </span>
              <Switch
                aria-label="同时转写我的发言"
                checked={isMicTranscriptionRequired(settings)}
                disabled={settings.keywordTriggerEnabled}
                onCheckedChange={(checked) => void onUpdateSettings({ transcribeMyVoice: checked })}
              />
            </div>
          )}

          <div ref={transcriptScrollRef} className="flex-1 overflow-y-auto p-3.5">
            {transcriptSegments.length === 0 && activeInterims.length === 0 ? (
              <div className="space-y-3 rounded-lg border border-dashed border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-4 text-xs leading-relaxed text-[var(--text-secondary)]">
                <p>
                  {isActive
                    ? '点击顶部「开始监听」启动实时语音转写，转写片段将按时间轴持续追加并标注说话人（面试官 / 我 / 未区分）。原始音频仅驻留内存，绝不落盘。'
                    : '当前面试会话暂无保存的转写片段。点击右上角「继续面试」可随时恢复实时辅助。'}
                </p>
                {isActive && !asrReady && (
                  <Button variant="secondary" size="sm" onClick={onOpenSettings}>
                    <Settings className="h-3.5 w-3.5" />
                    <span>前往配置语音识别</span>
                  </Button>
                )}
              </div>
            ) : (
              <div className="space-y-2.5">
                {transcriptSegments.map((segment) => (
                  <div
                    key={segment.id}
                    className="group rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3"
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--text-muted)]">
                      <div className="flex items-center gap-1.5">
                        <span
                          className={cn(
                            'rounded px-1.5 py-0.5 text-[10px] font-medium',
                            SPEAKER_BADGE_CLASS[segment.speaker]
                          )}
                        >
                          {SPEAKER_LABEL[segment.speaker]}
                        </span>
                        <span>{formatTimestampMs(segment.startMs)}</span>
                      </div>

                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => void handleCopySegment(segment.id, segment.text)}
                          title="复制转写片段"
                          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)] cursor-pointer"
                        >
                          {copiedSegmentId === segment.id ? (
                            <>
                              <Check className="h-3 w-3 text-[var(--status-active-text)]" />
                              <span className="text-[var(--status-active-text)]">已复制</span>
                            </>
                          ) : (
                            <>
                              <Copy className="h-3 w-3" />
                              <span>复制</span>
                            </>
                          )}
                        </button>

                        {isActive && (
                          <button
                            type="button"
                            disabled={!llmReady || Boolean(activeStreaming)}
                            onClick={() => void handleQuickAnswerSegment(segment.id, segment.text)}
                            title={!llmReady ? '请先在设置中配置大模型' : '基于该转写片段立即作答'}
                            className="inline-flex items-center gap-1 rounded bg-[var(--accent-soft)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--accent)] transition-opacity hover:opacity-90 disabled:opacity-40 cursor-pointer"
                          >
                            <Zap className="h-3 w-3" />
                            <span>快答</span>
                          </button>
                        )}

                        <button
                          type="button"
                          title="直接删除该转写片段"
                          aria-label="删除转写片段"
                          onClick={() => void onDeleteTranscriptSegment(session.id, segment.id)}
                          className="inline-flex h-5 w-5 items-center justify-center rounded text-[var(--text-muted)] opacity-0 transition-opacity hover:bg-[var(--danger-soft)] hover:text-[var(--danger)] group-hover:opacity-100 focus:opacity-100 cursor-pointer"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                    <p className="mt-1.5 text-xs leading-relaxed text-[var(--text-primary)]">
                      {segment.text}
                    </p>
                  </div>
                ))}

                {activeInterims.map((interim) => (
                  <div
                    key={`interim-${interim.channel}`}
                    className="rounded-lg border border-dashed border-[var(--accent)]/50 bg-[var(--accent-soft)]/40 p-3"
                  >
                    <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                      <span
                        className={cn(
                          'rounded px-1.5 py-0.5 text-[10px] font-medium',
                          SPEAKER_BADGE_CLASS[interim.speaker]
                        )}
                      >
                        {SPEAKER_LABEL[interim.speaker]} · 识别中
                      </span>
                      <span>{formatTimestampMs(interim.startMs)}</span>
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
          <div className="border-t border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3">
            {!llmReady && isActive ? (
              <div className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2.5 text-xs text-[var(--text-secondary)]">
                <span>尚未配置大模型与密钥</span>
                <Button variant="primary" size="sm" onClick={onOpenSettings}>
                  <Settings className="h-3.5 w-3.5" />
                  <span>前往设置</span>
                </Button>
              </div>
            ) : (
              <div className="space-y-2">
                {pastedImageDataUrl && (
                  <div className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <img
                        src={pastedImageDataUrl}
                        alt="待发送的粘贴截图"
                        className="h-12 w-16 shrink-0 rounded border border-[var(--border-subtle)] object-cover"
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1 text-xs font-medium text-[var(--text-primary)]">
                          <ImageIcon className="h-3.5 w-3.5 text-[var(--accent)]" />
                          <span>已粘贴图片</span>
                        </div>
                        <p className="truncate text-[11px] text-[var(--text-muted)]">
                          可直接发送或补充文字说明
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
                  disabled={!isActive || Boolean(activeStreaming)}
                  value={questionInput}
                  onChange={(e) => setQuestionInput(e.target.value)}
                  onKeyDown={handleInputKeyDown}
                  onPaste={handleInputPaste}
                  placeholder={
                    isActive
                      ? '输入问题或 Ctrl+V 粘贴截图，Enter 发送（Shift+Enter 换行）…'
                      : '复盘态下已暂停提问，点击右上角「继续面试」恢复'
                  }
                  className="min-h-[60px] resize-none bg-[var(--bg-surface)] text-xs"
                />
                <div className="flex items-center justify-between">
                  <span className="text-[11px] text-[var(--text-muted)]">
                    {activeStreaming ? '正在流式生成回答…' : '支持粘贴图片，自动携带岗位上下文'}
                  </span>
                  <Button
                    variant="primary"
                    size="sm"
                    disabled={
                      !isActive ||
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
                    <span>发送提问</span>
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
