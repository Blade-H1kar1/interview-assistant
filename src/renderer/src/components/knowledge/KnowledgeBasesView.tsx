import * as React from 'react'
import {
  Edit3,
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
  KNOWLEDGE_PINNED_HARD_CAP,
  KNOWLEDGE_PINNED_WARN_CHAR_LIMIT,
  type CreateKnowledgeBaseInput,
  type CreateKnowledgeDocumentInput,
  type DocumentFileInspection,
  type DocumentSourceType,
  type ImportDocumentOptions,
  type KnowledgeBase,
  type KnowledgeDocument,
  type KnowledgeEnrichmentStatus,
  type PdfParseMode,
  type UpdateKnowledgeBaseInput,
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
import { Textarea } from '@renderer/components/ui/textarea'
import { SimpleTooltip } from '@renderer/components/ui/tooltip'
import { cn } from '@renderer/lib/cn'

interface KnowledgeBasesViewProps {
  knowledgeBases: KnowledgeBase[]
  documentsByKbId: Record<string, KnowledgeDocument[]>
  busy: boolean
  onLoadDocuments: (kbId: string) => Promise<void>
  onCreateKnowledgeBase: (input: CreateKnowledgeBaseInput) => Promise<KnowledgeBase>
  onUpdateKnowledgeBase: (id: string, input: UpdateKnowledgeBaseInput) => Promise<KnowledgeBase>
  onDeleteKnowledgeBase: (id: string) => Promise<void>
  onCreateDocument: (input: CreateKnowledgeDocumentInput) => Promise<KnowledgeDocument>
  onPickAndInspectFiles: (options?: {
    title?: string
    multi?: boolean
  }) => Promise<DocumentFileInspection[]>
  onImportDocumentFiles: (
    kbId: string,
    filePaths: string[],
    options?: ImportDocumentOptions
  ) => Promise<KnowledgeDocument[]>
  onUpdateDocument: (
    kbId: string,
    id: string,
    input: UpdateKnowledgeDocumentInput
  ) => Promise<KnowledgeDocument>
  onToggleDocumentPin: (docId: string, isPinned: boolean) => Promise<KnowledgeDocument>
  onDeleteDocument: (kbId: string, id: string) => Promise<void>
  onEnrichDocument: (kbId: string, docId: string) => Promise<void>
  onExtractHotwords: (kbId: string) => Promise<string[]>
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
    return {
      status,
      tooltip: '正在后台生成语义检索标签…',
      label: '增强中…',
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

export function KnowledgeBasesView({
  knowledgeBases,
  documentsByKbId,
  busy,
  onLoadDocuments,
  onCreateKnowledgeBase,
  onUpdateKnowledgeBase,
  onDeleteKnowledgeBase,
  onCreateDocument,
  onPickAndInspectFiles,
  onImportDocumentFiles,
  onUpdateDocument,
  onToggleDocumentPin,
  onDeleteDocument,
  onEnrichDocument,
  onExtractHotwords
}: KnowledgeBasesViewProps): React.JSX.Element {
  const [selectedKbId, setSelectedKbId] = React.useState<string | null>(
    knowledgeBases[0]?.id ?? null
  )
  const [selectedDocId, setSelectedDocId] = React.useState<string | null>(null)
  const [draftTitle, setDraftTitle] = React.useState('')
  const [draftContent, setDraftContent] = React.useState('')
  const [docViewMode, setDocViewMode] = React.useState<'preview' | 'edit'>('preview')
  const [savedHint, setSavedHint] = React.useState(false)
  const [extractingHotwords, setExtractingHotwords] = React.useState(false)
  const [pinConfirmDoc, setPinConfirmDoc] = React.useState<KnowledgeDocument | null>(null)

  // KB create/edit modal state
  const [kbModalMode, setKbModalMode] = React.useState<'create' | 'edit' | null>(null)
  const [editingKb, setEditingKb] = React.useState<KnowledgeBase | null>(null)
  const [kbName, setKbName] = React.useState('')
  const [kbDesc, setKbDesc] = React.useState('')
  const [deletingKb, setDeletingKb] = React.useState<KnowledgeBase | null>(null)

  // Manual knowledge document modal state
  const [createDocOpen, setCreateDocOpen] = React.useState(false)
  const [newDocTitle, setNewDocTitle] = React.useState('')
  const [newDocContent, setNewDocContent] = React.useState('')
  const [deletingDoc, setDeletingDoc] = React.useState<KnowledgeDocument | null>(null)
  const [pendingImport, setPendingImport] = React.useState<{
    kbId: string
    files: DocumentFileInspection[]
  } | null>(null)
  const [importNotice, setImportNotice] = React.useState<string | null>(null)

  const selectedKb =
    knowledgeBases.find((kb) => kb.id === selectedKbId) ?? knowledgeBases[0] ?? null
  const docs = selectedKb ? documentsByKbId[selectedKb.id] ?? [] : []
  const selectedDoc = docs.find((doc) => doc.id === selectedDocId) ?? docs[0] ?? null
  const selectedDocEnrichment = selectedDoc ? getEnrichmentDisplay(selectedDoc) : null

  React.useEffect(() => {
    if (!selectedKb) {
      setSelectedKbId(null)
      return
    }
    if (selectedKbId !== selectedKb.id) {
      setSelectedKbId(selectedKb.id)
    }
    void onLoadDocuments(selectedKb.id)
  }, [selectedKb?.id])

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

  function openCreateKbModal(): void {
    setEditingKb(null)
    setKbName('')
    setKbDesc('')
    setKbModalMode('create')
  }

  function openEditKbModal(kb: KnowledgeBase): void {
    setEditingKb(kb)
    setKbName(kb.name)
    setKbDesc(kb.description)
    setKbModalMode('edit')
  }

  async function handleSubmitKb(event: React.FormEvent): Promise<void> {
    event.preventDefault()
    if (!kbName.trim()) return
    if (kbModalMode === 'create') {
      const created = await onCreateKnowledgeBase({
        name: kbName.trim(),
        description: kbDesc.trim()
      })
      setSelectedKbId(created.id)
    } else if (kbModalMode === 'edit' && editingKb) {
      await onUpdateKnowledgeBase(editingKb.id, {
        name: kbName.trim(),
        description: kbDesc.trim()
      })
    }
    setKbModalMode(null)
  }

  async function executeImportDocs(
    kbId: string,
    filePaths: string[],
    options?: ImportDocumentOptions
  ): Promise<void> {
    try {
      const imported = await onImportDocumentFiles(kbId, filePaths, options)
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
    if (!selectedKb) return
    const targetKbId = selectedKb.id
    try {
      const files = await onPickAndInspectFiles({
        title: '导入知识文档（PDF / Markdown）',
        multi: true
      })
      if (files.length === 0) return

      if (files.some((file) => file.sourceType === 'pdf')) {
        setPendingImport({ kbId: targetKbId, files })
        return
      }

      await executeImportDocs(
        targetKbId,
        files.map((file) => file.filePath)
      )
    } catch {
      // Store surfaces error banner
    }
  }

  async function handleConfirmPdfImport(mode: PdfParseMode): Promise<void> {
    if (!pendingImport) return
    const { kbId, files } = pendingImport
    try {
      await executeImportDocs(
        kbId,
        files.map((file) => file.filePath),
        { pdfParseMode: mode }
      )
    } finally {
      setPendingImport(null)
    }
  }

  async function handleCreateDoc(event: React.FormEvent): Promise<void> {
    event.preventDefault()
    if (!selectedKb || !newDocContent.trim()) return
    const created = await onCreateDocument({
      kbId: selectedKb.id,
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
    if (!selectedKb || !selectedDoc) return
    await onUpdateDocument(selectedKb.id, selectedDoc.id, {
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

  async function handleExtractKbHotwords(): Promise<void> {
    if (!selectedKb) return
    setExtractingHotwords(true)
    try {
      await onExtractHotwords(selectedKb.id)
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
            按主题管理备考资料，面试问答时按相关性自动引用
          </p>
        </div>

        <Button variant="primary" size="sm" disabled={busy} onClick={openCreateKbModal}>
          <Plus className="h-3.5 w-3.5" />
          <span>新建知识库</span>
        </Button>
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
        {/* Column 1: Knowledge Base Groups */}
        <aside className="flex w-52 shrink-0 flex-col border-r border-[var(--border-subtle)] bg-[var(--bg-canvas)]">
          <div className="flex h-9 shrink-0 items-center justify-between border-b border-[var(--border-subtle)] px-3.5">
            <span className="text-xs font-medium text-[var(--text-secondary)]">全部知识库</span>
            <span className="text-[11px] tabular-nums text-[var(--text-muted)]">
              {knowledgeBases.length}
            </span>
          </div>

          <div className="flex-1 overflow-y-auto p-1.5">
            {knowledgeBases.length === 0 ? (
              <div className="px-2.5 py-4 text-xs leading-relaxed text-[var(--text-muted)]">
                暂无知识库，点击右上角新建主题分组
              </div>
            ) : (
              <div className="space-y-0.5">
                {knowledgeBases.map((kb) => {
                  const active = selectedKb?.id === kb.id
                  return (
                    <div
                      key={kb.id}
                      className={cn(
                        'group flex h-9 items-center justify-between gap-1 rounded-md px-2.5 transition-colors duration-[120ms]',
                        active
                          ? 'bg-[var(--bg-surface-hover)] text-[var(--text-primary)]'
                          : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]/70 hover:text-[var(--text-primary)]'
                      )}
                    >
                      <button
                        type="button"
                        onClick={() => setSelectedKbId(kb.id)}
                        className="flex min-w-0 flex-1 items-center justify-between gap-2 text-left cursor-pointer"
                      >
                        <span className="truncate text-[13px] font-medium">{kb.name}</span>
                        <span className="shrink-0 rounded-full bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-[var(--text-muted)] group-hover:hidden">
                          {kb.documentCount}
                        </span>
                      </button>

                      <div className="hidden shrink-0 items-center gap-0.5 group-hover:flex focus-within:flex">
                        <SimpleTooltip label="编辑知识库">
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-label="编辑知识库"
                            onClick={() => openEditKbModal(kb)}
                            className="h-6 w-6"
                          >
                            <Edit3 className="h-3 w-3" />
                          </Button>
                        </SimpleTooltip>
                        <SimpleTooltip label="删除知识库">
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-label="删除知识库"
                            onClick={() => setDeletingKb(kb)}
                            className="h-6 w-6 hover:bg-[var(--danger-soft)] hover:text-[var(--danger)]"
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

        {/* Column 2 & 3: Documents + Editor */}
        {!selectedKb ? (
          <main className="flex flex-1 items-center justify-center p-8">
            <div className="max-w-md text-center">
              <h2 className="text-[14px] font-semibold text-[var(--text-primary)]">还没有知识库</h2>
              <p className="mt-2 text-xs leading-relaxed text-[var(--text-secondary)]">
                将八股笔记、项目复盘与高频题解按主题归档，面试会话中可按需挂载。
              </p>
              <Button variant="primary" size="sm" className="mt-4" onClick={openCreateKbModal}>
                <Plus className="h-3.5 w-3.5" />
                <span>新建知识库</span>
              </Button>
            </div>
          </main>
        ) : (
          <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
            {/* Selected KB Hotwords Summary Bar */}
            <div className="shrink-0 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-5 py-1.5">
              <HotwordsEditor
                variant="summary-dialog"
                hotwords={selectedKb.hotwords}
                extracting={extractingHotwords}
                disabled={busy}
                label={`知识库热词表（${selectedKb.name}）`}
                onChange={(hotwords) => void onUpdateKnowledgeBase(selectedKb.id, { hotwords })}
                onExtract={handleExtractKbHotwords}
              />
            </div>

            <div className="flex min-h-0 flex-1 overflow-hidden">
              {/* Column 2: Document List */}
            <div className="flex w-60 shrink-0 flex-col border-r border-[var(--border-subtle)] bg-[var(--bg-canvas)]">
              <div className="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-3">
                <div className="flex min-w-0 items-center gap-1.5">
                  <span className="truncate text-xs font-medium text-[var(--text-primary)]">
                    {selectedKb.name}
                  </span>
                  <SimpleTooltip label="默认按问题相关性检索匹配片段，仅常驻文档全量注入">
                    <span className="shrink-0 rounded bg-[var(--bg-subtle)] px-1 py-0.5 text-[10px] text-[var(--text-muted)]">
                      检索
                    </span>
                  </SimpleTooltip>
                </div>

                <div className="flex shrink-0 items-center gap-0.5">
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={busy}
                    onClick={() => setCreateDocOpen(true)}
                    className="h-6 px-1.5 text-[11px]"
                  >
                    <Plus className="h-3 w-3" />
                    <span>新建</span>
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={busy}
                    onClick={() => void handleImportDocs()}
                    className="h-6 px-1.5 text-[11px]"
                  >
                    <FileUp className="h-3 w-3" />
                    <span>导入</span>
                  </Button>
                </div>
              </div>

              <div className="flex-1 overflow-y-auto">
                {docs.length === 0 ? (
                  <div className="px-3.5 py-5 text-xs leading-relaxed text-[var(--text-muted)]">
                    暂无知识文档，点击上方新建或导入文件
                  </div>
                ) : (
                  <div className="divide-y divide-[var(--border-subtle)]">
                    {docs.map((doc) => {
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
                                    void onEnrichDocument(selectedKb.id, doc.id)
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
            </div>

            {/* Column 3: Document Preview & Editor */}
            <div className="flex min-w-0 flex-1 flex-col overflow-hidden bg-[var(--bg-canvas)]">
              {!selectedDoc ? (
                <div className="flex flex-1 items-center justify-center text-xs text-[var(--text-muted)]">
                  选择左侧知识文档预览或编辑内容
                </div>
              ) : (
                <>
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
                                void onEnrichDocument(selectedKb.id, selectedDoc.id)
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
                </>
              )}
            </div>
            </div>
          </div>
        )}
      </div>

      {/* Create / Rename KB Dialog */}
      <Dialog
        open={kbModalMode !== null}
        onOpenChange={(open) => {
          if (!open) setKbModalMode(null)
        }}
      >
        <DialogContent className="max-w-md">
          <DialogTitle>{kbModalMode === 'create' ? '新建知识库' : '编辑知识库'}</DialogTitle>
          <DialogDescription>
            按技术方向或项目主题分组组织知识文档，便于在不同面试会话中按需挂载
          </DialogDescription>
          <form onSubmit={handleSubmitKb} className="mt-4 space-y-3.5">
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                知识库名称
              </label>
              <Input
                value={kbName}
                onChange={(e) => setKbName(e.target.value)}
                placeholder="例如：分布式缓存与 Redis 专题"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                简介说明（可选）
              </label>
              <Textarea
                rows={3}
                value={kbDesc}
                onChange={(e) => setKbDesc(e.target.value)}
                placeholder="简要说明该知识库包含的备考范围…"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="secondary" onClick={() => setKbModalMode(null)}>
                取消
              </Button>
              <Button type="submit" variant="primary" disabled={busy || !kbName.trim()}>
                {kbModalMode === 'create' ? '创建知识库' : '保存修改'}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Create Manual Knowledge Document Dialog */}
      <Dialog open={createDocOpen} onOpenChange={setCreateDocOpen}>
        <DialogContent className="max-w-xl">
          <DialogTitle>新建知识文档</DialogTitle>
          <DialogDescription>
            保存至「{selectedKb?.name}」，面试问答时将自动按相关性引用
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
        open={Boolean(pendingImport)}
        files={pendingImport?.files ?? []}
        busy={busy}
        onConfirm={(mode) => void handleConfirmPdfImport(mode)}
        onCancel={() => setPendingImport(null)}
      />

      {/* Delete KB Confirm */}
      <AlertDialog
        open={Boolean(deletingKb)}
        onOpenChange={(open) => {
          if (!open) setDeletingKb(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogTitle>删除知识库</AlertDialogTitle>
          <AlertDialogDescription>
            确定要删除知识库「{deletingKb?.name}」及其全部知识文档吗？历史面试会话中已保存的问答记录与来源徽章不会受到影响
          </AlertDialogDescription>
          <div className="mt-5 flex justify-end gap-2">
            <AlertDialogCancel asChild>
              <Button variant="secondary">取消</Button>
            </AlertDialogCancel>
            <AlertDialogAction asChild>
              <Button
                variant="danger"
                onClick={() => {
                  if (deletingKb) {
                    void onDeleteKnowledgeBase(deletingKb.id)
                  }
                }}
              >
                确认删除
              </Button>
            </AlertDialogAction>
          </div>
        </AlertDialogContent>
      </AlertDialog>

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
            设为常驻后，整篇文档将全量注入每次提问上下文，请控制篇幅不要太长（当前共{' '}
            {pinConfirmDoc?.charCount ?? 0} 字）。
            {pinConfirmDoc && pinConfirmDoc.charCount > KNOWLEDGE_PINNED_HARD_CAP
              ? ` 当前文档已超过常驻硬上限（${KNOWLEDGE_PINNED_HARD_CAP} 字），设为常驻后将自动转为高优先级按需检索，避免拖慢回答速度。`
              : pinConfirmDoc && pinConfirmDoc.charCount > KNOWLEDGE_PINNED_WARN_CHAR_LIMIT
                ? ` 当前文档已超过建议长度（${KNOWLEDGE_PINNED_WARN_CHAR_LIMIT} 字），可能占用较多上下文空间。`
                : ''}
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
            确定要删除知识文档「{deletingDoc?.title}」吗？历史面试会话中已保存的问答记录不受影响
          </AlertDialogDescription>
          <div className="mt-5 flex justify-end gap-2">
            <AlertDialogCancel asChild>
              <Button variant="secondary">取消</Button>
            </AlertDialogCancel>
            <AlertDialogAction asChild>
              <Button
                variant="danger"
                onClick={() => {
                  if (selectedKb && deletingDoc) {
                    void onDeleteDocument(selectedKb.id, deletingDoc.id)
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
