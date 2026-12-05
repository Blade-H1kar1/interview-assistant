import * as React from 'react'
import {
  ArrowLeft,
  Edit3,
  MessageSquareText,
  Mic,
  Play,
  Square
} from 'lucide-react'
import type {
  InterviewSessionDetail,
  Speaker,
  UpdateInterviewSessionInput
} from '@shared/domain'
import { Badge } from '@renderer/components/ui/badge'
import { Button } from '@renderer/components/ui/button'
import { SessionFormDialog } from './SessionFormDialog'

interface SessionWorkbenchViewProps {
  detail: InterviewSessionDetail
  busy: boolean
  onBack: () => void
  onUpdateSession: (id: string, input: UpdateInterviewSessionInput) => Promise<void>
  onEndSession: (id: string) => Promise<void>
  onResumeSession: (id: string) => Promise<void>
}

const SPEAKER_LABEL: Record<Speaker, string> = {
  interviewer: '面试官',
  me: '我',
  unknown: '未区分'
}

export function SessionWorkbenchView({
  detail,
  busy,
  onBack,
  onUpdateSession,
  onEndSession,
  onResumeSession
}: SessionWorkbenchViewProps): React.JSX.Element {
  const { session, transcriptSegments, qaRecords } = detail
  const [editOpen, setEditOpen] = React.useState(false)
  const isActive = session.status === 'active'
  const contextItems = [
    session.company && `公司：${session.company}`,
    session.position && `职位：${session.position}`,
    session.techStack && `技术栈：${session.techStack}`
  ].filter(Boolean) as string[]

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
              <Badge tone="neutral">
                {session.captureMode === 'dual' ? '双路模式' : '单麦模式'}
              </Badge>
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <Button variant="secondary" size="sm" onClick={() => setEditOpen(true)}>
            <Edit3 className="h-3.5 w-3.5" />
            <span>编辑岗位上下文</span>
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
            <Button
              variant="primary"
              size="sm"
              disabled={busy}
              onClick={() => void onResumeSession(session.id)}
            >
              <Play className="h-3.5 w-3.5" />
              <span>继续面试</span>
            </Button>
          )}
        </div>
      </header>

      {contextItems.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-5 py-2 text-xs text-[var(--text-secondary)]">
          {contextItems.map((item) => (
            <span key={item}>{item}</span>
          ))}
        </div>
      )}

      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Left 35%: Real-time transcript timeline skeleton */}
        <section
          aria-label="转写片段区域"
          className="flex w-[35%] min-w-[280px] flex-col border-r border-[var(--border-subtle)] bg-[var(--bg-surface)]"
        >
          <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-4 py-2.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
              <Mic className="h-3.5 w-3.5 text-[var(--accent)]" />
              <span>转写片段</span>
            </div>
            <span className="text-[11px] text-[var(--text-muted)]">
              共 {transcriptSegments.length} 条
            </span>
          </div>

          <div className="flex-1 overflow-y-auto p-4">
            {transcriptSegments.length === 0 ? (
              <div className="rounded-lg border border-dashed border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-4 text-xs leading-relaxed text-[var(--text-secondary)]">
                {isActive
                  ? '实时语音转写片段将按时间轴持续追加在此处，并标注说话人（面试官 / 我 / 未区分）。'
                  : '当前面试会话暂无保存的转写片段。点击右上角「继续面试」可随时恢复实时辅助。'}
              </div>
            ) : (
              <div className="space-y-2.5">
                {transcriptSegments.map((segment) => (
                  <div
                    key={segment.id}
                    className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3"
                  >
                    <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                      <span className="font-medium text-[var(--text-secondary)]">
                        {SPEAKER_LABEL[segment.speaker]}
                      </span>
                      <span>{Math.floor(segment.startMs / 1000)}s</span>
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-[var(--text-primary)]">
                      {segment.text}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="border-t border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3">
            <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-xs text-[var(--text-muted)]">
              {isActive
                ? '手动输入提问区域（将在配置大模型后启用）'
                : '复盘态下已暂停实时提问，点击「继续面试」恢复'}
            </div>
          </div>
        </section>

        {/* Right 65%: Focus Q&A records skeleton */}
        <section
          aria-label="焦点问答记录区域"
          className="flex flex-1 flex-col overflow-hidden bg-[var(--bg-canvas)]"
        >
          <div className="flex items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-5 py-2.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
              <MessageSquareText className="h-3.5 w-3.5 text-[var(--accent)]" />
              <span>焦点问答记录</span>
            </div>
            <span className="text-[11px] text-[var(--text-muted)]">
              共 {qaRecords.length} 题
            </span>
          </div>

          <div className="flex-1 overflow-y-auto px-6 py-6">
            {qaRecords.length === 0 ? (
              <div className="mx-auto mt-14 max-w-lg rounded-xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-surface)] p-7 text-center">
                <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                  {isActive ? '等待首个提问触发' : '本场面试会话暂无问答记录'}
                </h2>
                <p className="mt-2 text-xs leading-relaxed text-[var(--text-secondary)]">
                  {isActive
                    ? '面试工作台已就绪。后续接入大模型与语音转写后，此处将以清晰阅读器排版流式呈现「核心要点」与「展开详述」。'
                    : '当前处于复盘态，已持久化保存本场面试会话的岗位上下文、转写片段与问答记录。'}
                </p>
              </div>
            ) : (
              <div className="mx-auto max-w-3xl space-y-4">
                {qaRecords.map((record) => (
                  <article
                    key={record.id}
                    className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <Badge tone="accent">第 {record.sequenceNo} 题</Badge>
                      <div className="flex flex-wrap gap-1.5">
                        {record.sourceBadges.map((badge) => (
                          <Badge key={badge} tone="neutral">
                            {badge}
                          </Badge>
                        ))}
                      </div>
                    </div>
                    <h3 className="mt-2.5 text-sm font-semibold text-[var(--text-primary)]">
                      {record.questionText}
                    </h3>
                    <div className="mt-3 whitespace-pre-wrap text-sm leading-relaxed text-[var(--text-secondary)]">
                      {record.rawAnswer || record.detailedAnswer || record.briefAnswer}
                    </div>
                  </article>
                ))}
              </div>
            )}
          </div>
        </section>
      </div>

      <SessionFormDialog
        open={editOpen}
        mode="edit"
        initialSession={session}
        submitting={busy}
        onOpenChange={setEditOpen}
        onSubmit={async (values) => {
          await onUpdateSession(session.id, values)
        }}
      />
    </div>
  )
}
