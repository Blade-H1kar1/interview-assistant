import * as React from 'react'
import { Briefcase, Layers, MessageCircle, Wand2, Zap } from 'lucide-react'
import {
  MAX_FAST_ANSWER_CHARS,
  MAX_STANDARD_ANSWER_CHARS,
  MIN_FAST_ANSWER_CHARS,
  MIN_STANDARD_ANSWER_CHARS,
  isLlmConfigReady,
  isOfficialOpenAiBaseUrl,
  type LlmConfigSummary,
  type AnswerMode,
  type AnswerStyle,
  type AppSettings,
  type ReasoningEffort
} from '@shared/domain'
import { TriggerPolicySettingsCard } from '@renderer/components/settings/TriggerPolicySettingsCard'
import { Button } from '@renderer/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle
} from '@renderer/components/ui/dialog'
import { Slider } from '@renderer/components/ui/slider'
import { Switch } from '@renderer/components/ui/switch'
import { Textarea } from '@renderer/components/ui/textarea'
import { cn } from '@renderer/lib/cn'

interface AnswerPreferencesDialogProps {
  llmConfig: LlmConfigSummary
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
    title: '实战要点',
    desc: '抓手 + 加粗分点 + 项目高亮',
    icon: Layers
  },
  {
    id: 'fast',
    title: '极速提词',
    desc: '精炼弹药词，最快扫读响应',
    icon: Zap
  }
]

const REASONING_EFFORT_OPTIONS: Array<{ id: ReasoningEffort; label: string }> = [
  { id: 'none', label: '关闭' },
  { id: 'low', label: '轻思考' },
  { id: 'high', label: '深思考' }
]

const REASONING_EFFORT_LABEL: Record<ReasoningEffort, string> = {
  none: '关闭',
  low: '轻思考',
  high: '深思考'
}

const ANSWER_STYLES: Array<{
  id: AnswerStyle
  title: string
  desc: string
  icon: React.ComponentType<{ className?: string }>
}> = [
  {
    id: 'default',
    title: '口语实战',
    desc: '自然大白话与要点融合，扫一眼就能开口',
    icon: MessageCircle
  },
  {
    id: 'formal',
    title: '严肃专业',
    desc: '术语精准克制、强调权衡，适合正式面与架构面',
    icon: Briefcase
  },
  {
    id: 'custom',
    title: '自定义',
    desc: '使用下方自定义提示词控制口吻与结构',
    icon: Wand2
  }
]

export function AnswerPreferencesDialog({
  llmConfig,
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

  const isFastMode = settings.answerMode === 'fast'
  const activeModeMeta = ANSWER_MODES.find((mode) => mode.id === settings.answerMode) ?? ANSWER_MODES[0]
  const activeModeConfig = isFastMode
    ? {
        maxChars: settings.fastAnswerMaxChars,
        minChars: MIN_FAST_ANSWER_CHARS,
        maxLimit: MAX_FAST_ANSWER_CHARS,
        reasoningEffort: settings.fastReasoningEffort,
        updateMaxChars: (value: number) => onUpdateSettings({ fastAnswerMaxChars: value }),
        updateReasoningEffort: (value: ReasoningEffort) =>
          onUpdateSettings({ fastReasoningEffort: value })
      }
    : {
        maxChars: settings.standardAnswerMaxChars,
        minChars: MIN_STANDARD_ANSWER_CHARS,
        maxLimit: MAX_STANDARD_ANSWER_CHARS,
        reasoningEffort: settings.standardReasoningEffort,
        updateMaxChars: (value: number) => onUpdateSettings({ standardAnswerMaxChars: value }),
        updateReasoningEffort: (value: ReasoningEffort) =>
          onUpdateSettings({ standardReasoningEffort: value })
      }

  const modeSummary: Record<AnswerMode, string> = {
    standard: `约 ${settings.standardAnswerMaxChars} 字 · ${REASONING_EFFORT_LABEL[settings.standardReasoningEffort]}`,
    fast: `约 ${settings.fastAnswerMaxChars} 字 · ${REASONING_EFFORT_LABEL[settings.fastReasoningEffort]}`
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
          <section className="space-y-2.5">
            <div className="text-xs font-semibold text-[var(--text-primary)]">回答模式</div>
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
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 text-sm font-semibold text-[var(--text-primary)]">
                        <Icon className="h-4 w-4 shrink-0 text-[var(--accent)]" />
                        <span>{mode.title}</span>
                      </div>
                      <span
                        className={cn(
                          'shrink-0 text-[11px] tabular-nums',
                          selected ? 'text-[var(--accent)]' : 'text-[var(--text-muted)]'
                        )}
                      >
                        {modeSummary[mode.id]}
                      </span>
                    </div>
                    <div className="mt-1 text-xs leading-relaxed text-[var(--text-secondary)]">
                      {mode.desc}
                    </div>
                  </button>
                )
              })}
            </div>

            <div className="grid grid-cols-2 gap-5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3.5 py-3">
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-[var(--text-secondary)]">
                    {activeModeMeta.title}目标字数
                  </span>
                  <span className="font-medium tabular-nums text-[var(--text-primary)]">
                    约 {activeModeConfig.maxChars} 字
                  </span>
                </div>
                <div className="flex h-7 items-center">
                  <Slider
                    aria-label={`${activeModeMeta.title}目标字数`}
                    min={activeModeConfig.minChars}
                    max={activeModeConfig.maxLimit}
                    step={10}
                    value={[activeModeConfig.maxChars]}
                    onValueChange={([value]) => {
                      if (typeof value === 'number') {
                        void activeModeConfig.updateMaxChars(value)
                      }
                    }}
                  />
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-[var(--text-secondary)]">思考等级</span>
                  <span className="text-[11px] text-[var(--text-muted)]">独立保存</span>
                </div>
                <div
                  role="radiogroup"
                  aria-label={`${activeModeMeta.title}思考等级`}
                  className="grid h-7 grid-cols-3 gap-0.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-0.5"
                >
                  {REASONING_EFFORT_OPTIONS.map((option) => {
                    const active = activeModeConfig.reasoningEffort === option.id
                    return (
                      <button
                        key={option.id}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        onClick={() => void activeModeConfig.updateReasoningEffort(option.id)}
                        className={cn(
                          'flex h-full items-center justify-center rounded px-2 text-[11px] font-medium transition-colors cursor-pointer',
                          active
                            ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                            : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                        )}
                      >
                        {option.label}
                      </button>
                    )
                  })}
                </div>
              </div>
            </div>
            {isLlmConfigReady(llmConfig) && isOfficialOpenAiBaseUrl(llmConfig.baseUrl) && (
              <div className="flex items-center justify-between gap-4 rounded-lg border border-[var(--border-subtle)] px-3.5 py-3">
                <div>
                  <div className="text-[13px] font-medium text-[var(--text-primary)]">OpenAI Fast Mode</div>
                  <p id="fast-tier-hint" className="mt-0.5 text-xs leading-relaxed text-[var(--text-secondary)]">
                    为文字和语音问答请求加速，可能增加 API 费用。与回答模式独立，关闭时沿用项目默认档位。
                  </p>
                </div>
                <Switch
                  aria-label="OpenAI Fast Mode"
                  aria-describedby="fast-tier-hint"
                  checked={settings.openAiFastMode}
                  onCheckedChange={(openAiFastMode) => void onUpdateSettings({ openAiFastMode })}
                />
              </div>
            )}
          </section>

          {/* 2. Answer Style */}
          <section className="space-y-2.5">
            <div className="text-xs font-semibold text-[var(--text-primary)]">回答风格</div>
            <div className="grid grid-cols-3 gap-2.5">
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
