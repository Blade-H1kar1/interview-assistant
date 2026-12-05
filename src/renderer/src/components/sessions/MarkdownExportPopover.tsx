import * as React from 'react'
import { Download, Loader2 } from 'lucide-react'
import type { ExportSessionMarkdownInput, ExportSessionMarkdownResult } from '@shared/domain'
import { Button } from '@renderer/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@renderer/components/ui/popover'
import { Switch } from '@renderer/components/ui/switch'

interface MarkdownExportPopoverProps {
  sessionId: string
  disabled?: boolean
  onExport: (input: ExportSessionMarkdownInput) => Promise<ExportSessionMarkdownResult | null>
}

export function MarkdownExportPopover({
  sessionId,
  disabled = false,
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
      <PopoverTrigger asChild>
        <Button variant="secondary" size="sm" disabled={disabled || exporting}>
          <Download className="h-3.5 w-3.5" />
          <span>导出 Markdown</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72 space-y-3 p-3.5">
        <div className="space-y-1">
          <div className="text-xs font-semibold text-[var(--text-primary)]">导出面试复盘笔记</div>
          <p className="text-[11px] leading-relaxed text-[var(--text-secondary)]">
            将岗位上下文、按题号整理的问答记录与参考来源导出为本地 Markdown 文件。
          </p>
        </div>

        <label className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2.5 py-2 text-xs text-[var(--text-primary)] cursor-pointer">
          <span>文末附带完整转写片段时间轴</span>
          <Switch
            aria-label="文末附带完整转写片段时间轴"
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
