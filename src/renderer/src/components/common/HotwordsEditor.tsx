import * as React from 'react'
import { Loader2, Plus, Search, SlidersHorizontal, Sparkles, Trash2, X } from 'lucide-react'
import { Badge } from '@renderer/components/ui/badge'
import { Button } from '@renderer/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle
} from '@renderer/components/ui/dialog'
import { Input } from '@renderer/components/ui/input'
import { cn } from '@renderer/lib/cn'

export interface HotwordsEditorProps {
  hotwords: string[]
  onChange: (next: string[]) => Promise<void> | void
  onExtract?: () => Promise<void>
  extracting?: boolean
  disabled?: boolean
  label?: string
  helperText?: string
  variant?: 'summary-dialog' | 'inline'
  className?: string
}

const PREVIEW_TERM_LIMIT = 6

function normalizeTerms(raw: string): string[] {
  return raw
    .split(/[\n,，、;；]+/)
    .map((item) => item.trim())
    .filter(Boolean)
}

export function HotwordsEditor({
  hotwords,
  onChange,
  onExtract,
  extracting = false,
  disabled = false,
  label = '热词表',
  helperText,
  variant = 'summary-dialog',
  className
}: HotwordsEditorProps): React.JSX.Element {
  const [draft, setDraft] = React.useState('')
  const [dialogOpen, setDialogOpen] = React.useState(false)
  const [searchQuery, setSearchQuery] = React.useState('')
  const [confirmClear, setConfirmClear] = React.useState(false)

  React.useEffect(() => {
    if (!dialogOpen) {
      setSearchQuery('')
      setConfirmClear(false)
    }
  }, [dialogOpen])

  React.useEffect(() => {
    if (hotwords.length === 0) {
      setConfirmClear(false)
    }
  }, [hotwords.length])

  function handleAdd(): void {
    const incoming = normalizeTerms(draft)
    if (incoming.length === 0) return
    const existing = new Set(hotwords)
    const next = [...hotwords]
    for (const term of incoming) {
      if (!existing.has(term)) {
        existing.add(term)
        next.push(term)
      }
    }
    setDraft('')
    if (next.length !== hotwords.length) {
      void onChange(next)
    }
  }

  function handleRemove(term: string): void {
    void onChange(hotwords.filter((item) => item !== term))
  }

  function handleClearAll(): void {
    if (!confirmClear) {
      setConfirmClear(true)
      return
    }
    setConfirmClear(false)
    setSearchQuery('')
    void onChange([])
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLInputElement>): void {
    if (event.key === 'Enter') {
      event.preventDefault()
      handleAdd()
    }
  }

  const controlsDisabled = disabled || extracting
  const normalizedQuery = searchQuery.trim().toLowerCase()
  const filteredHotwords = normalizedQuery
    ? hotwords.filter((term) => term.toLowerCase().includes(normalizedQuery))
    : hotwords

  if (variant === 'inline') {
    return (
      <div className={cn('space-y-2', className)}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <span className="text-xs font-medium text-[var(--text-secondary)]">{label}</span>
            <span className="font-mono text-[11px] tabular-nums text-[var(--text-muted)]">
              {hotwords.length}
            </span>
          </div>

          {onExtract && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={controlsDisabled}
              onClick={() => void onExtract()}
              className="h-6 px-2 text-[11px]"
            >
              {extracting ? (
                <Loader2 className="h-3 w-3 animate-spin text-[var(--accent)]" />
              ) : (
                <Sparkles className="h-3 w-3 text-[var(--accent)]" />
              )}
              <span>{extracting ? '提取中…' : '一键提取热词'}</span>
            </Button>
          )}
        </div>

        {hotwords.length > 0 && (
          <div className="max-h-[112px] overflow-y-auto rounded-md border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-2">
            <div className="flex flex-wrap gap-1">
              {hotwords.map((term) => (
                <span
                  key={term}
                  className="group inline-flex items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[11px] text-[var(--text-primary)]"
                >
                  <span>{term}</span>
                  <button
                    type="button"
                    disabled={controlsDisabled}
                    aria-label={`移除热词 ${term}`}
                    onClick={() => handleRemove(term)}
                    className="inline-flex h-3.5 w-3.5 items-center justify-center rounded text-[var(--text-muted)] opacity-45 transition-opacity hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] group-hover:opacity-100 disabled:opacity-30 cursor-pointer"
                  >
                    <X className="h-2.5 w-2.5" />
                  </button>
                </span>
              ))}
            </div>
          </div>
        )}

        <div className="flex items-center gap-1.5">
          <Input
            value={draft}
            disabled={controlsDisabled}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="输入专业术语后回车，支持逗号分隔…"
            className="h-7 flex-1 text-xs"
          />
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={controlsDisabled || !draft.trim()}
            onClick={handleAdd}
            className="h-7 px-2.5 text-xs"
          >
            <Plus className="h-3 w-3" />
            <span>添加</span>
          </Button>
        </div>

        {helperText && <p className="text-[11px] text-[var(--text-muted)]">{helperText}</p>}
      </div>
    )
  }

  const previewTerms = hotwords.slice(0, PREVIEW_TERM_LIMIT)
  const previewText =
    previewTerms.length > 0
      ? `${previewTerms.join(' · ')}${hotwords.length > PREVIEW_TERM_LIMIT ? ' …' : ''}`
      : '暂未配置热词，可一键提取或手动管理'

  return (
    <>
      <div className={cn('flex h-7 items-center justify-between gap-3', className)}>
        <button
          type="button"
          onClick={() => setDialogOpen(true)}
          className="flex min-w-0 flex-1 items-center gap-2 rounded-md py-0.5 text-left transition-colors duration-[120ms] hover:text-[var(--text-primary)] cursor-pointer"
        >
          <span className="shrink-0 text-xs font-medium text-[var(--text-secondary)]">{label}</span>
          <Badge tone={hotwords.length > 0 ? 'accent' : 'neutral'} className="shrink-0 tabular-nums">
            {hotwords.length}
          </Badge>
          <span className="min-w-0 truncate text-xs text-[var(--text-muted)]">{previewText}</span>
        </button>

        <div className="flex shrink-0 items-center gap-1">
          {onExtract && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={controlsDisabled}
              onClick={() => void onExtract()}
              className="h-6 px-2 text-[11px]"
            >
              {extracting ? (
                <Loader2 className="h-3 w-3 animate-spin text-[var(--accent)]" />
              ) : (
                <Sparkles className="h-3 w-3 text-[var(--accent)]" />
              )}
              <span>{extracting ? '提取中…' : '一键提取热词'}</span>
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={disabled}
            onClick={() => setDialogOpen(true)}
            className="h-6 px-2 text-[11px]"
          >
            <SlidersHorizontal className="h-3 w-3" />
            <span>管理</span>
          </Button>
        </div>
      </div>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-w-xl">
          <div className="flex items-start justify-between gap-3 pr-6">
            <div>
              <DialogTitle className="flex items-center gap-2">
                <span>{label}</span>
                <Badge tone={hotwords.length > 0 ? 'accent' : 'neutral'} className="tabular-nums">
                  {hotwords.length}
                </Badge>
              </DialogTitle>
              <DialogDescription>
                {helperText ?? '监听时自动同步至语音识别与问答术语纠偏，支持搜索筛选与批量增删。'}
              </DialogDescription>
            </div>
          </div>

          <div className="mt-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="relative min-w-[180px] flex-1">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
                <Input
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  disabled={hotwords.length === 0}
                  placeholder="搜索已有热词…"
                  className="h-7 pl-8 text-xs"
                />
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                {onExtract && (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={controlsDisabled}
                    onClick={() => void onExtract()}
                    className="h-7 px-2.5 text-xs"
                  >
                    {extracting ? (
                      <Loader2 className="h-3 w-3 animate-spin text-[var(--accent)]" />
                    ) : (
                      <Sparkles className="h-3 w-3 text-[var(--accent)]" />
                    )}
                    <span>{extracting ? '提取中…' : '一键提取热词'}</span>
                  </Button>
                )}

                {hotwords.length > 0 && (
                  <Button
                    type="button"
                    variant={confirmClear ? 'danger' : 'ghost'}
                    size="sm"
                    disabled={controlsDisabled}
                    onClick={handleClearAll}
                    onBlur={() => setConfirmClear(false)}
                    className="h-7 px-2 text-xs"
                  >
                    <Trash2 className="h-3 w-3" />
                    <span>{confirmClear ? '确认清空' : '清空'}</span>
                  </Button>
                )}
              </div>
            </div>

            <div className="max-h-[260px] min-h-[112px] overflow-y-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3">
              {hotwords.length === 0 ? (
                <div className="flex h-[86px] flex-col items-center justify-center gap-1 text-center text-xs text-[var(--text-muted)]">
                  <span>暂无热词</span>
                  <span>点击「一键提取热词」或在下方手动输入添加</span>
                </div>
              ) : filteredHotwords.length === 0 ? (
                <div className="flex h-[86px] items-center justify-center text-xs text-[var(--text-muted)]">
                  没有匹配「{searchQuery.trim()}」的热词
                </div>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {filteredHotwords.map((term) => (
                    <span
                      key={term}
                      className="group inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-xs text-[var(--text-primary)] transition-colors duration-[120ms] hover:border-[var(--border-strong)]"
                    >
                      <span>{term}</span>
                      <button
                        type="button"
                        disabled={controlsDisabled}
                        aria-label={`移除热词 ${term}`}
                        onClick={() => handleRemove(term)}
                        className="inline-flex h-3.5 w-3.5 items-center justify-center rounded text-[var(--text-muted)] opacity-35 transition-opacity hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] group-hover:opacity-100 focus-visible:opacity-100 disabled:opacity-20 cursor-pointer"
                      >
                        <X className="h-2.5 w-2.5" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>

            <div className="flex items-center gap-1.5">
              <Input
                value={draft}
                disabled={controlsDisabled}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder="输入专业术语后回车，支持逗号或换行分隔批量添加…"
                className="h-8 flex-1 text-xs"
              />
              <Button
                type="button"
                variant="primary"
                size="sm"
                disabled={controlsDisabled || !draft.trim()}
                onClick={handleAdd}
                className="h-8 px-3 text-xs"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>添加</span>
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}
