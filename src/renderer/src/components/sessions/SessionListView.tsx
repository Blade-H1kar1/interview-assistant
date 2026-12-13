import * as React from 'react'
import {
  BookOpen,
  Briefcase,
  Edit3,
  FileText,
  Plus,
  Sparkles,
  Trash2,
  Zap
} from 'lucide-react'
import type {
  AudioCaptureStatus,
  CreateInterviewSessionInput,
  InterviewSession,
  KnowledgeDocument,
  Resume,
  UpdateInterviewSessionInput
} from '@shared/domain'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle
} from '@renderer/components/ui/alert-dialog'
import { Badge } from '@renderer/components/ui/badge'
import { Button } from '@renderer/components/ui/button'
import { SimpleTooltip } from '@renderer/components/ui/tooltip'
import { cn } from '@renderer/lib/cn'
import { groupByTimeBucket } from '@renderer/lib/format'
import { SessionFormDialog } from './SessionFormDialog'

interface SessionListViewProps {
  sessions: InterviewSession[]
  resumes: Resume[]
  knowledgeDocuments: KnowledgeDocument[]
  audioCaptureStatus: AudioCaptureStatus
  busy: boolean
  onQuickStart: () => Promise<void>
  onCreateSession: (input: NonNullable<CreateInterviewSessionInput>) => Promise<void>
  onUpdateSession: (id: string, input: UpdateInterviewSessionInput) => Promise<void>
  onOpenSession: (id: string) => Promise<void>
  onDeleteSession: (id: string) => Promise<void>
  onExtractSessionHotwords?: (sessionId: string) => Promise<string[]>
}

function formatDateTime(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return date.toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  })
}

function formatMountedKbSummary(
  mountedKbIds: readonly string[],
  kbNameById: ReadonlyMap<string, string>
): string | null {
  const names = mountedKbIds
    .map((id) => kbNameById.get(id))
    .filter((name): name is string => Boolean(name))
  if (names.length === 0) return null
  if (names.length <= 2) return names.join('、')
  return `${names.slice(0, 2).join('、')} +${names.length - 2}`
}

export function SessionListView({
  sessions,
  resumes,
  knowledgeDocuments,
  audioCaptureStatus,
  busy,
  onQuickStart,
  onCreateSession,
  onUpdateSession,
  onOpenSession,
  onDeleteSession,
  onExtractSessionHotwords
}: SessionListViewProps): React.JSX.Element {
  const [createOpen, setCreateOpen] = React.useState(false)
  const [editingSession, setEditingSession] = React.useState<InterviewSession | null>(null)
  const [deletingSession, setDeletingSession] = React.useState<InterviewSession | null>(null)

  const resumeTitleById = React.useMemo(
    () => new Map(resumes.map((resume) => [resume.id, resume.title])),
    [resumes]
  )

  const kbNameById = React.useMemo(
    () => new Map(knowledgeDocuments.map((doc) => [doc.id, doc.title])),
    [knowledgeDocuments]
  )

  const sessionGroups = React.useMemo(
    () => groupByTimeBucket(sessions, (session) => session.updatedAt),
    [sessions]
  )

  const showGroupHeaders = sessionGroups.length >= 2

  return (
    <div className="flex h-full flex-col overflow-hidden bg-[var(--bg-canvas)]">
      <header className="flex h-12 shrink-0 items-center justify-between gap-4 border-b border-[var(--border-subtle)] px-5">
        <div className="flex min-w-0 items-center gap-2">
          <h1 className="shrink-0 text-[14px] font-semibold tracking-tight text-[var(--text-primary)]">
            面试会话
          </h1>
          <span className="inline-flex h-5 min-w-5 items-center justify-center rounded bg-[var(--bg-subtle)] px-1.5 text-[11px] font-medium tabular-nums text-[var(--text-muted)]">
            {sessions.length}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <Button variant="ghost" size="sm" disabled={busy} onClick={() => setCreateOpen(true)}>
            <Plus className="h-3.5 w-3.5" />
            <span>新建会话</span>
          </Button>
          <Button variant="primary" size="sm" disabled={busy} onClick={() => void onQuickStart()}>
            <Zap className="h-3.5 w-3.5" />
            <span>快速开始</span>
          </Button>
        </div>
      </header>

      <main className="flex-1 overflow-y-auto">
        {sessions.length === 0 ? (
          <div className="mx-auto mt-20 max-w-md px-6 text-center">
            <h2 className="text-[14px] font-semibold text-[var(--text-primary)]">还没有面试会话</h2>
            <p className="mt-2 text-xs leading-relaxed text-[var(--text-secondary)]">
              数据仅存于本机，随时可重新打开查看或继续提问。可直接快速开始，或先补充岗位上下文。
            </p>
            <div className="mt-5 flex justify-center gap-2">
              <Button variant="secondary" size="sm" disabled={busy} onClick={() => setCreateOpen(true)}>
                新建会话
              </Button>
              <Button variant="primary" size="sm" disabled={busy} onClick={() => void onQuickStart()}>
                快速开始
              </Button>
            </div>
          </div>
        ) : (
          <div className="border-b border-[var(--border-subtle)]">
            {sessionGroups.map((group) => (
              <section key={group.key}>
                {showGroupHeaders && (
                  <div className="flex items-center gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)]/50 px-5 py-1.5">
                    <span className="text-[11px] font-medium tracking-wide text-[var(--text-muted)]">
                      {group.label}
                    </span>
                    <span className="text-[11px] tabular-nums text-[var(--text-muted)]">
                      {group.items.length}
                    </span>
                  </div>
                )}

                <div className="divide-y divide-[var(--border-subtle)]">
                  {group.items.map((session) => {
                    const isListening =
                      audioCaptureStatus.active && audioCaptureStatus.sessionId === session.id
                    const isActive = isListening || session.status === 'active'
                    const position = session.position.trim()
                    const resumeTitle = session.resumeId
                      ? resumeTitleById.get(session.resumeId) ?? null
                      : null
                    const kbSummary = formatMountedKbSummary(session.mountedKbIds, kbNameById)
                    const hotwordCount = session.hotwords.length
                    const hasMetadata = Boolean(position || resumeTitle || kbSummary || hotwordCount > 0)

                    return (
                      <div
                        key={session.id}
                        role="button"
                        tabIndex={0}
                        onClick={() => void onOpenSession(session.id)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault()
                            void onOpenSession(session.id)
                          }
                        }}
                        className="group cursor-pointer px-5 py-3 transition-colors duration-[120ms] hover:bg-[var(--bg-surface-hover)] focus-within:bg-[var(--bg-surface-hover)] focus-visible:outline-none"
                      >
                        <div className="flex items-center justify-between gap-4">
                          <div className="flex min-w-0 flex-1 items-center gap-2.5">
                            <span
                              className={cn(
                                'h-2 w-2 shrink-0 rounded-full',
                                isListening
                                  ? 'bg-[var(--status-active-text)] animate-pulse'
                                  : isActive
                                    ? 'bg-[var(--status-active-text)]'
                                    : 'bg-[var(--text-muted)]/45'
                              )}
                            />
                            <span className="min-w-0 truncate text-[13.5px] font-medium leading-snug text-[var(--text-primary)]">
                              {session.title}
                            </span>
                            {isListening ? (
                              <Badge tone="active" className="shrink-0">
                                监听中
                              </Badge>
                            ) : session.status === 'ended' ? (
                              <Badge tone="ended" className="shrink-0">
                                复盘态
                              </Badge>
                            ) : null}
                          </div>

                          <div className="flex shrink-0 items-center gap-3">
                            <div className="flex w-[72px] shrink-0 justify-end">
                              <Badge tone="neutral">
                                {session.captureMode === 'dual' ? '双路模式' : '单麦模式'}
                              </Badge>
                            </div>
                            <span className="w-[68px] shrink-0 text-right text-xs tabular-nums text-[var(--text-secondary)]">
                              共 {session.qaCount} 题
                            </span>
                            <div className="relative flex h-6 w-[92px] shrink-0 items-center justify-end">
                              <span className="font-mono text-[11px] tabular-nums text-[var(--text-muted)] transition-opacity duration-[120ms] group-hover:opacity-0 group-focus-within:opacity-0">
                                {formatDateTime(session.updatedAt)}
                              </span>
                              <div className="pointer-events-none absolute inset-y-0 right-0 flex items-center justify-end gap-0.5 bg-[var(--bg-surface-hover)] pl-2 opacity-0 transition-opacity duration-[120ms] group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100">
                                <SimpleTooltip label="编辑岗位上下文">
                                  <Button
                                    variant="ghost"
                                    size="icon"
                                    aria-label="编辑岗位上下文"
                                    onClick={(e) => {
                                      e.stopPropagation()
                                      setEditingSession(session)
                                    }}
                                    className="h-6 w-6"
                                  >
                                    <Edit3 className="h-3.5 w-3.5" />
                                  </Button>
                                </SimpleTooltip>
                                <SimpleTooltip label="删除面试会话">
                                  <Button
                                    variant="ghost"
                                    size="icon"
                                    aria-label="删除面试会话"
                                    onClick={(e) => {
                                      e.stopPropagation()
                                      setDeletingSession(session)
                                    }}
                                    className="h-6 w-6 hover:bg-[var(--danger-soft)] hover:text-[var(--danger)]"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </Button>
                                </SimpleTooltip>
                              </div>
                            </div>
                          </div>
                        </div>

                        <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 pl-[18px] text-xs text-[var(--text-secondary)]">
                          {hasMetadata ? (
                            <>
                              {position && (
                                <span className="inline-flex min-w-0 max-w-[260px] items-center gap-1.5">
                                  <Briefcase className="h-3 w-3 shrink-0 text-[var(--text-muted)]" />
                                  <span className="truncate">{position}</span>
                                </span>
                              )}
                              {resumeTitle && (
                                <span className="inline-flex min-w-0 max-w-[240px] items-center gap-1.5">
                                  <FileText className="h-3 w-3 shrink-0 text-[var(--text-muted)]" />
                                  <span className="truncate">{resumeTitle}</span>
                                </span>
                              )}
                              {kbSummary && (
                                <span className="inline-flex min-w-0 max-w-[280px] items-center gap-1.5">
                                  <BookOpen className="h-3 w-3 shrink-0 text-[var(--text-muted)]" />
                                  <span className="truncate">{kbSummary}</span>
                                </span>
                              )}
                              {hotwordCount > 0 && (
                                <span className="inline-flex shrink-0 items-center gap-1.5 tabular-nums">
                                  <Sparkles className="h-3 w-3 shrink-0 text-[var(--text-muted)]" />
                                  <span>热词 {hotwordCount}</span>
                                </span>
                              )}
                            </>
                          ) : (
                            <span className="text-[var(--text-muted)]">未关联资料</span>
                          )}
                        </div>
                      </div>
                    )
                  })}
                </div>
              </section>
            ))}
          </div>
        )}
      </main>

      <SessionFormDialog
        open={createOpen}
        mode="create"
        resumes={resumes}
        knowledgeDocuments={knowledgeDocuments}
        submitting={busy}
        onOpenChange={setCreateOpen}
        onSubmit={onCreateSession}
      />

      <SessionFormDialog
        open={Boolean(editingSession)}
        mode="edit"
        initialSession={editingSession}
        resumes={resumes}
        knowledgeDocuments={knowledgeDocuments}
        submitting={busy}
        onOpenChange={(open) => {
          if (!open) setEditingSession(null)
        }}
        onSubmit={async (values) => {
          if (editingSession) {
            await onUpdateSession(editingSession.id, values)
          }
        }}
        onExtractHotwords={onExtractSessionHotwords}
      />

      <AlertDialog
        open={Boolean(deletingSession)}
        onOpenChange={(open) => {
          if (!open) setDeletingSession(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogTitle>删除面试会话</AlertDialogTitle>
          <AlertDialogDescription>
            确定删除「{deletingSession?.title}」及其全部转写片段与问答记录？此操作无法撤销。
          </AlertDialogDescription>
          <div className="mt-5 flex justify-end gap-2">
            <AlertDialogCancel asChild>
              <Button variant="secondary" size="sm">
                取消
              </Button>
            </AlertDialogCancel>
            <AlertDialogAction asChild>
              <Button
                variant="danger"
                size="sm"
                onClick={() => {
                  if (deletingSession) {
                    void onDeleteSession(deletingSession.id)
                    setDeletingSession(null)
                  }
                }}
              >
                确认删除
              </Button>
            </AlertDialogAction>
          </div>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
