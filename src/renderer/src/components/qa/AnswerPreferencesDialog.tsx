import * as React from 'react'
import { Layers, MessageCircle, Wand2, Zap } from 'lucide-react'
import type { AnswerMode, AnswerStyle, AppSettings } from '@shared/domain'
import { TriggerPolicySettingsCard } from '@renderer/components/settings/TriggerPolicySettingsCard'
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
    id: 'standard',
    title: '标准',
    desc: '先出核心要点，再展开细节',
    icon: Layers
  },
  {
    id: 'fast',
    title: '快速',
    desc: '直出要点，适合快节奏追问',
    icon: Zap
  }
]

const ANSWER_STYLES: Array<{
  id: AnswerStyle
  title: string
  desc: string
  icon: React.ComponentType<{ className?: string }>
}> = [
  {
    id: 'default',
    title: '默认（口语要点）',
    desc: '大白话口语与清晰要点融合，扫一眼就能直接开口',
    icon: MessageCircle
  },
  {
    id: 'custom',
    title: '自定义',
    desc: '使用下方自定义风格提示词控制输出口吻与结构',
    icon: Wand2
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
      <DialogContent className="flex max-h-[86vh] max-w-2xl flex-col overflow-hidden p-0">
        <div className="shrink-0 border-b border-[var(--border-subtle)] px-5 py-4">
          <DialogTitle>答题设置</DialogTitle>
          <DialogDescription>
            配置回答模式、风格、阅读字号与触发策略，修改后即时生效
          </DialogDescription>
        </div>

        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-4">
          {/* 1. Answer Mode */}
          <section>
            <div className="mb-2 text-xs font-semibold text-[var(--text-primary)]">回答模式</div>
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
          </section>

          {/* 2. Answer Style */}
          <section className="space-y-2.5">
            <div className="text-xs font-semibold text-[var(--text-primary)]">回答风格</div>
            <div className="grid grid-cols-2 gap-2.5">
              {ANSWER_STYLES.map((style) => {
                const Icon = style.icon
                const selected = settings.answerStyle === style.id
                return (
                  <button
                    key={style.id}
                    type="button"
                    onClick={() => void onUpdateSettings({ answerStyle: style.id })}
                    className={cn(
                      'flex flex-col rounded-lg border p-3 text-left transition-colors cursor-pointer',
                      selected
                        ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-subtle)]'
                    )}
                  >
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
                      <Icon className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
                      <span>{style.title}</span>
                    </div>
                    <div className="mt-1 text-[11px] leading-relaxed text-[var(--text-secondary)]">
                      {style.desc}
                    </div>
                  </button>
                )
              })}
            </div>

            {settings.answerStyle === 'custom' && (
              <div className="pt-1">
                <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                  自定义回答风格提示词
                </label>
                <Textarea
                  rows={3}
                  value={stylePrompt}
                  onChange={(e) => setStylePrompt(e.target.value)}
                  onBlur={handleSavePrompt}
                  placeholder="例如：优先用 STAR 法则组织项目经历，代码题先给复杂度分析再给核心实现"
                />
              </div>
            )}
          </section>

          {/* 3. Font Size */}
          <section>
            <div className="mb-2 flex items-center justify-between text-xs">
              <span className="font-semibold text-[var(--text-primary)]">答题区字号</span>
              <span className="font-mono tabular-nums text-[var(--text-primary)]">
                {settings.answerFontSize} px
              </span>
            </div>
            <Slider
              aria-label="答题区字号"
              min={12}
              max={24}
              step={1}
              value={[settings.answerFontSize]}
              onValueChange={([value]) => {
                if (typeof value === 'number') {
                  void onUpdateSettings({ answerFontSize: value })
                }
              }}
            />
          </section>

          {/* 5. Trigger Policy (reused TriggerPolicySettingsCard) */}
          <TriggerPolicySettingsCard
            embedded
            settings={settings}
            onUpdateSettings={onUpdateSettings}
          />
        </div>

        <div className="flex shrink-0 justify-end border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] px-5 py-3">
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
      </DialogContent>
    </Dialog>
  )
}
