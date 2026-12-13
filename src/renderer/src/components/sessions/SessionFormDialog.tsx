import * as React from 'react'
import { Check, ChevronDown } from 'lucide-react'
import type {
  CaptureMode,
  CreateInterviewSessionInput,
  InterviewSession,
  KnowledgeDocument,
  Resume
} from '@shared/domain'
import { HotwordsEditor } from '@renderer/components/common/HotwordsEditor'
import { Badge } from '@renderer/components/ui/badge'
import { Button } from '@renderer/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle
} from '@renderer/components/ui/dialog'
import { Input } from '@renderer/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@renderer/components/ui/popover'
import { Textarea } from '@renderer/components/ui/textarea'
import { cn } from '@renderer/lib/cn'

interface SessionFormDialogProps {
  open: boolean
  mode: 'create' | 'edit'
  initialSession?: InterviewSession | null
  resumes: Resume[]
  knowledgeDocuments: KnowledgeDocument[]
  submitting?: boolean
  onOpenChange: (open: boolean) => void
  onSubmit: (values: NonNullable<CreateInterviewSessionInput>) => Promise<void>
  onExtractHotwords?: (sessionId: string) => Promise<string[]>
}

export function SessionFormDialog({
  open,
  mode,
  initialSession,
  resumes,
  knowledgeDocuments,
  submitting = false,
  onOpenChange,
  onSubmit,
  onExtractHotwords
}: SessionFormDialogProps): React.JSX.Element {
  const [title, setTitle] = React.useState('')
  const [position, setPosition] = React.useState('')
  const [jd, setJd] = React.useState('')
  const [captureMode, setCaptureMode] = React.useState<CaptureMode>('dual')
  const [resumeId, setResumeId] = React.useState<string | null>(null)
  const [mountedKbIds, setMountedKbIds] = React.useState<string[]>([])
  const [hotwords, setHotwords] = React.useState<string[]>([])
  const [extractingHotwords, setExtractingHotwords] = React.useState(false)
  const [resumePickerOpen, setResumePickerOpen] = React.useState(false)

  const selectedResume = resumeId ? resumes.find((item) => item.id === resumeId) ?? null : null

  React.useEffect(() => {
    if (!open) return
    setTitle(initialSession?.title ?? '')
    setPosition(initialSession?.position ?? '')
    setJd(initialSession?.jd ?? '')
    setCaptureMode(initialSession?.captureMode ?? 'dual')
    setResumeId(initialSession?.resumeId ?? null)
    setMountedKbIds(initialSession?.mountedKbIds ?? [])
    setHotwords(initialSession?.hotwords ?? [])
  }, [open, initialSession])

  function toggleKb(id: string): void {
    setMountedKbIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    )
  }

  async function handleExtractSessionHotwords(): Promise<void> {
    if (!initialSession?.id || !onExtractHotwords) return
    setExtractingHotwords(true)
    try {
      const extracted = await onExtractHotwords(initialSession.id)
      setHotwords(extracted)
    } catch {
      // Store surfaces error banner
    } finally {
      setExtractingHotwords(false)
    }
  }

  async function handleSubmit(event: React.FormEvent): Promise<void> {
    event.preventDefault()
    await onSubmit({
      title,
      position,
      jd,
      captureMode,
      resumeId,
      mountedKbIds,
      hotwords
    })
    onOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[88vh] max-w-xl overflow-y-auto">
        <DialogTitle>{mode === 'create' ? '新建面试会话' : '编辑岗位上下文'}</DialogTitle>
        <DialogDescription>
          岗位上下文、关联简历与挂载知识库均可留空，配置后将自动注入答题参考
        </DialogDescription>

        <form onSubmit={handleSubmit} className="mt-4 space-y-3.5">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                会话标题（留空则按时间自动命名）
              </label>
              <Input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="例如：前端一面"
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
                    'rounded-md border px-3 py-2 text-left transition-colors duration-150 cursor-pointer',
                    captureMode === option.id
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-subtle)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-surface-hover)]'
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
              rows={3}
              value={jd}
              onChange={(e) => setJd(e.target.value)}
              placeholder="粘贴岗位职责或任职要求（可选）"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 border-t border-[var(--border-subtle)] pt-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                关联简历（可选，0 或 1 份）
              </label>
              <Popover open={resumePickerOpen} onOpenChange={setResumePickerOpen}>
                <PopoverTrigger asChild>
                  <button
                    type="button"
                    className="flex h-8 w-full items-center justify-between rounded-md border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2.5 text-left text-xs text-[var(--text-primary)] transition-colors duration-150 hover:border-[var(--border-strong)] cursor-pointer"
                  >
                    <span className={cn(!selectedResume && 'text-[var(--text-muted)]')}>
                      {selectedResume
                        ? `${selectedResume.title}（${selectedResume.content.length} 字）`
                        : '不关联简历'}
                    </span>
                    <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                  </button>
                </PopoverTrigger>
                <PopoverContent align="start" className="w-[var(--radix-popover-trigger-width)] p-1">
                  <button
                    type="button"
                    onClick={() => {
                      setResumeId(null)
                      setResumePickerOpen(false)
                    }}
                    className={cn(
                      'flex w-full items-center justify-between rounded-md px-2.5 py-2 text-left text-xs transition-colors cursor-pointer',
                      resumeId === null
                        ? 'bg-[var(--accent-soft)] font-medium text-[var(--accent)]'
                        : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]'
                    )}
                  >
                    <span>不关联简历</span>
                    {resumeId === null && <Check className="h-3.5 w-3.5" />}
                  </button>
                  {resumes.map((resume) => {
                    const active = resumeId === resume.id
                    return (
                      <button
                        key={resume.id}
                        type="button"
                        onClick={() => {
                          setResumeId(resume.id)
                          setResumePickerOpen(false)
                        }}
                        className={cn(
                          'flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-2 text-left text-xs transition-colors cursor-pointer',
                          active
                            ? 'bg-[var(--accent-soft)] font-medium text-[var(--accent)]'
                            : 'text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]'
                        )}
                      >
                        <span className="truncate">
                          {resume.title}（{resume.content.length} 字）
                        </span>
                        {active && <Check className="h-3.5 w-3.5 shrink-0" />}
                      </button>
                    )
                  })}
                </PopoverContent>
              </Popover>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]">
                挂载知识文档（可选，支持多选；已选 {mountedKbIds.length} 篇）
              </label>
              {knowledgeDocuments.length === 0 ? (
                <div className="rounded-lg border border-dashed border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-2 text-xs text-[var(--text-muted)]">
                  暂无知识文档，可前往左侧「知识库」模块新建或导入
                </div>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {knowledgeDocuments.map((doc) => {
                    const selected = mountedKbIds.includes(doc.id)
                    return (
                      <button
                        key={doc.id}
                        type="button"
                        onClick={() => toggleKb(doc.id)}
                        className={cn(
                          'inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs transition-colors cursor-pointer',
                          selected
                            ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)] font-medium'
                            : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]'
                        )}
                      >
                        {selected && <Check className="h-3.5 w-3.5" />}
                        <span>{doc.title}</span>
                        {doc.isPinned && (
                          <Badge tone="accent" className="px-1.5 py-0 text-[10px]">
                            常驻
                          </Badge>
                        )}
                        <span className="text-[11px] opacity-75">
                          ({doc.charCount} 字)
                        </span>
                      </button>
                    )
                  })}
                </div>
              )}
            </div>
            <div className="border-t border-[var(--border-subtle)] pt-3">
              <HotwordsEditor
                variant="inline"
                hotwords={hotwords}
                onChange={setHotwords}
                onExtract={
                  mode === 'edit' && initialSession?.id && onExtractHotwords
                    ? handleExtractSessionHotwords
                    : undefined
                }
                extracting={extractingHotwords}
                disabled={submitting}
                helperText={
                  mode === 'edit'
                    ? '可手动维护或一键从岗位上下文提取专业术语，监听时自动注入语音识别'
                    : '可提前手动添加岗位相关专业术语，创建后也可在编辑时一键提取'
                }
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={submitting}
              onClick={() => onOpenChange(false)}
            >
              取消
            </Button>
            <Button type="submit" variant="primary" size="sm" disabled={submitting}>
              {mode === 'create' ? '创建并开始' : '保存'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
