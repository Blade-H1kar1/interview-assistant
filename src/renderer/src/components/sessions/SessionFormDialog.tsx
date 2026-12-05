import * as React from 'react'
import type {
  CaptureMode,
  CreateInterviewSessionInput,
  InterviewSession
} from '@shared/domain'
import { Button } from '@renderer/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle
} from '@renderer/components/ui/dialog'
import { Input } from '@renderer/components/ui/input'
import { Textarea } from '@renderer/components/ui/textarea'
import { cn } from '@renderer/lib/cn'

interface SessionFormDialogProps {
  open: boolean
  mode: 'create' | 'edit'
  initialSession?: InterviewSession | null
  submitting?: boolean
  onOpenChange: (open: boolean) => void
  onSubmit: (values: NonNullable<CreateInterviewSessionInput>) => Promise<void>
}

export function SessionFormDialog({
  open,
  mode,
  initialSession,
  submitting = false,
  onOpenChange,
  onSubmit
}: SessionFormDialogProps): React.JSX.Element {
  const [title, setTitle] = React.useState('')
  const [company, setCompany] = React.useState('')
  const [position, setPosition] = React.useState('')
  const [techStack, setTechStack] = React.useState('')
  const [jd, setJd] = React.useState('')
  const [captureMode, setCaptureMode] = React.useState<CaptureMode>('dual')

  React.useEffect(() => {
    if (!open) return
    setTitle(initialSession?.title ?? '')
    setCompany(initialSession?.company ?? '')
    setPosition(initialSession?.position ?? '')
    setTechStack(initialSession?.techStack ?? '')
    setJd(initialSession?.jd ?? '')
    setCaptureMode(initialSession?.captureMode ?? 'dual')
  }, [open, initialSession])

  async function handleSubmit(event: React.FormEvent): Promise<void> {
    event.preventDefault()
    await onSubmit({
      title,
      company,
      position,
      techStack,
      jd,
      captureMode
    })
    onOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl">
        <DialogTitle>{mode === 'create' ? '新建面试会话' : '编辑岗位上下文'}</DialogTitle>
        <DialogDescription>
          所有岗位上下文信息均可留空；填写后将在面试问答时提供更有针对性的背景参考。
        </DialogDescription>

        <form onSubmit={handleSubmit} className="mt-4 space-y-3.5">
          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
              会话标题（留空则自动生成）
            </label>
            <Input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="例如：字节跳动 前端一面"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                公司名称
              </label>
              <Input
                value={company}
                onChange={(e) => setCompany(e.target.value)}
                placeholder="可选"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                目标职位
              </label>
              <Input
                value={position}
                onChange={(e) => setPosition(e.target.value)}
                placeholder="例如：高级前端工程师"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
              技术栈 / 编程语言
            </label>
            <Input
              value={techStack}
              onChange={(e) => setTechStack(e.target.value)}
              placeholder="例如：React, TypeScript, Electron, Node.js"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
              采集模式
            </label>
            <div className="grid grid-cols-2 gap-2">
              {(
                [
                  { id: 'dual', title: '双路模式', desc: '系统音频（面试官）+ 麦克风（我）' },
                  { id: 'mic', title: '单麦模式', desc: '仅采集本机麦克风（适配外放）' }
                ] as const
              ).map((option) => (
                <button
                  key={option.id}
                  type="button"
                  onClick={() => setCaptureMode(option.id)}
                  className={cn(
                    'rounded-lg border px-3 py-2 text-left transition-colors cursor-pointer',
                    captureMode === option.id
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:bg-[var(--bg-subtle)]'
                  )}
                >
                  <div className="text-xs font-semibold text-[var(--text-primary)]">
                    {option.title}
                  </div>
                  <div className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
                    {option.desc}
                  </div>
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
              职位描述（JD）
            </label>
            <Textarea
              rows={4}
              value={jd}
              onChange={(e) => setJd(e.target.value)}
              placeholder="粘贴岗位职责或任职要求（可选）"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="secondary"
              disabled={submitting}
              onClick={() => onOpenChange(false)}
            >
              取消
            </Button>
            <Button type="submit" variant="primary" disabled={submitting}>
              {mode === 'create' ? '创建并进入面试' : '保存修改'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
