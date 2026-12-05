import * as React from 'react'
import {
  ArrowLeft,
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Edit3,
  Headphones,
  Image as ImageIcon,
  Info,
  List,
  Loader2,
  MessageSquareText,
  Mic,
  MicOff,
  PictureInPicture2,
  Play,
  Radio,
  Send,
  Settings,
  SlidersHorizontal,
  Square,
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
import { Badge } from '@renderer/components/ui/badge'
import { Button } from '@renderer/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@renderer/components/ui/popover'
import { Switch } from '@renderer/components/ui/switch'
import { Textarea } from '@renderer/components/ui/textarea'
import { cn } from '@renderer/lib/cn'
import { MarkdownExportPopover } from './MarkdownExportPopover'
import { SessionFormDialog } from './SessionFormDialog'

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
  onTriggerScreenshotQa,
  onExportSessionMarkdown,
  onEnterFloatingMode,
  onStartAudioCapture,
  onStopAudioCapture
}: SessionWorkbenchViewProps): React.JSX.Element {
  const { session, transcriptSegments, qaRecords } = detail
  const [editOpen, setEditOpen] = React.useState(false)
  const [prefsOpen, setPrefsOpen] = React.useState(false)
  const [questionInput, setQuestionInput] = React.useState('')
  const [pastedImageDataUrl, setPastedImageDataUrl] = React.useState<string | null>(null)
  const [capturingScreenshot, setCapturingScreenshot] = React.useState(false)
  const [currentRecordImageUrl, setCurrentRecordImageUrl] = React.useState<string | null>(null)
  const [selectedIndex, setSelectedIndex] = React.useState(Math.max(0, qaRecords.length - 1))
  const [directoryOpen, setDirectoryOpen] = React.useState(false)
  const [togglingCapture, setTogglingCapture] = React.useState(false)
  const [copiedSegmentId, setCopiedSegmentId] = React.useState<string | null>(null)
  const answerScrollRef = React.useRef<HTMLDivElement | null>(null)
  const transcriptScrollRef = React.useRef<HTMLDivElement | null>(null)
  const stickToBottomRef = React.useRef(true)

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

  // Auto-scroll left transcript timeline on new final/interim items
  React.useEffect(() => {
    const el = transcriptScrollRef.current
    if (!el) return
    el.scrollTop = el.scrollHeight
  }, [transcriptSegments.length, activeInterims.map((i) => i.text).join('|')])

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

  // Jump to newest Q&A record when a new record finishes or session changes
  React.useEffect(() => {
    setSelectedIndex(Math.max(0, qaRecords.length - 1))
  }, [session.id, qaRecords.length])

  // Follow live streaming output cleanly without teleprompter hijacking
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
  const currentRecord = !showingStreaming && qaRecords.length > 0 ? qaRecords[selectedIndex] : null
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
      <header className="flex items-center justify-between gap-4 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-5 py-3">
        <div className="flex min-w-0 items-center gap-3">
          <Button variant="ghost" size="sm" onClick={onBack}>
            <ArrowLeft className="h-4 w-4" />
            <span>返回列表</span>
          </Button>
          <div className="h-4 w-px bg-[var(--border-subtle)]" />
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="truncate text-sm font-semibold text-[var(--text-primary)]">
                {session.title}
              </h1>
              <Badge tone={isActive ? 'active' : 'ended'}>
                {isActive ? '实时辅助态' : '复盘态'}
              </Badge>
              <button
                type="button"
                disabled={!isActive || busy}
                onClick={() => void handleToggleCaptureMode()}
                title="点击一键切换双路模式 / 单麦模式"
                className="inline-flex items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:opacity-50 cursor-pointer"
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
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {isActive && (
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
          )}

          {isActive && (
            <Button
              variant="secondary"
              size="sm"
              title={`切换至悬浮模式（${settings.shortcuts.toggleFloating || '未设置快捷键'}）`}
              onClick={() => void onEnterFloatingMode(session.id)}
            >
              <PictureInPicture2 className="h-3.5 w-3.5" />
              <span>悬浮模式</span>
            </Button>
          )}

          <Button variant="secondary" size="sm" onClick={() => setPrefsOpen(true)}>
            <SlidersHorizontal className="h-3.5 w-3.5" />
            <span>
              答题偏好 · {settings.answerMode === 'fast' ? '极快极简' : '标准'}
            </span>
          </Button>

          <Button variant="secondary" size="sm" onClick={() => setEditOpen(true)}>
            <Edit3 className="h-3.5 w-3.5" />
            <span>编辑背景与资料</span>
          </Button>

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

      {isActive && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-5 py-2 text-xs">
          <div className="flex flex-wrap items-center gap-4">
            <span className="font-medium text-[var(--text-muted)]">触发策略</span>

            <label className="inline-flex items-center gap-2 text-[var(--text-secondary)] cursor-pointer">
              <Switch
                aria-label="触发词触发"
                checked={settings.keywordTriggerEnabled}
                onCheckedChange={(checked) =>
                  void onUpdateSettings({ keywordTriggerEnabled: checked })
                }
              />
              <span>触发词触发</span>
            </label>

            <label className="inline-flex items-center gap-2 text-[var(--text-secondary)] cursor-pointer">
              <Switch
                aria-label="停顿自动触发"
                checked={settings.silenceTriggerEnabled}
                onCheckedChange={(checked) =>
                  void onUpdateSettings({ silenceTriggerEnabled: checked })
                }
              />
              <span>
                停顿自动触发（{(settings.silenceTimeoutMs / 1000).toFixed(1)}s）
              </span>
            </label>

            {!settings.keywordTriggerEnabled && !settings.silenceTriggerEnabled && (
              <span className="text-[11px] text-[var(--text-muted)]">当前：纯手动模式</span>
            )}
          </div>

          <div className="flex items-center gap-2">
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
              title="抓取最新未答转写片段立即发起解答"
              onClick={() => void handleManualQuickAnswer()}
            >
              <Zap className="h-3.5 w-3.5 text-[var(--accent)]" />
              <span>手动快答</span>
            </Button>
          </div>
        </div>
      )}

      {isActive && session.captureMode === 'mic' && settings.silenceTriggerEnabled && (
        <div className="flex items-center gap-2 border-b border-[var(--border-subtle)] bg-[var(--accent-soft)]/50 px-5 py-1.5 text-[11px] text-[var(--text-secondary)]">
          <Info className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
          <span>
            单麦混音模式已开启本地提问特征过滤与大模型 [SKIP] 静默门控：判定无新提问时静默跳过，不会覆盖当前答案。
          </span>
        </div>
      )}

      {contextItems.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-5 py-2 text-xs text-[var(--text-secondary)]">
          {contextItems.map((item) => (
            <span key={item}>{item}</span>
          ))}
        </div>
      )}

      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Left 35%: Transcript timeline + manual question input */}
        <section
          aria-label="转写片段区域"
          className="flex w-[35%] min-w-[290px] flex-col border-r border-[var(--border-subtle)] bg-[var(--bg-surface)]"
        >
          <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-4 py-2.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
              <Mic className="h-3.5 w-3.5 text-[var(--accent)]" />
              <span>转写片段</span>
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

          <div ref={transcriptScrollRef} className="flex-1 overflow-y-auto p-4">
            {transcriptSegments.length === 0 && activeInterims.length === 0 ? (
              <div className="space-y-3 rounded-lg border border-dashed border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-4 text-xs leading-relaxed text-[var(--text-secondary)]">
                <p>
                  {isActive
                    ? '点击顶部「开始监听」启动实时语音转写，片段将按时间轴持续追加并标注说话人（面试官 / 我 / 未区分）。原始音频仅驻留内存，绝不落盘。'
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
                      <div className="flex items-center gap-2">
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

          {/* Manual Question Input */}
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
                    <div className="flex items-center gap-2 min-w-0">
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

        {/* Right 65%: Focus Q&A Area with sequence pagination & directory */}
        <section
          aria-label="焦点问答记录区域"
          className="flex flex-1 flex-col overflow-hidden bg-[var(--bg-canvas)]"
        >
          <div className="flex items-center justify-between gap-3 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-5 py-2.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
              <MessageSquareText className="h-3.5 w-3.5 text-[var(--accent)]" />
              <span>焦点问答记录</span>
            </div>

            <div className="flex items-center gap-1.5">
              <Button
                variant="ghost"
                size="icon"
                aria-label="上一题"
                title="上一题"
                disabled={showingStreaming || selectedIndex <= 0}
                onClick={() => setSelectedIndex((idx) => Math.max(0, idx - 1))}
              >
                <ChevronLeft className="h-4 w-4" />
              </Button>

              <span className="min-w-[74px] text-center text-xs text-[var(--text-secondary)]">
                {totalCount === 0
                  ? '0 / 0 题'
                  : showingStreaming
                    ? `第 ${displayQa?.sequenceNo ?? 0} / ${totalCount} 题`
                    : `第 ${selectedIndex + 1} / ${qaRecords.length} 题`}
              </span>

              <Button
                variant="ghost"
                size="icon"
                aria-label="下一题"
                title="下一题"
                disabled={showingStreaming || selectedIndex >= qaRecords.length - 1}
                onClick={() =>
                  setSelectedIndex((idx) => Math.min(qaRecords.length - 1, idx + 1))
                }
              >
                <ChevronRight className="h-4 w-4" />
              </Button>

              <Popover open={directoryOpen} onOpenChange={setDirectoryOpen}>
                <PopoverTrigger asChild>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={qaRecords.length === 0 || showingStreaming}
                  >
                    <List className="h-3.5 w-3.5" />
                    <span>题目目录</span>
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="max-h-80 overflow-y-auto p-1.5">
                  <div className="px-2 py-1 text-[11px] font-semibold text-[var(--text-muted)]">
                    本场面试会话问答目录（共 {qaRecords.length} 题）
                  </div>
                  <div className="mt-1 space-y-0.5">
                    {qaRecords.map((record, index) => (
                      <button
                        key={record.id}
                        type="button"
                        onClick={() => {
                          setSelectedIndex(index)
                          setDirectoryOpen(false)
                        }}
                        className={cn(
                          'flex w-full items-start gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition-colors cursor-pointer',
                          index === selectedIndex
                            ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                            : 'text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]'
                        )}
                      >
                        <span className="shrink-0 font-semibold">#{record.sequenceNo}</span>
                        <span className="line-clamp-2">{record.questionText}</span>
                      </button>
                    ))}
                  </div>
                </PopoverContent>
              </Popover>
            </div>
          </div>

          <div
            ref={answerScrollRef}
            onScroll={handleAnswerScroll}
            className="flex-1 overflow-y-auto px-6 py-6"
          >
            {!displayQa ? (
              <div className="mx-auto mt-14 max-w-lg rounded-xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-surface)] p-7 text-center">
                <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                  {isActive ? '等待首个提问触发' : '本场面试会话暂无问答记录'}
                </h2>
                <p className="mt-2 text-xs leading-relaxed text-[var(--text-secondary)]">
                  {isActive
                    ? '在左下角输入面试官的问题发送后，此处将以清晰阅读器排版流式输出「核心要点」与「展开详述」。'
                    : '当前处于复盘态，已持久化保存本场面试会话的岗位上下文、转写片段与问答记录。'}
                </p>
              </div>
            ) : (
              <article className="mx-auto max-w-3xl space-y-4">
                <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Badge tone="accent">第 {displayQa.sequenceNo} 题</Badge>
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
      </div>

      <SessionFormDialog
        open={editOpen}
        mode="edit"
        initialSession={session}
        resumes={resumes}
        knowledgeBases={knowledgeBases}
        submitting={busy}
        onOpenChange={setEditOpen}
        onSubmit={async (values) => {
          await onUpdateSession(session.id, values)
        }}
      />

      <AnswerPreferencesDialog
        open={prefsOpen}
        settings={settings}
        onOpenChange={setPrefsOpen}
        onUpdateSettings={onUpdateSettings}
      />
    </div>
  )
}
