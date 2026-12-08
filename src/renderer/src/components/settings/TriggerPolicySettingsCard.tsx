import * as React from 'react'
import { Plus, RotateCcw, X } from 'lucide-react'
import {
  DEFAULT_SILENCE_TIMEOUT_MS,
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
import { SettingsPageHeader } from './SettingsGroup'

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
    <section className={embedded ? 'border-t border-[var(--border-subtle)] pt-4' : 'space-y-5'}>
      {embedded ? (
        <>
          <h2 className="text-xs font-semibold text-[var(--text-primary)]">触发策略</h2>
          <p className="mt-1 text-xs text-[var(--text-secondary)]">
            手动快答始终可用，可按需开启触发词触发与停顿自动触发
          </p>
        </>
      ) : (
        <SettingsPageHeader
          title="触发策略"
          description="手动快答始终可用，可按需开启触发词触发与停顿自动触发"
        />
      )}

      <div className={embedded ? 'mt-5 divide-y divide-[var(--border-subtle)]' : 'divide-y divide-[var(--border-subtle)]'}>
        {/* Keyword Trigger */}
        <div className="space-y-3 py-3.5 first:pt-0">
          <div className="flex items-center justify-between gap-4">
            <div>
              <div className="text-[13px] font-medium text-[var(--text-primary)]">触发词触发</div>
              <div className="mt-0.5 text-xs text-[var(--text-secondary)]">
                命中自定义口语触发词时自动抓取紧邻其前的未答问题，双路模式下将同步开启麦克风转写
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

          <div className="space-y-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-[var(--text-secondary)]">
                触发词列表
              </span>
              <button
                type="button"
                onClick={handleResetPhrases}
                className="inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <RotateCcw className="h-3 w-3" />
                <span>恢复默认</span>
              </button>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {settings.triggerPhrases.length === 0 ? (
                <span className="text-xs text-[var(--text-muted)]">暂未添加触发词</span>
              ) : (
                settings.triggerPhrases.map((phrase) => (
                  <span
                    key={phrase}
                    className="inline-flex items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-0.5 text-xs text-[var(--text-primary)]"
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

            <div className="flex items-center gap-2 pt-0.5">
              <Input
                value={phraseInput}
                onChange={(e) => setPhraseInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    handleAddPhrase()
                  }
                }}
                placeholder="输入中英文触发词，例如：稍等一下 / Good point"
                className="h-8 min-w-0 flex-1 bg-[var(--bg-canvas)] text-xs"
              />
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={!phraseInput.trim()}
                onClick={handleAddPhrase}
                className="h-8 px-3"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>添加</span>
              </Button>
            </div>
          </div>
        </div>

        {/* Silence Auto Trigger */}
        <div className="space-y-3.5 py-3.5 last:pb-0">
          <div className="flex items-center justify-between gap-4">
            <div>
              <div className="text-[13px] font-medium text-[var(--text-primary)]">停顿自动触发</div>
              <div className="mt-0.5 text-xs text-[var(--text-secondary)]">
                双路模式下仅监听面试官停顿，单麦模式自动过滤非提问语句避免误覆盖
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

          <div className="grid grid-cols-1 gap-4 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3 sm:grid-cols-2">
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-[var(--text-secondary)]">静音停顿时长</span>
                <span className="font-mono font-medium tabular-nums text-[var(--text-primary)]">
                  {(settings.silenceTimeoutMs / 1000).toFixed(1)} 秒
                </span>
              </div>
              <Slider
                aria-label="静音停顿时长"
                min={MIN_SILENCE_TIMEOUT_MS}
                max={MAX_SILENCE_TIMEOUT_MS}
                step={100}
                value={[
                  Math.max(
                    MIN_SILENCE_TIMEOUT_MS,
                    Math.min(MAX_SILENCE_TIMEOUT_MS, settings.silenceTimeoutMs)
                  )
                ]}
                onValueChange={([val]) => {
                  if (typeof val === 'number') {
                    void onUpdateSettings({ silenceTimeoutMs: val })
                  }
                }}
              />
              <div className="flex justify-between text-[10px] tabular-nums text-[var(--text-muted)]">
                <span>{(MIN_SILENCE_TIMEOUT_MS / 1000).toFixed(1)} 秒</span>
                <span>默认 {(DEFAULT_SILENCE_TIMEOUT_MS / 1000).toFixed(1)} 秒</span>
                <span>{(MAX_SILENCE_TIMEOUT_MS / 1000).toFixed(1)} 秒</span>
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-[var(--text-secondary)]">最短有效字数</span>
                <span className="font-mono font-medium tabular-nums text-[var(--text-primary)]">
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
              <div className="flex justify-between text-[10px] tabular-nums text-[var(--text-muted)]">
                <span>{MIN_TRIGGER_CHAR_COUNT} 字</span>
                <span>过滤寒暄短语</span>
                <span>{MAX_TRIGGER_CHAR_COUNT} 字</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}
