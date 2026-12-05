import * as React from 'react'
import { Info, Plus, RotateCcw, X } from 'lucide-react'
import {
  DEFAULT_TRIGGER_PHRASES,
  MAX_SILENCE_TIMEOUT_MS,
  MAX_TRIGGER_CHAR_COUNT,
  MIN_SILENCE_TIMEOUT_MS,
  MIN_TRIGGER_CHAR_COUNT,
  type AppSettings
} from '@shared/domain'
import { Button } from '@renderer/components/ui/button'
import { Input } from '@renderer/components/ui/input'
import { Slider } from '@renderer/components/ui/slider'
import { Switch } from '@renderer/components/ui/switch'

interface TriggerPolicySettingsCardProps {
  settings: AppSettings
  onUpdateSettings: (patch: Partial<AppSettings>) => Promise<void>
  embedded?: boolean
}

export function TriggerPolicySettingsCard({
  settings,
  onUpdateSettings,
  embedded = false
}: TriggerPolicySettingsCardProps): React.JSX.Element {
  const [phraseInput, setPhraseInput] = React.useState('')

  function handleAddPhrase(): void {
    const trimmed = phraseInput.trim()
    if (!trimmed) return
    const exists = settings.triggerPhrases.some(
      (item) => item.toLowerCase() === trimmed.toLowerCase()
    )
    if (exists) {
      setPhraseInput('')
      return
    }
    void onUpdateSettings({ triggerPhrases: [...settings.triggerPhrases, trimmed] })
    setPhraseInput('')
  }

  function handleRemovePhrase(target: string): void {
    void onUpdateSettings({
      triggerPhrases: settings.triggerPhrases.filter((item) => item !== target)
    })
  }

  function handleResetPhrases(): void {
    void onUpdateSettings({ triggerPhrases: [...DEFAULT_TRIGGER_PHRASES] })
  }

  return (
    <section
      className={
        embedded
          ? 'border-t border-[var(--border-subtle)] pt-4'
          : 'rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5'
      }
    >
      <h2 className={embedded ? 'text-xs font-semibold text-[var(--text-primary)]' : 'text-sm font-semibold text-[var(--text-primary)]'}>
        触发策略
      </h2>
      <p className="mt-1 text-xs text-[var(--text-secondary)]">
        手动快答与单条转写片段「快答」始终可用；可按需独立开关或组合「触发词触发」与「停顿自动触发」。
      </p>

      <div className="mt-4 divide-y divide-[var(--border-subtle)]">
        {/* Keyword Trigger */}
        <div className="space-y-3 py-3 first:pt-0">
          <div className="flex items-center justify-between gap-4">
            <div>
              <div className="text-sm font-medium text-[var(--text-primary)]">触发词触发</div>
              <div className="mt-0.5 text-xs text-[var(--text-secondary)]">
                识别到自定义口语触发词时自动剥离该词并抓取紧邻其前的未答问题。双路模式下开启将自动启用麦克风转写通道。
              </div>
            </div>
            <Switch
              aria-label="触发词触发"
              checked={settings.keywordTriggerEnabled}
              onCheckedChange={(checked) =>
                void onUpdateSettings({ keywordTriggerEnabled: checked })
              }
            />
          </div>

          <div className="space-y-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-[var(--text-secondary)]">
                自定义触发词（支持中英文，不区分大小写）
              </span>
              <button
                type="button"
                onClick={handleResetPhrases}
                className="inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)] hover:text-[var(--accent)] cursor-pointer"
              >
                <RotateCcw className="h-3 w-3" />
                <span>恢复默认</span>
              </button>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {settings.triggerPhrases.length === 0 ? (
                <span className="text-xs text-[var(--text-muted)]">
                  暂未添加触发词，请在下方输入并添加。
                </span>
              ) : (
                settings.triggerPhrases.map((phrase) => (
                  <span
                    key={phrase}
                    className="inline-flex items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-0.5 text-xs text-[var(--text-primary)]"
                  >
                    <span>{phrase}</span>
                    <button
                      type="button"
                      aria-label={`删除触发词 ${phrase}`}
                      onClick={() => handleRemovePhrase(phrase)}
                      className="text-[var(--text-muted)] hover:text-[var(--danger)] cursor-pointer"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                ))
              )}
            </div>

            <div className="flex items-center gap-2 pt-1">
              <Input
                value={phraseInput}
                onChange={(e) => setPhraseInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    handleAddPhrase()
                  }
                }}
                placeholder="输入新的中英文触发词，例如：稍等一下 / Good point"
                className="h-8 text-xs"
              />
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={!phraseInput.trim()}
                onClick={handleAddPhrase}
              >
                <Plus className="h-3.5 w-3.5" />
                <span>添加</span>
              </Button>
            </div>
          </div>
        </div>

        {/* Silence Auto Trigger */}
        <div className="space-y-4 py-3 last:pb-0">
          <div className="flex items-center justify-between gap-4">
            <div>
              <div className="text-sm font-medium text-[var(--text-primary)]">停顿自动触发</div>
              <div className="mt-0.5 text-xs text-[var(--text-secondary)]">
                双路模式下仅监听面试官通道停顿，候选人作答停顿绝不误触发；单麦模式下结合本地提问过滤与大模型
                [SKIP] 静默门控防止误覆盖。
              </div>
            </div>
            <Switch
              aria-label="停顿自动触发"
              checked={settings.silenceTriggerEnabled}
              onCheckedChange={(checked) =>
                void onUpdateSettings({ silenceTriggerEnabled: checked })
              }
            />
          </div>

          <div className="grid grid-cols-1 gap-4 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3 sm:grid-cols-2">
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-[var(--text-secondary)]">静音停顿时长</span>
                <span className="font-semibold text-[var(--text-primary)]">
                  {(settings.silenceTimeoutMs / 1000).toFixed(1)} 秒
                </span>
              </div>
              <Slider
                aria-label="静音停顿时长"
                min={MIN_SILENCE_TIMEOUT_MS}
                max={MAX_SILENCE_TIMEOUT_MS}
                step={100}
                value={[settings.silenceTimeoutMs]}
                onValueChange={([val]) => {
                  if (typeof val === 'number') {
                    void onUpdateSettings({ silenceTimeoutMs: val })
                  }
                }}
              />
              <div className="flex justify-between text-[10px] text-[var(--text-muted)]">
                <span>1.2 秒</span>
                <span>默认 1.5 秒</span>
                <span>3.0 秒</span>
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-[var(--text-secondary)]">最短有效字数</span>
                <span className="font-semibold text-[var(--text-primary)]">
                  ≥ {settings.minTriggerCharCount} 字
                </span>
              </div>
              <Slider
                aria-label="最短有效字数"
                min={MIN_TRIGGER_CHAR_COUNT}
                max={MAX_TRIGGER_CHAR_COUNT}
                step={1}
                value={[settings.minTriggerCharCount]}
                onValueChange={([val]) => {
                  if (typeof val === 'number') {
                    void onUpdateSettings({ minTriggerCharCount: val })
                  }
                }}
              />
              <div className="flex justify-between text-[10px] text-[var(--text-muted)]">
                <span>{MIN_TRIGGER_CHAR_COUNT} 字</span>
                <span>自动过滤寒暄短语</span>
                <span>{MAX_TRIGGER_CHAR_COUNT} 字</span>
              </div>
            </div>
          </div>

          <div className="flex items-start gap-2 rounded-md bg-[var(--accent-soft)]/50 px-2.5 py-2 text-[11px] leading-relaxed text-[var(--text-secondary)]">
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
            <span>
              单麦混音模式开启停顿自动触发时，系统会自动启用本地提问特征过滤与大模型 [SKIP]
              静默门控：判定无新提问时静默跳过，不会覆盖当前答案。
            </span>
          </div>
        </div>
      </div>
    </section>
  )
}
