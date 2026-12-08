import * as React from 'react'
import { FileText, FileUp, Plus, Save, Trash2, X } from 'lucide-react'
import type {
  CreateResumeInput,
  DocumentFileInspection,
  DocumentSourceType,
  ImportDocumentOptions,
  PdfParseMode,
  Resume,
  UpdateResumeInput
} from '@shared/domain'
import { HotwordsEditor } from '@renderer/components/common/HotwordsEditor'
import { PdfImportModeDialog } from '@renderer/components/common/PdfImportModeDialog'
import { MarkdownContent } from '@renderer/components/qa/MarkdownContent'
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
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle
} from '@renderer/components/ui/dialog'
import { Input } from '@renderer/components/ui/input'
import { Textarea } from '@renderer/components/ui/textarea'
import { SimpleTooltip } from '@renderer/components/ui/tooltip'
import { cn } from '@renderer/lib/cn'

interface ResumesViewProps {
  resumes: Resume[]
  busy: boolean
  onCreateResume: (input: CreateResumeInput) => Promise<Resume>
  onPickAndInspectFiles: (options?: {
    title?: string
    multi?: boolean
  }) => Promise<DocumentFileInspection[]>
  onImportResumeFile: (filePath: string, options?: ImportDocumentOptions) => Promise<Resume>
  onUpdateResume: (id: string, input: UpdateResumeInput) => Promise<Resume>
  onDeleteResume: (id: string) => Promise<void>
  onExtractHotwords: (resumeId: string) => Promise<string[]>
}

const SOURCE_TYPE_LABEL: Record<DocumentSourceType, string> = {
  pdf: 'PDF',
  markdown: 'Markdown',
  manual: '手动文本'
}

export function ResumesView({
  resumes,
  busy,
  onCreateResume,
  onPickAndInspectFiles,
  onImportResumeFile,
  onUpdateResume,
  onDeleteResume,
  onExtractHotwords
}: ResumesViewProps): React.JSX.Element {
  const [selectedId, setSelectedId] = React.useState<string | null>(resumes[0]?.id ?? null)
  const [draftTitle, setDraftTitle] = React.useState('')
  const [draftContent, setDraftContent] = React.useState('')
  const [viewMode, setViewMode] = React.useState<'preview' | 'edit'>('preview')
  const [savedHint, setSavedHint] = React.useState(false)
  const [extractingHotwords, setExtractingHotwords] = React.useState(false)

  const [createOpen, setCreateOpen] = React.useState(false)
  const [newTitle, setNewTitle] = React.useState('')
  const [newContent, setNewContent] = React.useState('')
  const [deletingResume, setDeletingResume] = React.useState<Resume | null>(null)
  const [pendingImportFiles, setPendingImportFiles] = React.useState<
    DocumentFileInspection[] | null
  >(null)
  const [importNotice, setImportNotice] = React.useState<string | null>(null)

  const selectedResume = resumes.find((item) => item.id === selectedId) ?? resumes[0] ?? null

  React.useEffect(() => {
    if (!selectedResume) {
      setSelectedId(null)
      setDraftTitle('')
      setDraftContent('')
      return
    }
    if (selectedId !== selectedResume.id) {
      setSelectedId(selectedResume.id)
    }
    setDraftTitle(selectedResume.title)
    setDraftContent(selectedResume.content)
    setSavedHint(false)
  }, [selectedResume?.id, selectedResume?.updatedAt])

  const isDirty =
    selectedResume !== null &&
    (draftTitle.trim() !== selectedResume.title || draftContent.trim() !== selectedResume.content)

  async function executeImportResume(
    filePath: string,
    options?: ImportDocumentOptions
  ): Promise<void> {
    try {
      const imported = await onImportResumeFile(filePath, options)
      setSelectedId(imported.id)
      setImportNotice(imported.importNotice?.trim() || null)
    } catch {
      // Error banner is handled by store
    }
  }

  async function handleImport(): Promise<void> {
    try {
      const files = await onPickAndInspectFiles({
        title: '导入简历（PDF / Markdown）',
        multi: false
      })
      if (files.length === 0) return

      if (files.some((file) => file.sourceType === 'pdf')) {
        setPendingImportFiles(files)
        return
      }

      await executeImportResume(files[0].filePath)
    } catch {
      // Error banner is handled by store
    }
  }

  async function handleConfirmPdfImport(mode: PdfParseMode): Promise<void> {
    if (!pendingImportFiles || pendingImportFiles.length === 0) return
    const targetFile = pendingImportFiles[0]
    try {
      await executeImportResume(targetFile.filePath, { pdfParseMode: mode })
    } finally {
      setPendingImportFiles(null)
    }
  }

  async function handleCreateManual(event: React.FormEvent): Promise<void> {
    event.preventDefault()
    if (!newContent.trim()) return
    const created = await onCreateResume({
      title: newTitle.trim() || '个人简历',
      content: newContent.trim(),
      sourceType: 'manual'
    })
    setSelectedId(created.id)
    setNewTitle('')
    setNewContent('')
    setCreateOpen(false)
  }

  async function handleSaveEdit(): Promise<void> {
    if (!selectedResume) return
    await onUpdateResume(selectedResume.id, {
      title: draftTitle,
      content: draftContent
    })
    setSavedHint(true)
  }

  async function handleExtractHotwords(): Promise<void> {
    if (!selectedResume) return
    setExtractingHotwords(true)
    try {
      await onExtractHotwords(selectedResume.id)
    } catch {
      // Store surfaces error banner
    } finally {
      setExtractingHotwords(false)
    }
  }

  return (
    <div className="flex h-full flex-col overflow-hidden bg-[var(--bg-canvas)]">
      <header className="flex h-12 shrink-0 items-center justify-between gap-4 border-b border-[var(--border-subtle)] px-5">
        <div className="flex min-w-0 items-baseline gap-3">
          <h1 className="shrink-0 text-[14px] font-semibold tracking-tight text-[var(--text-primary)]">
            简历
          </h1>
          <p className="truncate text-xs text-[var(--text-muted)]">
            导入 PDF / Markdown，删改不影响历史问答
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <Button variant="ghost" size="sm" disabled={busy} onClick={() => setCreateOpen(true)}>
            <Plus className="h-3.5 w-3.5" />
            <span>新建文本</span>
          </Button>
          <Button variant="primary" size="sm" disabled={busy} onClick={() => void handleImport()}>
            <FileUp className="h-3.5 w-3.5" />
            <span>导入文件</span>
          </Button>
        </div>
      </header>

      {importNotice && (
        <div
          role="status"
          className="flex items-center justify-between gap-3 border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-5 py-2 text-xs text-[var(--text-secondary)]"
        >
          <span>{importNotice}</span>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="关闭提示"
            onClick={() => setImportNotice(null)}
            className="h-6 w-6 shrink-0 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          >
            <X className="h-3.5 w-3.5" />
          </Button>
        </div>
      )}

      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Left: Linear Row-Style Resume List */}
        <aside className="flex w-60 shrink-0 flex-col border-r border-[var(--border-subtle)] bg-[var(--bg-canvas)]">
          <div className="flex h-9 shrink-0 items-center justify-between border-b border-[var(--border-subtle)] px-3.5">
            <span className="text-xs font-medium text-[var(--text-secondary)]">全部简历</span>
            <span className="text-[11px] tabular-nums text-[var(--text-muted)]">
              {resumes.length}
            </span>
          </div>

          <div className="flex-1 overflow-y-auto">
            {resumes.length === 0 ? (
              <div className="px-4 py-5 text-xs leading-relaxed text-[var(--text-muted)]">
                暂无简历，点击右上角导入文件或新建文本
              </div>
            ) : (
              <div className="divide-y divide-[var(--border-subtle)]">
                {resumes.map((resume) => {
                  const active = selectedResume?.id === resume.id
                  return (
                    <div
                      key={resume.id}
                      className={cn(
                        'group flex items-start justify-between gap-2 px-3.5 py-2.5 transition-colors duration-[120ms]',
                        active
                          ? 'bg-[var(--bg-surface-hover)]'
                          : 'hover:bg-[var(--bg-surface-hover)]/70'
                      )}
                    >
                      <button
                        type="button"
                        onClick={() => setSelectedId(resume.id)}
                        className="min-w-0 flex-1 text-left cursor-pointer"
                      >
                        <div className="flex items-center gap-1.5">
                          <FileText
                            className={cn(
                              'h-3.5 w-3.5 shrink-0',
                              active ? 'text-[var(--accent)]' : 'text-[var(--text-muted)]'
                            )}
                          />
                          <span
                            className={cn(
                              'truncate text-[13px] font-medium',
                              active ? 'text-[var(--text-primary)]' : 'text-[var(--text-secondary)]'
                            )}
                          >
                            {resume.title}
                          </span>
                        </div>
                        <div className="mt-1 pl-5 text-[11px] tabular-nums text-[var(--text-muted)]">
                          {SOURCE_TYPE_LABEL[resume.sourceType]} · {resume.content.length} 字
                        </div>
                      </button>

                      <SimpleTooltip label="删除简历">
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label="删除简历"
                          onClick={() => setDeletingResume(resume)}
                          className="h-6 w-6 opacity-0 transition-opacity duration-[120ms] hover:bg-[var(--danger-soft)] hover:text-[var(--danger)] group-hover:opacity-100 focus:opacity-100"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </SimpleTooltip>
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        </aside>

        {/* Right: Document-Style Resume Preview & Editor */}
        <main className="flex min-w-0 flex-1 flex-col overflow-hidden bg-[var(--bg-canvas)]">
          {!selectedResume ? (
            <div className="flex flex-1 items-center justify-center p-8">
              <div className="max-w-md text-center">
                <h2 className="text-[14px] font-semibold text-[var(--text-primary)]">还没有简历</h2>
                <p className="mt-2 text-xs leading-relaxed text-[var(--text-secondary)]">
                  导入 PDF / Markdown 或手动创建后，可在面试会话中关联并在提问时自动引用。
                </p>
              </div>
            </div>
          ) : (
            <div className="flex min-h-0 flex-1 flex-col">
              <div className="flex h-11 shrink-0 items-center justify-between gap-3 border-b border-[var(--border-subtle)] px-5">
                <div className="flex min-w-0 flex-1 items-center gap-2.5">
                  <input
                    value={draftTitle}
                    onChange={(e) => {
                      setDraftTitle(e.target.value)
                      setSavedHint(false)
                    }}
                    placeholder="简历标题"
                    aria-label="简历标题"
                    className="min-w-0 max-w-sm flex-1 truncate rounded-md border border-transparent bg-transparent px-1.5 py-1 text-[13px] font-semibold text-[var(--text-primary)] transition-colors duration-[120ms] hover:border-[var(--border-subtle)] focus:border-[var(--accent)] focus:bg-[var(--bg-subtle)] focus:outline-none"
                  />
                  <Badge tone="neutral" className="shrink-0 whitespace-nowrap">
                    {SOURCE_TYPE_LABEL[selectedResume.sourceType]}
                  </Badge>
                  <span className="shrink-0 whitespace-nowrap text-xs tabular-nums text-[var(--text-muted)]">
                    {draftContent.trim().length} 字
                  </span>
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  {savedHint && (
                    <span className="whitespace-nowrap text-xs text-[var(--status-active-text)]">
                      已保存
                    </span>
                  )}
                  <div className="inline-flex rounded-md border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-0.5">
                    <button
                      type="button"
                      onClick={() => setViewMode('preview')}
                      className={cn(
                        'rounded px-2.5 py-0.5 text-xs font-medium transition-colors duration-[120ms] cursor-pointer',
                        viewMode === 'preview'
                          ? 'bg-[var(--bg-surface)] text-[var(--text-primary)]'
                          : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                      )}
                    >
                      预览
                    </button>
                    <button
                      type="button"
                      onClick={() => setViewMode('edit')}
                      className={cn(
                        'rounded px-2.5 py-0.5 text-xs font-medium transition-colors duration-[120ms] cursor-pointer',
                        viewMode === 'edit'
                          ? 'bg-[var(--bg-surface)] text-[var(--text-primary)]'
                          : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                      )}
                    >
                      编辑
                    </button>
                  </div>
                  <Button
                    variant={isDirty ? 'primary' : 'secondary'}
                    size="sm"
                    disabled={busy || !isDirty}
                    onClick={() => void handleSaveEdit()}
                  >
                    <Save className="h-3.5 w-3.5" />
                    <span>保存</span>
                  </Button>
                </div>
              </div>

              <div className="shrink-0 border-b border-[var(--border-subtle)] px-5 py-1.5">
                <HotwordsEditor
                  variant="summary-dialog"
                  hotwords={selectedResume.hotwords}
                  extracting={extractingHotwords}
                  disabled={busy}
                  onChange={(hotwords) => void onUpdateResume(selectedResume.id, { hotwords })}
                  onExtract={handleExtractHotwords}
                  helperText="关联该简历的面试会话监听时，会自动将热词注入语音识别以提升专业术语准确度"
                />
              </div>

              {viewMode === 'preview' ? (
                <div className="min-h-0 flex-1 overflow-y-auto px-8 py-6">
                  <div className="max-w-[720px]">
                    {draftContent.trim() ? (
                      <MarkdownContent content={draftContent} fontSize={14} />
                    ) : (
                      <p className="text-xs text-[var(--text-muted)]">
                        暂无内容，切换至「编辑」补充简历
                      </p>
                    )}
                  </div>
                </div>
              ) : (
                <div className="flex min-h-0 flex-1 flex-col p-5">
                  <Textarea
                    value={draftContent}
                    onChange={(e) => {
                      setDraftContent(e.target.value)
                      setSavedHint(false)
                    }}
                    placeholder="粘贴或编辑教育背景、工作经历与核心项目…"
                    className="min-h-0 flex-1 resize-none bg-[var(--bg-subtle)] font-mono text-xs leading-relaxed"
                  />
                </div>
              )}
            </div>
          )}
        </main>
      </div>

      {/* Create Manual Resume Dialog */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-w-xl">
          <DialogTitle>新建文本简历</DialogTitle>
          <DialogDescription>
            直接粘贴或编写纯文本简历，保存后即可在面试会话中按需关联
          </DialogDescription>
          <form onSubmit={handleCreateManual} className="mt-4 space-y-3.5">
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                简历标题
              </label>
              <Input
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="例如：高级后端工程师简历-2026"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                简历内容
              </label>
              <Textarea
                rows={10}
                value={newContent}
                onChange={(e) => setNewContent(e.target.value)}
                placeholder="粘贴你的教育背景、工作经历、核心项目与量化成果…"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="secondary" onClick={() => setCreateOpen(false)}>
                取消
              </Button>
              <Button
                type="submit"
                variant="primary"
                disabled={busy || !newContent.trim()}
              >
                保存简历
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <PdfImportModeDialog
        open={Boolean(pendingImportFiles)}
        files={pendingImportFiles ?? []}
        busy={busy}
        onConfirm={(mode) => void handleConfirmPdfImport(mode)}
        onCancel={() => setPendingImportFiles(null)}
      />

      {/* Delete Resume Confirm */}
      <AlertDialog
        open={Boolean(deletingResume)}
        onOpenChange={(open) => {
          if (!open) setDeletingResume(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogTitle>删除简历</AlertDialogTitle>
          <AlertDialogDescription>
            确定要删除简历「{deletingResume?.title}」吗？历史面试会话中已保存的问答记录与来源徽章不会受到影响
          </AlertDialogDescription>
          <div className="mt-5 flex justify-end gap-2">
            <AlertDialogCancel asChild>
              <Button variant="secondary">取消</Button>
            </AlertDialogCancel>
            <AlertDialogAction asChild>
              <Button
                variant="danger"
                onClick={() => {
                  if (deletingResume) {
                    void onDeleteResume(deletingResume.id)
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
