import * as React from 'react'
import {
  ChevronDown,
  ChevronRight,
  Edit3,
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
import { SimpleTooltip } from '@renderer/components/ui/tooltip'
import { cn } from '@renderer/lib/cn'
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
  const [collapsedGroups, setCollapsedGroups] = React.useState<Record<'active' | 'ended', boolean>>(
    {
      active: false,
      ended: false
    }
  )

  const activeSessions = React.useMemo(
    () => sessions.filter((s) => s.status === 'active'),
    [sessions]
  )
  const endedSessions = React.useMemo(
    () => sessions.filter((s) => s.status !== 'active'),
    [sessions]
  )

  const groups = (
    [
      { key: 'active' as const, label: '进行中', items: activeSessions },
      { key: 'ended' as const, label: '已结束', items: endedSessions }
    ] satisfies Array<{
      key: 'active' | 'ended'
      label: string
      items: InterviewSession[]
    }>
  ).filter((group) => group.items.length > 0)

  function toggleGroup(key: 'active' | 'ended'): void {
    setCollapsedGroups((prev) => ({ ...prev, [key]: !prev[key] }))
  }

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
              数据仅存于本机，支持随时结束复盘与续面。可直接快速开始，或先补充岗位上下文。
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
          <div>
            {groups.map((group) => {
              const collapsed = collapsedGroups[group.key]
              const isActiveGroup = group.key === 'active'
              return (
                <section key={group.key} aria-label={group.label}>
                  <button
                    type="button"
                    onClick={() => toggleGroup(group.key)}
                    className="flex h-9 w-full items-center gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-5 text-left transition-colors duration-[120ms] hover:bg-[var(--bg-surface-hover)] cursor-pointer"
                  >
                    {collapsed ? (
                      <ChevronRight className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                    )}
                    <span
                      className={cn(
                        'h-2 w-2 rounded-full',
                        isActiveGroup
                          ? 'bg-[var(--status-active-text)]'
                          : 'bg-[var(--text-muted)]/60'
                      )}
                    />
                    <span className="text-xs font-medium text-[var(--text-secondary)]">
                      {group.label}
                    </span>
                    <span className="text-xs tabular-nums text-[var(--text-muted)]">
                      {group.items.length}
                    </span>
                  </button>

                  {!collapsed && (
                    <div className="divide-y divide-[var(--border-subtle)] border-b border-[var(--border-subtle)]">
                      {group.items.map((session) => {
                        const contextParts = [
                          session.company,
                          session.position,
                          session.techStack
                        ].filter(Boolean)
                        const isActive = session.status === 'active'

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
                            className="group flex h-10 items-center justify-between gap-4 px-5 transition-colors duration-[120ms] hover:bg-[var(--bg-surface-hover)] cursor-pointer focus-visible:bg-[var(--bg-surface-hover)] focus-visible:outline-none"
                          >
                            <div className="flex min-w-0 flex-1 items-center gap-2.5">
                              <span
                                className={cn(
                                  'h-2 w-2 shrink-0 rounded-full',
                                  isActive
                                    ? 'bg-[var(--status-active-text)]'
                                    : 'bg-[var(--text-muted)]/60'
                                )}
                              />
                              <span className="shrink-0 max-w-[45%] truncate text-[13px] font-medium text-[var(--text-primary)]">
                                {session.title}
                              </span>
                              <span className="min-w-0 truncate text-xs text-[var(--text-muted)]">
                                {contextParts.length > 0
                                  ? contextParts.join(' / ')
                                  : '未填写岗位上下文'}
                              </span>
                            </div>

                            <div className="flex shrink-0 items-center gap-2">
                              <Badge tone="neutral">
                                {session.captureMode === 'dual' ? '双路模式' : '单麦模式'}
                              </Badge>
                              <Badge tone="neutral">{session.qaCount} 题</Badge>
                              <span className="w-[82px] text-right font-mono text-[11px] tabular-nums text-[var(--text-muted)]">
                                {formatDateTime(session.updatedAt)}
                              </span>
                              <div className="flex w-14 items-center justify-end gap-0.5 opacity-0 transition-opacity duration-[120ms] group-hover:opacity-100 focus-within:opacity-100">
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
                        )
                      })}
                    </div>
                  )}
                </section>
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
