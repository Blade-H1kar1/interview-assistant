import * as React from 'react'
import {
  ArrowRight,
  BookOpen,
  Edit3,
  FileText,
  MessageSquareText,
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
    <div className="flex h-full flex-col overflow-hidden">
      <header className="flex items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-7 py-5">
        <div>
          <h1 className="text-lg font-semibold text-[var(--text-primary)]">面试会话</h1>
          <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
            所有面试会话仅保存在本机 SQLite，支持随时结束复盘与续面。
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <Button variant="secondary" disabled={busy} onClick={() => setCreateOpen(true)}>
            <Plus className="h-4 w-4" />
            <span>新建面试会话</span>
          </Button>
          <Button variant="primary" disabled={busy} onClick={() => void onQuickStart()}>
            <Zap className="h-4 w-4" />
            <span>零配置秒开面试</span>
          </Button>
        </div>
      </header>

      <main className="flex-1 overflow-y-auto px-7 py-6">
        {sessions.length === 0 ? (
          <div className="mx-auto mt-16 max-w-md rounded-xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-surface)] p-8 text-center">
            <h2 className="text-sm font-semibold text-[var(--text-primary)]">尚无面试会话</h2>
            <p className="mt-2 text-xs leading-relaxed text-[var(--text-secondary)]">
              面对突发电话或临时面试，可直接点击「零配置秒开面试」立即进入实时工作台；也可以提前填写岗位上下文创建面试会话。
            </p>
            <div className="mt-5 flex justify-center gap-2.5">
              <Button variant="secondary" disabled={busy} onClick={() => setCreateOpen(true)}>
                填写岗位上下文
              </Button>
              <Button variant="primary" disabled={busy} onClick={() => void onQuickStart()}>
                零配置秒开面试
              </Button>
            </div>
          </div>
        ) : (
          <div className="mx-auto max-w-4xl space-y-3">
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
              return (
                <div
                  key={session.id}
                  className="group flex items-center justify-between gap-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-5 py-4 transition-colors hover:border-[var(--border-strong)]"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void onOpenSession(session.id)}
                        className="truncate text-left text-sm font-semibold text-[var(--text-primary)] hover:text-[var(--accent)] cursor-pointer"
                      >
                        {session.title}
                      </button>
                      <Badge tone={session.status === 'active' ? 'active' : 'ended'}>
                        {session.status === 'active' ? '进行中' : '复盘态'}
                      </Badge>
                      <Badge tone="neutral">
                        {session.captureMode === 'dual' ? '双路模式' : '单麦模式'}
                      </Badge>
                      <Badge tone="neutral" className="inline-flex items-center gap-1">
                        <MessageSquareText className="h-3 w-3" />
                        <span>{session.qaCount} 题</span>
                      </Badge>
                    </div>

                    <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--text-secondary)]">
                      {contextParts.length > 0 ? (
                        <span className="truncate">{contextParts.join(' · ')}</span>
                      ) : (
                        <span className="text-[var(--text-muted)]">未填写岗位上下文</span>
                      )}
                      {linkedResume && (
                        <span className="inline-flex items-center gap-1 text-[var(--text-secondary)]">
                          <FileText className="h-3 w-3 shrink-0 text-[var(--accent)]" />
                          <span className="truncate">简历：{linkedResume.title}</span>
                        </span>
                      )}
                      {mountedKbs.length > 0 && (
                        <span className="inline-flex items-center gap-1 text-[var(--text-secondary)]">
                          <BookOpen className="h-3 w-3 shrink-0 text-[var(--accent)]" />
                          <span className="truncate">
                            知识库：{mountedKbs.map((kb) => kb.name).join('、')}
                          </span>
                        </span>
                      )}
                      <span className="text-[var(--text-muted)]">
                        更新于 {formatDateTime(session.updatedAt)}
                      </span>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    <Button
                      variant="ghost"
                      size="icon"
                      title="编辑岗位上下文"
                      aria-label="编辑岗位上下文"
                      onClick={() => setEditingSession(session)}
                    >
                      <Edit3 className="h-4 w-4" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      title="删除面试会话"
                      aria-label="删除面试会话"
                      onClick={() => setDeletingSession(session)}
                    >
                      <Trash2 className="h-4 w-4 text-[var(--danger)]" />
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => void onOpenSession(session.id)}
                    >
                      <span>{session.status === 'active' ? '进入工作台' : '查看复盘'}</span>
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
            确定要永久删除「{deletingSession?.title}」及其关联的转写片段与问答记录吗？该操作不可撤销。
          </AlertDialogDescription>
          <div className="mt-5 flex justify-end gap-2">
            <AlertDialogCancel asChild>
              <Button variant="secondary">取消</Button>
            </AlertDialogCancel>
            <AlertDialogAction asChild>
              <Button
                variant="danger"
                onClick={() => {
                  if (deletingSession) {
                    void onDeleteSession(deletingSession.id)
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
