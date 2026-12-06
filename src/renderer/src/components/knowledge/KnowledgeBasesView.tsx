import * as React from 'react'
import {
  BookOpen,
  Edit3,
  Eye,
  FileText,
  FileUp,
  FolderPlus,
  Plus,
  Save,
  Trash2
} from 'lucide-react'
import {
  KNOWLEDGE_DIRECT_INJECTION_CHAR_LIMIT,
  type CreateKnowledgeBaseInput,
  type CreateKnowledgeDocumentInput,
  type DocumentSourceType,
  type KnowledgeBase,
  type KnowledgeDocument,
  type UpdateKnowledgeBaseInput,
  type UpdateKnowledgeDocumentInput
} from '@shared/domain'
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
  onImportDocuments: (kbId: string) => Promise<KnowledgeDocument[]>
  onUpdateDocument: (
    kbId: string,
    id: string,
    input: UpdateKnowledgeDocumentInput
  ) => Promise<KnowledgeDocument>
  onDeleteDocument: (kbId: string, id: string) => Promise<void>
}

const SOURCE_TYPE_LABEL: Record<DocumentSourceType, string> = {
  pdf: 'PDF',
  markdown: 'Markdown',
  manual: '手动条目'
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
  onImportDocuments,
  onUpdateDocument,
  onDeleteDocument
}: KnowledgeBasesViewProps): React.JSX.Element {
  const [selectedKbId, setSelectedKbId] = React.useState<string | null>(
    knowledgeBases[0]?.id ?? null
  )
  const [selectedDocId, setSelectedDocId] = React.useState<string | null>(null)
  const [draftTitle, setDraftTitle] = React.useState('')
  const [draftContent, setDraftContent] = React.useState('')
  const [docViewMode, setDocViewMode] = React.useState<'preview' | 'edit'>('preview')
  const [savedHint, setSavedHint] = React.useState(false)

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

  const selectedKb =
    knowledgeBases.find((kb) => kb.id === selectedKbId) ?? knowledgeBases[0] ?? null
  const docs = selectedKb ? documentsByKbId[selectedKb.id] ?? [] : []
  const selectedDoc = docs.find((doc) => doc.id === selectedDocId) ?? docs[0] ?? null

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

  async function handleImportDocs(): Promise<void> {
    if (!selectedKb) return
    try {
      const imported = await onImportDocuments(selectedKb.id)
      if (imported.length > 0) {
        setSelectedDocId(imported[imported.length - 1].id)
      }
    } catch {
      // Store surfaces error banner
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

  return (
    <div className="flex h-full flex-col overflow-hidden">
      <header className="flex h-14 shrink-0 items-center justify-between gap-4 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-6">
        <div className="flex min-w-0 items-baseline gap-3">
          <h1 className="shrink-0 text-[15px] font-semibold tracking-tight text-[var(--text-primary)]">
            知识库
          </h1>
          <p className="truncate text-xs text-[var(--text-muted)]">
            按主题分组管理知识文档，面试问答时按相关性自动引用
          </p>
        </div>

        <Button variant="primary" size="sm" disabled={busy} onClick={openCreateKbModal}>
          <FolderPlus className="h-3.5 w-3.5" />
          <span>新建知识库</span>
        </Button>
      </header>

      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Column 1: Knowledge Base Groups */}
        <aside className="flex w-60 shrink-0 flex-col border-r border-[var(--border-subtle)] bg-[var(--bg-sidebar)]">
          <div className="flex h-10 shrink-0 items-center justify-between border-b border-[var(--border-subtle)] px-3.5 text-xs font-semibold text-[var(--text-primary)]">
            <span>知识库分组</span>
            <span className="text-[11px] font-normal tabular-nums text-[var(--text-muted)]">
              {knowledgeBases.length}
            </span>
          </div>

          <div className="flex-1 overflow-y-auto p-2">
            {knowledgeBases.length === 0 ? (
              <div className="rounded-md border border-dashed border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3.5 text-xs leading-relaxed text-[var(--text-muted)]">
                暂无知识库，可按技术方向或项目主题新建分组。
              </div>
            ) : (
              <div className="space-y-1">
                {knowledgeBases.map((kb) => {
                  const active = selectedKb?.id === kb.id
                  return (
                    <div
                      key={kb.id}
                      className={cn(
                        'group rounded-md border px-2.5 py-2 transition-colors duration-150',
                        active
                          ? 'border-[var(--accent)]/40 bg-[var(--accent-soft)]'
                          : 'border-transparent hover:border-[var(--border-subtle)] hover:bg-[var(--bg-surface-hover)]'
                      )}
                    >
                      <div className="flex items-start justify-between gap-1.5">
                        <button
                          type="button"
                          onClick={() => setSelectedKbId(kb.id)}
                          className="min-w-0 flex-1 text-left cursor-pointer"
                        >
                          <div className="flex items-center gap-1.5">
                            <BookOpen
                              className={cn(
                                'h-3.5 w-3.5 shrink-0',
                                active ? 'text-[var(--accent)]' : 'text-[var(--text-muted)]'
                              )}
                            />
                            <span className="truncate text-xs font-semibold text-[var(--text-primary)]">
                              {kb.name}
                            </span>
                          </div>
                          {kb.description && (
                            <p className="mt-1 line-clamp-1 text-[11px] text-[var(--text-secondary)]">
                              {kb.description}
                            </p>
                          )}
                          <div className="mt-1.5 flex items-center gap-1.5 text-[11px] tabular-nums text-[var(--text-muted)]">
                            <span>{kb.documentCount} 篇</span>
                            <span>·</span>
                            <span>{kb.totalCharCount} 字</span>
                          </div>
                        </button>

                        <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                          <Button
                            variant="ghost"
                            size="icon"
                            title="重命名知识库"
                            aria-label="重命名知识库"
                            onClick={() => openEditKbModal(kb)}
                            className="h-6 w-6"
                          >
                            <Edit3 className="h-3 w-3" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            title="删除知识库"
                            aria-label="删除知识库"
                            onClick={() => setDeletingKb(kb)}
                            className="h-6 w-6"
                          >
                            <Trash2 className="h-3 w-3 text-[var(--danger)]" />
                          </Button>
                        </div>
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
          <main className="flex flex-1 items-center justify-center bg-[var(--bg-canvas)] p-8">
            <div className="max-w-md rounded-lg border border-dashed border-[var(--border-strong)] bg-[var(--bg-surface)] p-7 text-center">
              <h2 className="text-sm font-semibold text-[var(--text-primary)]">还没有知识库</h2>
              <p className="mt-1.5 text-xs leading-relaxed text-[var(--text-secondary)]">
                将八股笔记、项目复盘与高频题解按主题归档，面试会话中可按需挂载。
              </p>
              <Button variant="primary" size="sm" className="mt-4" onClick={openCreateKbModal}>
                <FolderPlus className="h-3.5 w-3.5" />
                <span>新建知识库</span>
              </Button>
            </div>
          </main>
        ) : (
          <div className="flex min-w-0 flex-1 flex-col overflow-hidden bg-[var(--bg-canvas)]">
            <div className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-5">
              <div className="flex min-w-0 items-center gap-2">
                <h2 className="truncate text-[13px] font-semibold text-[var(--text-primary)]">
                  {selectedKb.name}
                </h2>
                <Badge tone="neutral" className="shrink-0">
                  {selectedKb.totalCharCount <= KNOWLEDGE_DIRECT_INJECTION_CHAR_LIMIT
                    ? '全文直注'
                    : '智能检索'}
                </Badge>
                {selectedKb.description && (
                  <span className="truncate text-xs text-[var(--text-muted)]">
                    · {selectedKb.description}
                  </span>
                )}
              </div>

              <div className="flex shrink-0 items-center gap-2">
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

            <div className="flex min-h-0 flex-1 overflow-hidden">
              {/* Document list */}
              <div className="flex w-60 shrink-0 flex-col border-r border-[var(--border-subtle)] bg-[var(--bg-sidebar)]">
                <div className="flex h-9 shrink-0 items-center justify-between border-b border-[var(--border-subtle)] px-3.5 text-[11px] font-semibold text-[var(--text-muted)]">
                  <span>知识文档</span>
                  <span className="tabular-nums">{docs.length}</span>
                </div>
                <div className="flex-1 overflow-y-auto p-2">
                  {docs.length === 0 ? (
                    <div className="rounded-md border border-dashed border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3 text-xs leading-relaxed text-[var(--text-muted)]">
                      暂无知识文档，点击右上角导入文件或新建文档。
                    </div>
                  ) : (
                    <div className="space-y-1">
                      {docs.map((doc) => {
                        const active = selectedDoc?.id === doc.id
                        return (
                          <div
                            key={doc.id}
                            className={cn(
                              'group flex items-start justify-between gap-1.5 rounded-md border px-2.5 py-2 transition-colors duration-150',
                              active
                                ? 'border-[var(--accent)]/40 bg-[var(--accent-soft)]'
                                : 'border-transparent hover:border-[var(--border-subtle)] hover:bg-[var(--bg-surface-hover)]'
                            )}
                          >
                            <button
                              type="button"
                              onClick={() => setSelectedDocId(doc.id)}
                              className="min-w-0 flex-1 text-left cursor-pointer"
                            >
                              <div className="flex items-center gap-1.5">
                                <FileText
                                  className={cn(
                                    'h-3.5 w-3.5 shrink-0',
                                    active ? 'text-[var(--accent)]' : 'text-[var(--text-muted)]'
                                  )}
                                />
                                <span className="truncate text-xs font-medium text-[var(--text-primary)]">
                                  {doc.title}
                                </span>
                              </div>
                              <div className="mt-1 flex items-center gap-1.5 text-[11px] tabular-nums text-[var(--text-muted)]">
                                <span>{SOURCE_TYPE_LABEL[doc.sourceType]}</span>
                                <span>·</span>
                                <span>{doc.charCount} 字</span>
                              </div>
                            </button>
                            <Button
                              variant="ghost"
                              size="icon"
                              title="删除知识文档"
                              aria-label="删除知识文档"
                              onClick={() => setDeletingDoc(doc)}
                              className="h-6 w-6 opacity-0 transition-opacity group-hover:opacity-100 focus:opacity-100"
                            >
                              <Trash2 className="h-3 w-3 text-[var(--danger)]" />
                            </Button>
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>
              </div>

              {/* Document editor */}
              <div className="flex min-w-0 flex-1 flex-col p-5">
                {!selectedDoc ? (
                  <div className="flex flex-1 items-center justify-center text-xs text-[var(--text-muted)]">
                    选择左侧知识文档预览或编辑内容
                  </div>
                ) : (
                  <>
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex min-w-0 flex-1 items-center gap-2">
                        <Input
                          value={draftTitle}
                          onChange={(e) => {
                            setDraftTitle(e.target.value)
                            setSavedHint(false)
                          }}
                          placeholder="知识文档标题"
                          className="max-w-sm font-medium"
                        />
                        <Badge tone="neutral" className="shrink-0 whitespace-nowrap">
                          {SOURCE_TYPE_LABEL[selectedDoc.sourceType]}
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
                        <div className="inline-flex rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5">
                          <button
                            type="button"
                            onClick={() => setDocViewMode('preview')}
                            className={cn(
                              'inline-flex items-center gap-1 rounded px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer',
                              docViewMode === 'preview'
                                ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                            )}
                          >
                            <Eye className="h-3.5 w-3.5" />
                            <span>预览</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setDocViewMode('edit')}
                            className={cn(
                              'inline-flex items-center gap-1 rounded px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer',
                              docViewMode === 'edit'
                                ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                            )}
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                            <span>编辑</span>
                          </button>
                        </div>
                        <Button
                          variant="primary"
                          size="sm"
                          disabled={busy || !isDocDirty}
                          onClick={() => void handleSaveDoc()}
                        >
                          <Save className="h-3.5 w-3.5" />
                          <span>保存</span>
                        </Button>
                      </div>
                    </div>

                    {docViewMode === 'preview' ? (
                      <div className="mt-4 min-h-0 flex-1 overflow-y-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5">
                        {draftContent.trim() ? (
                          <MarkdownContent content={draftContent} fontSize={14} />
                        ) : (
                          <p className="text-xs text-[var(--text-muted)]">
                            暂无内容，切换至「编辑」补充文档。
                          </p>
                        )}
                      </div>
                    ) : (
                      <Textarea
                        value={draftContent}
                        onChange={(e) => {
                          setDraftContent(e.target.value)
                          setSavedHint(false)
                        }}
                        placeholder="编辑知识文档正文，支持 Markdown 格式…"
                        className="mt-4 min-h-0 flex-1 resize-none bg-[var(--bg-surface)] font-mono text-xs leading-relaxed"
                      />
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
                placeholder="简要说明该知识库包含的备考范围..."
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
                placeholder="输入 Markdown 或纯文本笔记..."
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
