import * as React from 'react'
import {
  ArrowRight,
  BookOpen,
  Edit3,
  FileText,
  Plus,
  Trash2,
  Zap
} from 'lucide-react'
import type {
  CreateInterviewSessionInput,
  InterviewSession,
  KnowledgeBase,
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
import { SessionFormDialog } from './SessionFormDialog'

interface SessionListViewProps {
  sessions: InterviewSession[]
  resumes: Resume[]
  knowledgeBases: KnowledgeBase[]
  busy: boolean
  onQuickStart: () => Promise<void>
  onCreateSession: (input: NonNullable<CreateInterviewSessionInput>) => Promise<void>
  onUpdateSession: (id: string, input: UpdateInterviewSessionInput) => Promise<void>
  onOpenSession: (id: string) => Promise<void>
  onDeleteSession: (id: string) => Promise<void>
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

export function SessionListView({
  sessions,
  resumes,
  knowledgeBases,
  busy,
  onQuickStart,
  onCreateSession,
  onUpdateSession,
  onOpenSession,
  onDeleteSession
}: SessionListViewProps): React.JSX.Element {
  const [createOpen, setCreateOpen] = React.useState(false)
  const [editingSession, setEditingSession] = React.useState<InterviewSession | null>(null)
  const [deletingSession, setDeletingSession] = React.useState<InterviewSession | null>(null)

  return (
    <div className="flex h-full flex-col overflow-hidden bg-[var(--bg-canvas)]">
      <header className="flex h-14 shrink-0 items-center justify-between gap-4 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-6">
        <div className="flex min-w-0 items-baseline gap-3">
          <h1 className="shrink-0 text-[15px] font-semibold tracking-tight text-[var(--text-primary)]">
            面试会话
          </h1>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <Button variant="secondary" size="sm" disabled={busy} onClick={() => setCreateOpen(true)}>
            <Plus className="h-3.5 w-3.5" />
            <span>新建会话</span>
          </Button>
          <Button variant="primary" size="sm" disabled={busy} onClick={() => void onQuickStart()}>
            <Zap className="h-3.5 w-3.5" />
            <span>快速开始</span>
          </Button>
        </div>
      </header>

      <main className="flex-1 overflow-y-auto px-6 py-5">
        {sessions.length === 0 ? (
          <div className="mx-auto mt-16 max-w-md rounded-lg border border-dashed border-[var(--border-strong)] bg-[var(--bg-surface)] p-7 text-center">
            <h2 className="text-sm font-semibold text-[var(--text-primary)]">还没有面试会话</h2>
            <p className="mt-1.5 text-xs leading-relaxed text-[var(--text-secondary)]">
              可直接「快速开始」立即进入实时工作台，或先补充岗位上下文与关联资料。
            </p>
            <div className="mt-5 flex justify-center gap-2">
              <Button variant="secondary" size="sm" disabled={busy} onClick={() => setCreateOpen(true)}>
                填写岗位上下文
              </Button>
              <Button variant="primary" size="sm" disabled={busy} onClick={() => void onQuickStart()}>
                快速开始
              </Button>
            </div>
          </div>
        ) : (
          <div className="mx-auto max-w-5xl overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] divide-y divide-[var(--border-subtle)]">
            {sessions.map((session) => {
              const contextParts = [session.company, session.position, session.techStack].filter(
                Boolean
              )
              const linkedResume = session.resumeId
                ? resumes.find((item) => item.id === session.resumeId) ?? null
                : null
              const mountedKbs = knowledgeBases.filter((kb) =>
                session.mountedKbIds.includes(kb.id)
              )
              const isActive = session.status === 'active'

              return (
                <div
                  key={session.id}
                  className="group flex items-center justify-between gap-4 px-4 py-3.5 transition-colors duration-150 hover:bg-[var(--bg-surface-hover)]"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void onOpenSession(session.id)}
                        className="truncate text-left text-[13px] font-semibold text-[var(--text-primary)] transition-colors hover:text-[var(--accent)] cursor-pointer"
                      >
                        {session.title}
                      </button>
                      <Badge tone={isActive ? 'active' : 'ended'}>
                        {isActive && (
                          <span className="h-1.5 w-1.5 rounded-full bg-[var(--status-active-text)]" />
                        )}
                        <span>{isActive ? '进行中' : '复盘态'}</span>
                      </Badge>
                      <Badge tone="neutral">
                        {session.captureMode === 'dual' ? '双路模式' : '单麦模式'}
                      </Badge>
                      <Badge tone="neutral">{session.qaCount} 题</Badge>
                    </div>

                    <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-[var(--text-secondary)]">
                      {contextParts.length > 0 ? (
                        <span className="truncate">{contextParts.join(' · ')}</span>
                      ) : (
                        <span className="text-[var(--text-muted)]">未填写岗位上下文</span>
                      )}
                      {linkedResume && (
                        <>
                          <span className="text-[var(--text-muted)]">·</span>
                          <span className="inline-flex items-center gap-1">
                            <FileText className="h-3 w-3 shrink-0 text-[var(--text-muted)]" />
                            <span className="truncate">简历：{linkedResume.title}</span>
                          </span>
                        </>
                      )}
                      {mountedKbs.length > 0 && (
                        <>
                          <span className="text-[var(--text-muted)]">·</span>
                          <span className="inline-flex items-center gap-1">
                            <BookOpen className="h-3 w-3 shrink-0 text-[var(--text-muted)]" />
                            <span className="truncate">
                              知识库：{mountedKbs.map((kb) => kb.name).join('、')}
                            </span>
                          </span>
                        </>
                      )}
                      <span className="text-[var(--text-muted)]">·</span>
                      <span className="tabular-nums text-[var(--text-muted)]">
                        更新于 {formatDateTime(session.updatedAt)}
                      </span>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    <div className="flex items-center gap-0.5 opacity-0 transition-opacity duration-150 group-hover:opacity-100 focus-within:opacity-100">
                      <Button
                        variant="ghost"
                        size="icon"
                        title="编辑岗位上下文"
                        aria-label="编辑岗位上下文"
                        onClick={() => setEditingSession(session)}
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        title="删除面试会话"
                        aria-label="删除面试会话"
                        onClick={() => setDeletingSession(session)}
                      >
                        <Trash2 className="h-3.5 w-3.5 text-[var(--danger)]" />
                      </Button>
                    </div>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => void onOpenSession(session.id)}
                    >
                      <span>{isActive ? '进入工作台' : '查看复盘'}</span>
                      <ArrowRight className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </main>

      <SessionFormDialog
        open={createOpen}
        mode="create"
        resumes={resumes}
        knowledgeBases={knowledgeBases}
        submitting={busy}
        onOpenChange={setCreateOpen}
        onSubmit={onCreateSession}
      />

      <SessionFormDialog
        open={Boolean(editingSession)}
        mode="edit"
        initialSession={editingSession}
        resumes={resumes}
        knowledgeBases={knowledgeBases}
        submitting={busy}
        onOpenChange={(open) => {
          if (!open) setEditingSession(null)
        }}
        onSubmit={async (values) => {
          if (editingSession) {
            await onUpdateSession(editingSession.id, values)
          }
        }}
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
