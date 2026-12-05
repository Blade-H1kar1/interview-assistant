import * as React from 'react'
import { Layers, Zap } from 'lucide-react'
import type { AnswerMode, AppSettings } from '@shared/domain'
import { Button } from '@renderer/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle
} from '@renderer/components/ui/dialog'
import { Slider } from '@renderer/components/ui/slider'
import { Textarea } from '@renderer/components/ui/textarea'
import { cn } from '@renderer/lib/cn'

interface AnswerPreferencesDialogProps {
  open: boolean
  settings: AppSettings
  onOpenChange: (open: boolean) => void
  onUpdateSettings: (patch: Partial<AppSettings>) => Promise<void>
}

const ANSWER_MODES: Array<{
  id: AnswerMode
  title: string
  desc: string
  icon: React.ComponentType<{ className?: string }>
}> = [
  {
    id: 'fast',
    title: '极快极简',
    desc: '直奔核心结论与关键依据，无冗长铺垫，适合快节奏追问。',
    icon: Zap
  },
  {
    id: 'standard',
    title: '标准（核心 + 详解）',
    desc: '先出核心要点快速开口，再展开原理、权衡与项目细节。',
    icon: Layers
  }
]

export function AnswerPreferencesDialog({
  open,
  settings,
  onOpenChange,
  onUpdateSettings
}: AnswerPreferencesDialogProps): React.JSX.Element {
  const [stylePrompt, setStylePrompt] = React.useState(settings.customStylePrompt)

  React.useEffect(() => {
    if (open) {
      setStylePrompt(settings.customStylePrompt)
    }
  }, [open, settings.customStylePrompt])

  function handleSavePrompt(): void {
    if (stylePrompt !== settings.customStylePrompt) {
      void onUpdateSettings({ customStylePrompt: stylePrompt })
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogTitle>答题偏好</DialogTitle>
        <DialogDescription>
          调节当前面试的回答输出模式、阅读字号与回答风格，修改后自动保存并立即对下一次提问生效。
        </DialogDescription>

        <div className="mt-4 space-y-4">
          <div>
            <div className="mb-2 text-xs font-medium text-[var(--text-secondary)]">回答模式</div>
            <div className="grid grid-cols-2 gap-2.5">
              {ANSWER_MODES.map((mode) => {
                const Icon = mode.icon
                const selected = settings.answerMode === mode.id
                return (
                  <button
                    key={mode.id}
                    type="button"
                    onClick={() => void onUpdateSettings({ answerMode: mode.id })}
                    className={cn(
                      'flex flex-col rounded-lg border p-3 text-left transition-colors cursor-pointer',
                      selected
                        ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-subtle)]'
                    )}
                  >
                    <div className="flex items-center gap-1.5 text-sm font-semibold text-[var(--text-primary)]">
                      <Icon className="h-4 w-4 shrink-0 text-[var(--accent)]" />
                      <span>{mode.title}</span>
                    </div>
                    <div className="mt-1 text-xs leading-relaxed text-[var(--text-secondary)]">
                      {mode.desc}
                    </div>
                  </button>
                )
              })}
            </div>
          </div>

          <div>
            <div className="mb-2 flex items-center justify-between text-xs">
              <span className="font-medium text-[var(--text-secondary)]">答题区字号</span>
              <span className="text-[var(--text-primary)]">{settings.answerFontSize} px</span>
            </div>
            <Slider
              min={12}
              max={24}
              step={1}
              value={[settings.answerFontSize]}
              onValueChange={([value]) => void onUpdateSettings({ answerFontSize: value })}
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
              自定义回答风格提示词（可选）
            </label>
            <Textarea
              rows={3}
              value={stylePrompt}
              onChange={(e) => setStylePrompt(e.target.value)}
              onBlur={handleSavePrompt}
              placeholder="例如：优先用 STAR 法则组织项目经历，代码题先给复杂度分析再给核心实现。"
            />
          </div>

          <div className="flex justify-end pt-1">
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={() => {
                handleSavePrompt()
                onOpenChange(false)
              }}
            >
              完成
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
