import * as React from 'react'
import {
  FileUp,
  Loader2,
  Pin,
  PinOff,
  Plus,
  Save,
  Sparkles,
  Trash2,
  X
} from 'lucide-react'
import {
  DEFAULT_PINNED_KNOWLEDGE_CHARS,
  KNOWLEDGE_PINNED_WARN_CHAR_LIMIT,
  MAX_PINNED_KNOWLEDGE_CHARS,
  type CreateKnowledgeDocumentInput,
  type DocumentFileInspection,
  type DocumentSourceType,
  type ImportDocumentOptions,
  type KnowledgeDocument,
  type KnowledgeEnrichmentStatus,
  type PdfParseMode,
  type UpdateKnowledgeDocumentInput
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
import { Popover, PopoverContent, PopoverTrigger } from '@renderer/components/ui/popover'
import { Textarea } from '@renderer/components/ui/textarea'
import { SimpleTooltip } from '@renderer/components/ui/tooltip'
import { cn } from '@renderer/lib/cn'

interface KnowledgeBasesViewProps {
  pinnedCharLimit: number
  onUpdatePinnedCharLimit: (limit: number) => Promise<void>
  documents: KnowledgeDocument[]
  busy: boolean
  onCreateDocument: (input: CreateKnowledgeDocumentInput) => Promise<KnowledgeDocument>
  onPickAndInspectFiles: (options?: {
    title?: string
    multi?: boolean
  }) => Promise<DocumentFileInspection[]>
  onImportDocumentFiles: (
    filePaths: string[],
    options?: ImportDocumentOptions
  ) => Promise<KnowledgeDocument[]>
  onUpdateDocument: (
    id: string,
    input: UpdateKnowledgeDocumentInput
  ) => Promise<KnowledgeDocument>
  onToggleDocumentPin: (docId: string, isPinned: boolean) => Promise<KnowledgeDocument>
  onDeleteDocument: (id: string) => Promise<void>
  onEnrichDocument: (docId: string) => Promise<void>
  onExtractHotwords: (docId: string) => Promise<string[]>
}

const SOURCE_TYPE_LABEL: Record<DocumentSourceType, string> = {
  pdf: 'PDF',
  markdown: 'Markdown',
  manual: '手动条目'
}

interface EnrichmentDisplayMeta {
  status: KnowledgeEnrichmentStatus
  tooltip: string
  label: string
  colorClass: string
}

function getEnrichmentDisplay(doc: KnowledgeDocument): EnrichmentDisplayMeta {
  const status: KnowledgeEnrichmentStatus = doc.enrichmentStatus ?? 'none'
  const enrichedChunks = doc.enrichedChunks ?? 0
  const totalChunks = doc.totalChunks ?? 0

  if (status === 'enriching') {
    const progressText = totalChunks > 0 ? ` ${enrichedChunks}/${totalChunks}` : ''
    return {
      status,
      tooltip:
        totalChunks > 0
          ? `正在后台生成语义检索标签（已完成 ${enrichedChunks} / ${totalChunks} 个分段）…`
          : '正在后台生成语义检索标签…',
      label: `增强中${progressText}…`,
      colorClass: 'text-[var(--accent)]'
    }
  }
  if (status === 'enriched') {
    return {
      status,
      tooltip: `语义检索已增强（已覆盖 ${enrichedChunks} / ${totalChunks} 个分段），点击可重新生成`,
      label: '已增强',
      colorClass: 'text-[var(--status-active-text)]'
    }
  }
  return {
    status,
    tooltip: '尚未生成语义检索标签，点击立即增强',
    label: '语义增强',
    colorClass: 'text-[var(--text-muted)]'
  }
}

function PinnedLimitControl({
  pinnedCharLimit,
  onUpdatePinnedCharLimit
}: Pick<KnowledgeBasesViewProps, 'pinnedCharLimit' | 'onUpdatePinnedCharLimit'>): React.JSX.Element {
  const [open, setOpen] = React.useState(false)

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="sm">
          <Pin className="h-3.5 w-3.5" />
          常驻上限 {pinnedCharLimit.toLocaleString()} 字符
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-80 p-4" aria-label="常驻上限">
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault()
            const limit = Number(new FormData(event.currentTarget).get('limit'))
            void onUpdatePinnedCharLimit(limit)
            setOpen(false)
          }}
        >
          <label className="block space-y-1.5 text-xs font-medium">
            <span>每场面试的常驻总上限（1 至 {MAX_PINNED_KNOWLEDGE_CHARS.toLocaleString()} 字符）</span>
            <Input
              key={pinnedCharLimit}
              name="limit"
              type="number"
              required
              min={1}
              max={MAX_PINNED_KNOWLEDGE_CHARS}
              defaultValue={pinnedCharLimit}
              aria-describedby="pinned-limit-hint"
            />
          </label>
          <p id="pinned-limit-hint" className="text-xs leading-relaxed text-[var(--text-secondary)]">
            此设置对所有面试会话生效。每场挂载的常驻文档共用上限，放不下的文档优先按需检索。
            调高上限可能增加每次提问的输入费用和等待时间。
          </p>
          <div className="flex items-center justify-between">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                void onUpdatePinnedCharLimit(DEFAULT_PINNED_KNOWLEDGE_CHARS)
                setOpen(false)
              }}
            >
              恢复默认上限
            </Button>
            <Button type="submit" variant="primary" size="sm">保存</Button>
          </div>
        </form>
      </PopoverContent>
    </Popover>
  )
}

export function KnowledgeBasesView({
  pinnedCharLimit,
  onUpdatePinnedCharLimit,
  documents,
  busy,
  onCreateDocument,
  onPickAndInspectFiles,
  onImportDocumentFiles,
  onUpdateDocument,
  onToggleDocumentPin,
  onDeleteDocument,
  onEnrichDocument,
  onExtractHotwords
}: KnowledgeBasesViewProps): React.JSX.Element {
  const [selectedDocId, setSelectedDocId] = React.useState<string | null>(
    documents[0]?.id ?? null
  )
  const [draftTitle, setDraftTitle] = React.useState('')
  const [draftContent, setDraftContent] = React.useState('')
  const [docViewMode, setDocViewMode] = React.useState<'preview' | 'edit'>('preview')
  const [savedHint, setSavedHint] = React.useState(false)
  const [extractingHotwords, setExtractingHotwords] = React.useState(false)
  const [pinConfirmDoc, setPinConfirmDoc] = React.useState<KnowledgeDocument | null>(null)

  const [createDocOpen, setCreateDocOpen] = React.useState(false)
  const [newDocTitle, setNewDocTitle] = React.useState('')
  const [newDocContent, setNewDocContent] = React.useState('')
  const [deletingDoc, setDeletingDoc] = React.useState<KnowledgeDocument | null>(null)
  const [pendingImportFiles, setPendingImportFiles] = React.useState<
    DocumentFileInspection[] | null
  >(null)
  const [importNotice, setImportNotice] = React.useState<string | null>(null)

  const selectedDoc = documents.find((doc) => doc.id === selectedDocId) ?? documents[0] ?? null
  const selectedDocEnrichment = selectedDoc ? getEnrichmentDisplay(selectedDoc) : null

  React.useEffect(() => {
    if (!selectedDoc) {
      setSelectedDocId(null)
      setDraftTitle('')
      setDraftContent('')
      return
    }
    if (selectedDocId !== selectedDoc.id) {
      setSelectedDocId(selectedDoc.id)
    }
    setDraftTitle(selectedDoc.title)
    setDraftContent(selectedDoc.content)
    setSavedHint(false)
  }, [selectedDoc?.id, selectedDoc?.updatedAt])

  const isDocDirty =
    selectedDoc !== null &&
    (draftTitle.trim() !== selectedDoc.title || draftContent.trim() !== selectedDoc.content)

  async function executeImportDocs(
    filePaths: string[],
    options?: ImportDocumentOptions
  ): Promise<void> {
    try {
      const imported = await onImportDocumentFiles(filePaths, options)
      if (imported.length > 0) {
        setSelectedDocId(imported[imported.length - 1].id)
      }
      const notices = Array.from(
        new Set(
          imported
            .map((doc) => doc.importNotice?.trim())
            .filter((notice): notice is string => Boolean(notice))
        )
      )
      setImportNotice(notices.length > 0 ? notices.join('；') : null)
    } catch {
      // Store surfaces error banner
    }
  }

  async function handleImportDocs(): Promise<void> {
    try {
      const files = await onPickAndInspectFiles({
        title: '导入知识文档（PDF / Markdown）',
        multi: true
      })
      if (files.length === 0) return

      if (files.some((file) => file.sourceType === 'pdf')) {
        setPendingImportFiles(files)
        return
      }

      await executeImportDocs(files.map((file) => file.filePath))
    } catch {
      // Store surfaces error banner
    }
  }

  async function handleConfirmPdfImport(mode: PdfParseMode): Promise<void> {
    if (!pendingImportFiles || pendingImportFiles.length === 0) return
    const files = pendingImportFiles
    try {
      await executeImportDocs(
        files.map((file) => file.filePath),
        { pdfParseMode: mode }
      )
    } finally {
      setPendingImportFiles(null)
    }
  }

  async function handleCreateDoc(event: React.FormEvent): Promise<void> {
    event.preventDefault()
    if (!newDocContent.trim()) return
    const created = await onCreateDocument({
      title: newDocTitle.trim() || '未命名知识文档',
      content: newDocContent.trim(),
      sourceType: 'manual'
    })
    setSelectedDocId(created.id)
    setNewDocTitle('')
    setNewDocContent('')
    setCreateDocOpen(false)
  }

  async function handleSaveDoc(): Promise<void> {
    if (!selectedDoc) return
    await onUpdateDocument(selectedDoc.id, {
      title: draftTitle,
      content: draftContent
    })
    setSavedHint(true)
  }

  function handlePinButtonClick(doc: KnowledgeDocument): void {
    if (doc.isPinned) {
      void onToggleDocumentPin(doc.id, false)
    } else {
      setPinConfirmDoc(doc)
    }
  }

  async function handleExtractDocHotwords(): Promise<void> {
    if (!selectedDoc) return
    setExtractingHotwords(true)
    try {
      await onExtractHotwords(selectedDoc.id)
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
            知识库
          </h1>
          <p className="truncate text-xs text-[var(--text-muted)]">
            导入或编写备考资料，面试问答时按相关性自动引用
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <PinnedLimitControl
            pinnedCharLimit={pinnedCharLimit}
            onUpdatePinnedCharLimit={onUpdatePinnedCharLimit}
          />
          <Button variant="ghost" size="sm" disabled={busy} onClick={() => setCreateDocOpen(true)}>
            <Plus className="h-3.5 w-3.5" />
            <span>新建文档</span>
          </Button>
          <Button
            variant="primary"
            size="sm"
            disabled={busy}
            onClick={() => void handleImportDocs()}
          >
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
        {/* Left: Flat Knowledge Document List */}
        <aside className="flex w-64 shrink-0 flex-col border-r border-[var(--border-subtle)] bg-[var(--bg-canvas)]">
          <div className="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-3.5">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="text-xs font-medium text-[var(--text-secondary)]">全部文档</span>
              <SimpleTooltip label="常驻文档在总上限内全文引用，超出时优先按需检索">
                <span className="shrink-0 rounded bg-[var(--bg-subtle)] px-1 py-0.5 text-[10px] text-[var(--text-muted)]">
                  检索
                </span>
              </SimpleTooltip>
            </div>
            <span className="text-[11px] tabular-nums text-[var(--text-muted)]">
              {documents.length}
            </span>
          </div>

          <div className="flex-1 overflow-y-auto">
            {documents.length === 0 ? (
              <div className="px-4 py-5 text-xs leading-relaxed text-[var(--text-muted)]">
                暂无知识文档，点击右上角导入文件或新建文档
              </div>
            ) : (
              <div className="divide-y divide-[var(--border-subtle)]">
                {documents.map((doc) => {
                  const active = selectedDoc?.id === doc.id
                  const enrichment = getEnrichmentDisplay(doc)
                  return (
                    <div
                      key={doc.id}
                      className={cn(
                        'group flex items-start justify-between gap-1.5 px-3.5 py-2.5 transition-colors duration-[120ms]',
                        active
                          ? 'bg-[var(--bg-surface-hover)]'
                          : 'hover:bg-[var(--bg-surface-hover)]/70'
                      )}
                    >
                      <button
                        type="button"
                        onClick={() => setSelectedDocId(doc.id)}
                        className="min-w-0 flex-1 text-left cursor-pointer"
                      >
                        <div className="flex items-center gap-1.5">
                          <span
                            className={cn(
                              'truncate text-[13px] font-medium',
                              active ? 'text-[var(--text-primary)]' : 'text-[var(--text-secondary)]'
                            )}
                          >
                            {doc.title}
                          </span>
                          {doc.isPinned && (
                            <Badge tone="accent" className="shrink-0 px-1.5 py-0 text-[10px]">
                              常驻
                            </Badge>
                          )}
                        </div>
                        <div className="mt-1 flex items-center gap-1.5 text-[11px] tabular-nums text-[var(--text-muted)]">
                          <span>{SOURCE_TYPE_LABEL[doc.sourceType]}</span>
                          <span>·</span>
                          <span>{doc.charCount} 字</span>
                        </div>
                      </button>
                      <div className="flex shrink-0 items-center gap-0.5">
                        <SimpleTooltip label={enrichment.tooltip}>
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-label={enrichment.tooltip}
                            disabled={enrichment.status === 'enriching' || busy}
                            onClick={() => {
                              if (enrichment.status !== 'enriching') {
                                void onEnrichDocument(doc.id)
                              }
                            }}
                            className={cn('h-6 w-6', enrichment.colorClass)}
                          >
                            {enrichment.status === 'enriching' ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : (
                              <Sparkles className="h-3 w-3" />
                            )}
                          </Button>
                        </SimpleTooltip>
                        <SimpleTooltip label={doc.isPinned ? '取消常驻' : '设为常驻知识文档'}>
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-label={doc.isPinned ? '取消常驻' : '设为常驻知识文档'}
                            onClick={() => handlePinButtonClick(doc)}
                            className={cn(
                              'h-6 w-6 transition-opacity duration-[120ms]',
                              doc.isPinned
                                ? 'text-[var(--accent)] opacity-100'
                                : 'opacity-0 group-hover:opacity-100 focus:opacity-100'
                            )}
                          >
                            {doc.isPinned ? (
                              <PinOff className="h-3 w-3" />
                            ) : (
                              <Pin className="h-3 w-3" />
                            )}
                          </Button>
                        </SimpleTooltip>
                        <SimpleTooltip label="删除知识文档">
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-label="删除知识文档"
                            onClick={() => setDeletingDoc(doc)}
                            className="h-6 w-6 opacity-0 transition-opacity duration-[120ms] hover:bg-[var(--danger-soft)] hover:text-[var(--danger)] group-hover:opacity-100 focus:opacity-100"
                          >
                            <Trash2 className="h-3 w-3" />
                          </Button>
                        </SimpleTooltip>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        </aside>

        {/* Right: Document Preview, Hotwords & Editor */}
        <main className="flex min-w-0 flex-1 flex-col overflow-hidden bg-[var(--bg-canvas)]">
          {!selectedDoc ? (
            <div className="flex flex-1 items-center justify-center p-8">
              <div className="max-w-md text-center">
                <h2 className="text-[14px] font-semibold text-[var(--text-primary)]">
                  还没有知识文档
                </h2>
                <p className="mt-2 text-xs leading-relaxed text-[var(--text-secondary)]">
                  直接导入 PDF / Markdown 或手动创建八股笔记、项目复盘与高频题解，面试会话中可按需挂载。
                </p>
                <div className="mt-4 flex items-center justify-center gap-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={busy}
                    onClick={() => setCreateDocOpen(true)}
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>新建文档</span>
                  </Button>
                  <Button
                    variant="primary"
                    size="sm"
                    disabled={busy}
                    onClick={() => void handleImportDocs()}
                  >
                    <FileUp className="h-3.5 w-3.5" />
                    <span>导入文件</span>
                  </Button>
                </div>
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
                    placeholder="知识文档标题"
                    aria-label="知识文档标题"
                    className="min-w-0 max-w-sm flex-1 truncate rounded-md border border-transparent bg-transparent px-1.5 py-1 text-[13px] font-semibold text-[var(--text-primary)] transition-colors duration-[120ms] hover:border-[var(--border-subtle)] focus:border-[var(--accent)] focus:bg-[var(--bg-subtle)] focus:outline-none"
                  />
                  <Badge tone="neutral" className="shrink-0 whitespace-nowrap">
                    {SOURCE_TYPE_LABEL[selectedDoc.sourceType]}
                  </Badge>
                  {selectedDoc.isPinned && (
                    <Badge tone="accent" className="shrink-0 whitespace-nowrap">
                      常驻
                    </Badge>
                  )}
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
                      onClick={() => setDocViewMode('preview')}
                      className={cn(
                        'rounded px-2.5 py-0.5 text-xs font-medium transition-colors duration-[120ms] cursor-pointer',
                        docViewMode === 'preview'
                          ? 'bg-[var(--bg-surface)] text-[var(--text-primary)]'
                          : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                      )}
                    >
                      预览
                    </button>
                    <button
                      type="button"
                      onClick={() => setDocViewMode('edit')}
                      className={cn(
                        'rounded px-2.5 py-0.5 text-xs font-medium transition-colors duration-[120ms] cursor-pointer',
                        docViewMode === 'edit'
                          ? 'bg-[var(--bg-surface)] text-[var(--text-primary)]'
                          : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                      )}
                    >
                      编辑
                    </button>
                  </div>
                  <Button
                    variant={isDocDirty ? 'primary' : 'secondary'}
                    size="sm"
                    disabled={busy || !isDocDirty}
                    onClick={() => void handleSaveDoc()}
                  >
                    <Save className="h-3.5 w-3.5" />
                    <span>保存</span>
                  </Button>
                  {selectedDocEnrichment && (
                    <SimpleTooltip label={selectedDocEnrichment.tooltip}>
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={selectedDocEnrichment.tooltip}
                        disabled={selectedDocEnrichment.status === 'enriching' || busy}
                        onClick={() => {
                          if (selectedDocEnrichment.status !== 'enriching') {
                            void onEnrichDocument(selectedDoc.id)
                          }
                        }}
                        className={cn(
                          'h-7 gap-1 px-2 text-xs',
                          selectedDocEnrichment.colorClass
                        )}
                      >
                        {selectedDocEnrichment.status === 'enriching' ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Sparkles className="h-3.5 w-3.5" />
                        )}
                        <span>{selectedDocEnrichment.label}</span>
                      </Button>
                    </SimpleTooltip>
                  )}
                  <SimpleTooltip
                    label={selectedDoc.isPinned ? '取消常驻' : '设为常驻知识文档'}
                  >
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={selectedDoc.isPinned ? '取消常驻' : '设为常驻知识文档'}
                      aria-pressed={selectedDoc.isPinned}
                      onClick={() => handlePinButtonClick(selectedDoc)}
                      className={cn(
                        selectedDoc.isPinned &&
                          'bg-[var(--accent-soft)] text-[var(--accent)] hover:bg-[var(--accent-soft)] hover:text-[var(--accent)]'
                      )}
                    >
                      {selectedDoc.isPinned ? (
                        <PinOff className="h-3.5 w-3.5" />
                      ) : (
                        <Pin className="h-3.5 w-3.5" />
                      )}
                    </Button>
                  </SimpleTooltip>
                  <SimpleTooltip label="删除知识文档">
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label="删除当前知识文档"
                      onClick={() => setDeletingDoc(selectedDoc)}
                      className="hover:bg-[var(--danger-soft)] hover:text-[var(--danger)]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </SimpleTooltip>
                </div>
              </div>

              {/* Selected Document Hotwords Summary Bar */}
              <div className="shrink-0 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-5 py-1.5">
                <HotwordsEditor
                  variant="summary-dialog"
                  hotwords={selectedDoc.hotwords}
                  extracting={extractingHotwords}
                  disabled={busy}
                  onChange={(hotwords) => void onUpdateDocument(selectedDoc.id, { hotwords })}
                  onExtract={handleExtractDocHotwords}
                  helperText="挂载该知识文档的面试会话监听时，会自动将热词注入语音识别以提升专业术语准确度"
                />
              </div>

              {docViewMode === 'preview' ? (
                <div className="min-h-0 flex-1 overflow-y-auto px-8 py-6">
                  <div className="max-w-[720px]">
                    {draftContent.trim() ? (
                      <MarkdownContent content={draftContent} fontSize={14} />
                    ) : (
                      <p className="text-xs text-[var(--text-muted)]">
                        暂无内容，切换至「编辑」补充文档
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
                    placeholder="编辑知识文档正文，支持 Markdown 格式…"
                    className="min-h-0 flex-1 resize-none bg-[var(--bg-subtle)] font-mono text-xs leading-relaxed"
                  />
                </div>
              )}
            </div>
          )}
        </main>
      </div>

      {/* Create Manual Knowledge Document Dialog */}
      <Dialog open={createDocOpen} onOpenChange={setCreateDocOpen}>
        <DialogContent className="max-w-xl">
          <DialogTitle>新建知识文档</DialogTitle>
          <DialogDescription>
            保存后可在面试会话中按需挂载，面试问答时自动按相关性引用
          </DialogDescription>
          <form onSubmit={handleCreateDoc} className="mt-4 space-y-3.5">
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                文档标题
              </label>
              <Input
                value={newDocTitle}
                onChange={(e) => setNewDocTitle(e.target.value)}
                placeholder="例如：订单链路限流与降级复盘"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                文档内容
              </label>
              <Textarea
                rows={10}
                value={newDocContent}
                onChange={(e) => setNewDocContent(e.target.value)}
                placeholder="输入 Markdown 或纯文本笔记…"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="secondary" onClick={() => setCreateDocOpen(false)}>
                取消
              </Button>
              <Button type="submit" variant="primary" disabled={busy || !newDocContent.trim()}>
                保存知识文档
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

      {/* Pin Document Confirm */}
      <AlertDialog
        open={Boolean(pinConfirmDoc)}
        onOpenChange={(open) => {
          if (!open) setPinConfirmDoc(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogTitle>设为常驻知识文档？</AlertDialogTitle>
          <AlertDialogDescription>
            当前文档共 {pinConfirmDoc?.charCount ?? 0} 字符。每场面试挂载的常驻文档共用
            {' '}{pinnedCharLimit.toLocaleString()} 字符的上限。
            {pinConfirmDoc && pinConfirmDoc.charCount > pinnedCharLimit
              ? '本文档已超过上限，设为常驻后将优先按需检索。'
              : '剩余容量足够时会全文引用，否则优先按需检索。'}
            {pinConfirmDoc && pinConfirmDoc.charCount <= pinnedCharLimit &&
              pinConfirmDoc.charCount > KNOWLEDGE_PINNED_WARN_CHAR_LIMIT &&
              '文档较长，全文引用可能增加输入费用。'}
          </AlertDialogDescription>
          <div className="mt-5 flex justify-end gap-2">
            <AlertDialogCancel asChild>
              <Button variant="secondary">取消</Button>
            </AlertDialogCancel>
            <AlertDialogAction asChild>
              <Button
                variant="primary"
                onClick={() => {
                  if (pinConfirmDoc) {
                    void onToggleDocumentPin(pinConfirmDoc.id, true)
                    setPinConfirmDoc(null)
                  }
                }}
              >
                设为常驻
              </Button>
            </AlertDialogAction>
          </div>
        </AlertDialogContent>
      </AlertDialog>

      {/* Delete Document Confirm */}
      <AlertDialog
        open={Boolean(deletingDoc)}
        onOpenChange={(open) => {
          if (!open) setDeletingDoc(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogTitle>删除知识文档</AlertDialogTitle>
          <AlertDialogDescription>
            确定要删除知识文档「{deletingDoc?.title}」吗？已挂载的会话会自动移除该文档，历史面试会话中已保存的问答记录不受影响
          </AlertDialogDescription>
          <div className="mt-5 flex justify-end gap-2">
            <AlertDialogCancel asChild>
              <Button variant="secondary">取消</Button>
            </AlertDialogCancel>
            <AlertDialogAction asChild>
              <Button
                variant="danger"
                onClick={() => {
                  if (deletingDoc) {
                    void onDeleteDocument(deletingDoc.id)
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
