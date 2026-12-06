import * as React from 'react'
import { Download, Loader2 } from 'lucide-react'
import type { ExportSessionMarkdownInput, ExportSessionMarkdownResult } from '@shared/domain'
import { Button } from '@renderer/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@renderer/components/ui/popover'
import { Switch } from '@renderer/components/ui/switch'
import { SimpleTooltip } from '@renderer/components/ui/tooltip'

interface MarkdownExportPopoverProps {
  sessionId: string
  disabled?: boolean
  iconOnly?: boolean
  onExport: (input: ExportSessionMarkdownInput) => Promise<ExportSessionMarkdownResult | null>
}

export function MarkdownExportPopover({
  sessionId,
  disabled = false,
  iconOnly = false,
  onExport
}: MarkdownExportPopoverProps): React.JSX.Element {
  const [open, setOpen] = React.useState(false)
  const [includeTranscripts, setIncludeTranscripts] = React.useState(false)
  const [exporting, setExporting] = React.useState(false)

  async function handleExport(): Promise<void> {
    setExporting(true)
    try {
      const result = await onExport({ sessionId, includeTranscripts })
      if (result && !result.canceled) {
        setOpen(false)
      }
    } finally {
      setExporting(false)
    }
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      {iconOnly ? (
        <SimpleTooltip label="导出复盘 Markdown" side="bottom">
          <PopoverTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              aria-label="导出复盘 Markdown"
              disabled={disabled || exporting}
            >
              {exporting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Download className="h-3.5 w-3.5" />
              )}
            </Button>
          </PopoverTrigger>
        </SimpleTooltip>
      ) : (
        <PopoverTrigger asChild>
          <Button variant="secondary" size="sm" disabled={disabled || exporting}>
            <Download className="h-3.5 w-3.5" />
            <span>导出 Markdown</span>
          </Button>
        </PopoverTrigger>
      )}
      <PopoverContent align="end" className="w-72 space-y-3 p-3.5">
        <div className="space-y-1">
          <div className="text-xs font-semibold text-[var(--text-primary)]">导出复盘记录</div>
          <p className="text-[11px] leading-relaxed text-[var(--text-secondary)]">
            将岗位上下文与问答记录导出为本地 Markdown 文件
          </p>
        </div>

        <label className="flex items-center justify-between gap-2 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2.5 py-2 text-xs text-[var(--text-primary)] cursor-pointer">
          <span>附带完整转写片段</span>
          <Switch
            aria-label="附带完整转写片段"
            checked={includeTranscripts}
            onCheckedChange={setIncludeTranscripts}
          />
        </label>

        <Button
          variant="primary"
          size="sm"
          className="w-full"
          disabled={exporting}
          onClick={() => void handleExport()}
        >
          {exporting ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Download className="h-3.5 w-3.5" />
          )}
          <span>{exporting ? '正在导出…' : '选择位置并导出'}</span>
        </Button>
      </PopoverContent>
    </Popover>
  )
}
