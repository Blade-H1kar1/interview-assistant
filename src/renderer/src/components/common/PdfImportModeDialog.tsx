import * as React from 'react'
import { FileText, Loader2, Sparkles, Zap } from 'lucide-react'
import type { DocumentFileInspection, PdfParseMode } from '@shared/domain'
import { Badge } from '@renderer/components/ui/badge'
import { Button } from '@renderer/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle
} from '@renderer/components/ui/dialog'
import { cn } from '@renderer/lib/cn'

interface PdfImportModeDialogProps {
  open: boolean
  files: DocumentFileInspection[]
  busy: boolean
  onConfirm: (mode: PdfParseMode) => void
  onCancel: () => void
}

const MAX_VISIBLE_PDF_FILES = 4

const PDF_PARSE_MODE_OPTIONS: Array<{
  value: PdfParseMode
  label: string
  recommended?: boolean
  description: string
  icon: React.ComponentType<{ className?: string }>
}> = [
  {
    value: 'smart',
    label: '智能识别',
    recommended: true,
    description: '视觉模型优先还原排版与双栏结构，不支持视觉时自动降级为本地坐标重排 + 文本整理',
    icon: Sparkles
  },
  {
    value: 'local',
    label: '本地快速解析',
    description: '纯本地几何坐标重排，零费用、秒级完成，适合超长文档或离线环境',
    icon: Zap
  }
]

export function PdfImportModeDialog({
  open,
  files,
  busy,
  onConfirm,
  onCancel
}: PdfImportModeDialogProps): React.JSX.Element {
  const [mode, setMode] = React.useState<PdfParseMode>('smart')

  React.useEffect(() => {
    if (open) {
      setMode('smart')
    }
  }, [open])

  const pdfFiles = files.filter((file) => file.sourceType === 'pdf')
  const markdownCount = files.length - pdfFiles.length
  const totalPages = pdfFiles.reduce((sum, file) => sum + (file.pageCount ?? 0), 0)
  const hasKnownPages = pdfFiles.some((file) => typeof file.pageCount === 'number')
  const visiblePdfFiles = pdfFiles.slice(0, MAX_VISIBLE_PDF_FILES)
  const hiddenPdfCount = pdfFiles.length - visiblePdfFiles.length

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !busy) {
          onCancel()
        }
      }}
    >
      <DialogContent
        className="max-w-md"
        onEscapeKeyDown={(event) => {
          if (busy) event.preventDefault()
        }}
        onInteractOutside={(event) => {
          if (busy) event.preventDefault()
        }}
      >
        <DialogTitle>选择 PDF 解析方式</DialogTitle>
        <DialogDescription>根据文档排版复杂度与解析耗时偏好选择导入方式</DialogDescription>

        {pdfFiles.length > 0 && (
          <div className="mt-3.5 space-y-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-2">
            {visiblePdfFiles.map((file) => (
              <div
                key={file.filePath}
                className="flex items-center justify-between gap-2 text-xs text-[var(--text-primary)]"
              >
                <div className="flex min-w-0 items-center gap-1.5">
                  <FileText className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                  <span className="truncate font-medium">{file.fileName}</span>
                </div>
                {typeof file.pageCount === 'number' && (
                  <span className="shrink-0 tabular-nums text-[11px] text-[var(--text-muted)]">
                    {file.pageCount} 页
                  </span>
                )}
              </div>
            ))}

            {(hiddenPdfCount > 0 || pdfFiles.length > 1) && (
              <div className="flex items-center justify-between border-t border-[var(--border-subtle)] pt-1.5 text-[11px] tabular-nums text-[var(--text-muted)]">
                <span>
                  {hiddenPdfCount > 0
                    ? `其余 ${hiddenPdfCount} 个 PDF 文件`
                    : `共 ${pdfFiles.length} 个 PDF 文件`}
                </span>
                {hasKnownPages && <span>合计 {totalPages} 页</span>}
              </div>
            )}

            {markdownCount > 0 && (
              <p className="border-t border-[var(--border-subtle)] pt-1.5 text-[11px] text-[var(--text-muted)]">
                同时选中的 {markdownCount} 个 Markdown 文件将直接导入
              </p>
            )}
          </div>
        )}

        <div
          role="radiogroup"
          aria-label="PDF 解析方式"
          className="mt-4 space-y-2"
        >
          {PDF_PARSE_MODE_OPTIONS.map((option) => {
            const active = mode === option.value
            const Icon = option.icon
            return (
              <button
                key={option.value}
                type="button"
                role="radio"
                aria-checked={active}
                disabled={busy}
                onClick={() => setMode(option.value)}
                className={cn(
                  'flex w-full flex-col items-start rounded-lg border px-3.5 py-2.5 text-left transition-colors duration-[120ms] cursor-pointer disabled:cursor-not-allowed disabled:opacity-60',
                  active
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-subtle)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-surface-hover)]'
                )}
              >
                <div className="flex items-center gap-2">
                  <Icon
                    className={cn(
                      'h-3.5 w-3.5 shrink-0',
                      active ? 'text-[var(--accent)]' : 'text-[var(--text-muted)]'
                    )}
                  />
                  <span
                    className={cn(
                      'text-[13px] font-medium',
                      active ? 'text-[var(--accent)]' : 'text-[var(--text-primary)]'
                    )}
                  >
                    {option.label}
                  </span>
                  {option.recommended && (
                    <Badge tone="accent" className="px-1.5 py-0 text-[10px]">
                      推荐
                    </Badge>
                  )}
                </div>
                <span className="mt-1 pl-5.5 text-xs leading-relaxed text-[var(--text-secondary)]">
                  {option.description}
                </span>
              </button>
            )
          })}
        </div>

        <div className="mt-5 flex justify-end gap-2">
          <Button type="button" variant="ghost" disabled={busy} onClick={onCancel}>
            取消
          </Button>
          <Button type="button" variant="primary" disabled={busy} onClick={() => onConfirm(mode)}>
            {busy ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                <span>正在解析…</span>
              </>
            ) : (
              <span>开始导入</span>
            )}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
