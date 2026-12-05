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
      <header className="flex items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-7 py-5">
        <div>
          <h1 className="text-lg font-semibold text-[var(--text-primary)]">知识库</h1>
          <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
            按主题分组管理个人备考与项目知识文档；总字数 ≤ 4000 字直注，超过 4000 字自动启用本地 SQLite FTS5/BM25 毫秒级检索。
          </p>
        </div>

        <Button variant="primary" disabled={busy} onClick={openCreateKbModal}>
          <FolderPlus className="h-4 w-4" />
          <span>新建知识库</span>
        </Button>
      </header>

      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Column 1: Knowledge Base Groups */}
        <aside className="flex w-64 shrink-0 flex-col border-r border-[var(--border-subtle)] bg-[var(--bg-surface)]">
          <div className="border-b border-[var(--border-subtle)] px-4 py-2.5 text-xs font-semibold text-[var(--text-secondary)]">
            知识库分组（{knowledgeBases.length}）
          </div>

          <div className="flex-1 overflow-y-auto p-2.5">
            {knowledgeBases.length === 0 ? (
              <div className="rounded-lg border border-dashed border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-4 text-xs leading-relaxed text-[var(--text-muted)]">
                暂无知识库。可按技术栈或项目主题创建多个知识库分组。
              </div>
            ) : (
              <div className="space-y-1.5">
                {knowledgeBases.map((kb) => {
                  const active = selectedKb?.id === kb.id
                  return (
                    <div
                      key={kb.id}
                      className={cn(
                        'group rounded-lg border px-3 py-2.5 transition-colors',
                        active
                          ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                          : 'border-transparent hover:border-[var(--border-subtle)] hover:bg-[var(--bg-subtle)]'
                      )}
                    >
                      <div className="flex items-start justify-between gap-1.5">
                        <button
                          type="button"
                          onClick={() => setSelectedKbId(kb.id)}
                          className="min-w-0 flex-1 text-left cursor-pointer"
                        >
                          <div className="flex items-center gap-1.5">
                            <BookOpen className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
                            <span className="truncate text-xs font-semibold text-[var(--text-primary)]">
                              {kb.name}
                            </span>
                          </div>
                          {kb.description && (
                            <p className="mt-1 line-clamp-1 text-[11px] text-[var(--text-secondary)]">
                              {kb.description}
                            </p>
                          )}
                          <div className="mt-1.5 flex items-center gap-2 text-[11px] text-[var(--text-muted)]">
                            <span>{kb.documentCount} 篇文档</span>
                            <span>·</span>
                            <span>{kb.totalCharCount} 字</span>
                          </div>
                        </button>

                        <div className="flex shrink-0 items-center gap-0.5">
                          <Button
                            variant="ghost"
                            size="icon"
                            title="重命名知识库"
                            aria-label="重命名知识库"
                            onClick={() => openEditKbModal(kb)}
                            className="h-6 w-6 opacity-70 hover:opacity-100"
                          >
                            <Edit3 className="h-3 w-3" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            title="删除知识库"
                            aria-label="删除知识库"
                            onClick={() => setDeletingKb(kb)}
                            className="h-6 w-6 opacity-70 hover:opacity-100"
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
            <div className="max-w-md rounded-xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-surface)] p-8 text-center">
              <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                创建你的第一个知识库
              </h2>
              <p className="mt-2 text-xs leading-relaxed text-[var(--text-secondary)]">
                将八股文笔记、项目架构复盘、高频题解导入不同主题知识库；在面试会话中可按需挂载 0 至多个知识库。
              </p>
              <Button variant="primary" className="mt-4" onClick={openCreateKbModal}>
                <FolderPlus className="h-4 w-4" />
                <span>新建知识库</span>
              </Button>
            </div>
          </main>
        ) : (
          <div className="flex min-w-0 flex-1 flex-col overflow-hidden bg-[var(--bg-canvas)]">
            <div className="flex items-center justify-between gap-3 border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-5 py-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h2 className="truncate text-sm font-semibold text-[var(--text-primary)]">
                    {selectedKb.name}
                  </h2>
                  <Badge tone="neutral">
                    {selectedKb.totalCharCount <= KNOWLEDGE_DIRECT_INJECTION_CHAR_LIMIT
                      ? `单库 ≤ ${KNOWLEDGE_DIRECT_INJECTION_CHAR_LIMIT} 字（按会话挂载总字数判定直注/BM25）`
                      : `超过 ${KNOWLEDGE_DIRECT_INJECTION_CHAR_LIMIT} 字（自动启用 BM25 检索）`}
                  </Badge>
                </div>
                {selectedKb.description && (
                  <p className="mt-0.5 truncate text-xs text-[var(--text-secondary)]">
                    {selectedKb.description}
                  </p>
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
                  <span>手动新建文档</span>
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  disabled={busy}
                  onClick={() => void handleImportDocs()}
                >
                  <FileUp className="h-3.5 w-3.5" />
                  <span>导入 PDF / Markdown</span>
                </Button>
              </div>
            </div>

            <div className="flex min-h-0 flex-1 overflow-hidden">
              {/* Document list */}
              <div className="flex w-64 shrink-0 flex-col border-r border-[var(--border-subtle)] bg-[var(--bg-surface)]">
                <div className="border-b border-[var(--border-subtle)] px-4 py-2 text-[11px] font-semibold text-[var(--text-muted)]">
                  知识文档（{docs.length}）
                </div>
                <div className="flex-1 overflow-y-auto p-2">
                  {docs.length === 0 ? (
                    <div className="rounded-lg border border-dashed border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3.5 text-xs leading-relaxed text-[var(--text-muted)]">
                      该知识库尚无知识文档，点击上方按钮导入 PDF / Markdown 或手动编写条目。
                    </div>
                  ) : (
                    <div className="space-y-1">
                      {docs.map((doc) => {
                        const active = selectedDoc?.id === doc.id
                        return (
                          <div
                            key={doc.id}
                            className={cn(
                              'flex items-start justify-between gap-1.5 rounded-lg border px-2.5 py-2 transition-colors',
                              active
                                ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                                : 'border-transparent hover:border-[var(--border-subtle)] hover:bg-[var(--bg-subtle)]'
                            )}
                          >
                            <button
                              type="button"
                              onClick={() => setSelectedDocId(doc.id)}
                              className="min-w-0 flex-1 text-left cursor-pointer"
                            >
                              <div className="flex items-center gap-1.5">
                                <FileText className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
                                <span className="truncate text-xs font-medium text-[var(--text-primary)]">
                                  {doc.title}
                                </span>
                              </div>
                              <div className="mt-1 flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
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
                              className="h-6 w-6 opacity-70 hover:opacity-100"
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
                    选择左侧知识文档以预览或编辑内容（保存后自动重建本地 FTS5 全文索引）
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
                        <span className="shrink-0 whitespace-nowrap text-xs text-[var(--text-muted)]">
                          {draftContent.trim().length} 字
                        </span>
                      </div>

                      <div className="flex shrink-0 items-center gap-2">
                        {savedHint && (
                          <span className="whitespace-nowrap text-xs text-[var(--success)]">
                            已保存并重建索引
                          </span>
                        )}
                        <div className="inline-flex rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5">
                          <button
                            type="button"
                            onClick={() => setDocViewMode('preview')}
                            className={cn(
                              'inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer',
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
                              'inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer',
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
                          <span>保存文档</span>
                        </Button>
                      </div>
                    </div>

                    {docViewMode === 'preview' ? (
                      <div className="mt-4 min-h-0 flex-1 overflow-y-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5">
                        {draftContent.trim() ? (
                          <MarkdownContent content={draftContent} fontSize={14} />
                        ) : (
                          <p className="text-xs text-[var(--text-muted)]">
                            暂无内容，点击右上角「编辑」补充文档。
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
                        placeholder="编辑知识文档正文，支持按 Markdown 标题与自然段自动切块索引..."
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
            按技术方向或项目主题分组组织知识文档，便于在不同面试会话中按需挂载。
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
          <DialogTitle>手动新建知识文档</DialogTitle>
          <DialogDescription>
            保存至「{selectedKb?.name}」，入库时自动按标题与自然段切块并写入本地 FTS5 索引。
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
            确定要删除知识库「{deletingKb?.name}」及其全部知识文档吗？历史面试会话中已保存的问答记录与来源徽章不会受到影响。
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
            确定要删除知识文档「{deletingDoc?.title}」吗？历史面试会话中已保存的问答记录不受影响。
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
