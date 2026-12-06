import * as React from 'react'
import { CheckCircle2, KeyRound, Loader2, Moon, Plug, Sun, XCircle } from 'lucide-react'
import {
  MAX_FLOATING_OPACITY,
  MIN_FLOATING_OPACITY,
  type AppSettings,
  type AsrConfigSummary,
  type AsrConnectionTestResult,
  type DesktopWindowState,
  type LlmConfigSummary,
  type LlmConnectionTestResult,
  type ThemeMode,
  type UpdateAsrConfigInput,
  type UpdateLlmConfigInput
} from '@shared/domain'
import { AsrSettingsCard } from './AsrSettingsCard'
import { MicDeviceSelectorCard } from './MicDeviceSelectorCard'
import { ShortcutsSettingsCard } from './ShortcutsSettingsCard'
import { Badge } from '@renderer/components/ui/badge'
import { Button } from '@renderer/components/ui/button'
import { Input } from '@renderer/components/ui/input'
import { Slider } from '@renderer/components/ui/slider'
import { Switch } from '@renderer/components/ui/switch'
import { cn } from '@renderer/lib/cn'

interface SettingsViewProps {
  settings: AppSettings
  desktopWindowState: DesktopWindowState
  llmConfig: LlmConfigSummary
  asrConfig: AsrConfigSummary
  onUpdateSettings: (patch: Partial<AppSettings>) => Promise<void>
  onUpdateLlmConfig: (input: UpdateLlmConfigInput) => Promise<LlmConfigSummary>
  onTestLlmConnection: (override?: UpdateLlmConfigInput) => Promise<LlmConnectionTestResult>
  onUpdateAsrConfig: (input: UpdateAsrConfigInput) => Promise<AsrConfigSummary>
  onTestAsrConnection: (override?: UpdateAsrConfigInput) => Promise<AsrConnectionTestResult>
}

export function SettingsView({
  settings,
  desktopWindowState,
  llmConfig,
  asrConfig,
  onUpdateSettings,
  onUpdateLlmConfig,
  onTestLlmConnection,
  onUpdateAsrConfig,
  onTestAsrConnection
}: SettingsViewProps): React.JSX.Element {
  const [baseUrl, setBaseUrl] = React.useState(llmConfig.baseUrl)
  const [model, setModel] = React.useState(llmConfig.model)
  const [apiKeyInput, setApiKeyInput] = React.useState('')
  const [savingLlm, setSavingLlm] = React.useState(false)
  const [savedNotice, setSavedNotice] = React.useState(false)
  const [testingLlm, setTestingLlm] = React.useState(false)
  const [testResult, setTestResult] = React.useState<LlmConnectionTestResult | null>(null)

  React.useEffect(() => {
    setBaseUrl(llmConfig.baseUrl)
    setModel(llmConfig.model)
  }, [llmConfig.baseUrl, llmConfig.model])

  function handleThemeChange(theme: ThemeMode): void {
    if (settings.theme !== theme) {
      void onUpdateSettings({ theme })
    }
  }

  async function handleSaveLlm(event: React.FormEvent): Promise<void> {
    event.preventDefault()
    setSavingLlm(true)
    setSavedNotice(false)
    try {
      const payload: UpdateLlmConfigInput = { baseUrl, model }
      if (apiKeyInput.trim()) {
        payload.apiKey = apiKeyInput.trim()
      }
      await onUpdateLlmConfig(payload)
      setApiKeyInput('')
      setSavedNotice(true)
      setTestResult(null)
    } finally {
      setSavingLlm(false)
    }
  }

  async function handleClearApiKey(): Promise<void> {
    setSavingLlm(true)
    try {
      await onUpdateLlmConfig({ apiKey: '' })
      setApiKeyInput('')
      setTestResult(null)
    } finally {
      setSavingLlm(false)
    }
  }

  async function handleTestConnection(): Promise<void> {
    setTestingLlm(true)
    setTestResult(null)
    try {
      const override: UpdateLlmConfigInput = {
        baseUrl,
        model,
        ...(apiKeyInput.trim() ? { apiKey: apiKeyInput.trim() } : {})
      }
      const result = await onTestLlmConnection(override)
      setTestResult(result)
    } finally {
      setTestingLlm(false)
    }
  }

  return (
    <div className="flex h-full flex-col overflow-hidden">
      <header className="flex h-14 shrink-0 items-center justify-between gap-4 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-6">
        <div className="flex min-w-0 items-baseline gap-3">
          <h1 className="shrink-0 text-[15px] font-semibold tracking-tight text-[var(--text-primary)]">
            设置
          </h1>
          <p className="truncate text-xs text-[var(--text-muted)]">
            偏好与加密密钥均仅保存在本机
          </p>
        </div>
      </header>

      <main className="flex-1 overflow-y-auto px-6 py-5">
        <div className="mx-auto max-w-2xl space-y-4">
          {/* OpenAI-Compatible LLM Configuration */}
          <section className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-[13px] font-semibold text-[var(--text-primary)]">
                  大模型配置（OpenAI 兼容）
                </h2>
                <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                  支持 OpenAI、DeepSeek、通义千问、豆包或本地 Ollama，密钥本机加密存储
                </p>
              </div>
              {llmConfig.hasApiKey ? (
                <Badge tone="active" className="shrink-0 whitespace-nowrap">
                  已配置密钥 {llmConfig.apiKeyMask}
                </Badge>
              ) : (
                <Badge tone="neutral" className="shrink-0 whitespace-nowrap">
                  未配置密钥
                </Badge>
              )}
            </div>

            <form onSubmit={handleSaveLlm} className="mt-4 space-y-3.5">
              <div>
                <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                  Base URL
                </label>
                <Input
                  value={baseUrl}
                  onChange={(e) => {
                    setBaseUrl(e.target.value)
                    setSavedNotice(false)
                  }}
                  placeholder="https://api.openai.com/v1"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                  Model 名称
                </label>
                <Input
                  value={model}
                  onChange={(e) => {
                    setModel(e.target.value)
                    setSavedNotice(false)
                  }}
                  placeholder="例如：deepseek-chat / qwen-plus / gpt-4o-mini"
                />
              </div>

              <div>
                <div className="mb-1 flex items-center justify-between">
                  <label className="text-xs font-medium text-[var(--text-secondary)]">
                    API Key
                  </label>
                  {llmConfig.hasApiKey && (
                    <button
                      type="button"
                      onClick={() => void handleClearApiKey()}
                      className="text-[11px] text-[var(--danger)] hover:underline cursor-pointer"
                    >
                      清除密钥
                    </button>
                  )}
                </div>
                <div className="relative">
                  <KeyRound className="pointer-events-none absolute left-2.5 top-2 h-4 w-4 text-[var(--text-muted)]" />
                  <Input
                    type="password"
                    className="pl-8"
                    value={apiKeyInput}
                    onChange={(e) => {
                      setApiKeyInput(e.target.value)
                      setSavedNotice(false)
                    }}
                    placeholder={
                      llmConfig.hasApiKey
                        ? `已保存（${llmConfig.apiKeyMask}），留空保持不变`
                        : '输入 API Key'
                    }
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div className="flex items-center gap-2">
                  <Button type="submit" variant="primary" size="sm" disabled={savingLlm}>
                    {savingLlm ? '保存中…' : '保存配置'}
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={testingLlm}
                    onClick={() => void handleTestConnection()}
                  >
                    {testingLlm ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Plug className="h-3.5 w-3.5" />
                    )}
                    <span>测试连接</span>
                  </Button>
                </div>

                {savedNotice && (
                  <span className="text-xs text-[var(--status-active-text)]">已加密保存</span>
                )}
              </div>

              {testResult && (
                <div
                  className={cn(
                    'flex items-center gap-2 rounded-lg px-3 py-2 text-xs',
                    testResult.ok
                      ? 'bg-[var(--status-active-bg)] text-[var(--status-active-text)]'
                      : 'bg-[var(--danger-soft)] text-[var(--danger)]'
                  )}
                >
                  {testResult.ok ? (
                    <CheckCircle2 className="h-4 w-4 shrink-0" />
                  ) : (
                    <XCircle className="h-4 w-4 shrink-0" />
                  )}
                  <span>{testResult.message}</span>
                </div>
              )}
            </form>
          </section>

          {/* Realtime ASR Configuration */}
          <AsrSettingsCard
            asrConfig={asrConfig}
            onUpdateAsrConfig={onUpdateAsrConfig}
            onTestAsrConnection={onTestAsrConnection}
          />

          {/* Microphone Device Selection */}
          <MicDeviceSelectorCard
            selectedDeviceId={settings.micDeviceId}
            onSelectDevice={(micDeviceId) => onUpdateSettings({ micDeviceId })}
          />

          {/* Theme */}
          <section className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5">
            <h2 className="text-[13px] font-semibold text-[var(--text-primary)]">界面主题</h2>
            <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
              深色与浅色双主题同等打磨，可随时切换
            </p>

            <div className="mt-4 grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => handleThemeChange('light')}
                className={cn(
                  'flex items-center gap-3 rounded-md border px-3.5 py-2.5 text-left transition-colors duration-150 cursor-pointer',
                  settings.theme === 'light'
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-subtle)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-surface-hover)]'
                )}
              >
                <Sun className="h-4 w-4 shrink-0 text-[var(--accent)]" />
                <div>
                  <div className="text-[13px] font-medium text-[var(--text-primary)]">浅色</div>
                  <div className="text-xs text-[var(--text-secondary)]">纯净冷灰 + 冷静钴蓝</div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => handleThemeChange('dark')}
                className={cn(
                  'flex items-center gap-3 rounded-md border px-3.5 py-2.5 text-left transition-colors duration-150 cursor-pointer',
                  settings.theme === 'dark'
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-subtle)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-surface-hover)]'
                )}
              >
                <Moon className="h-4 w-4 shrink-0 text-[var(--accent)]" />
                <div>
                  <div className="text-[13px] font-medium text-[var(--text-primary)]">深色</div>
                  <div className="text-xs text-[var(--text-secondary)]">深邃炭灰 + 精细高对比</div>
                </div>
              </button>
            </div>
          </section>

          {/* Window Privacy */}
          <section className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5">
            <h2 className="text-[13px] font-semibold text-[var(--text-primary)]">窗口与隐私</h2>
            <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
              控制共享屏幕隐身、窗口置顶与悬浮模式透明度
            </p>

            <div className="mt-4 divide-y divide-[var(--border-subtle)]">
              <div className="flex items-center justify-between gap-4 py-3 first:pt-0">
                <div>
                  <div className="text-[13px] font-medium text-[var(--text-primary)]">
                    共享屏幕隐身
                  </div>
                  <div className="mt-0.5 text-xs text-[var(--text-secondary)]">
                    开启后仅本机可见，在共享屏幕和第三方截图中对外部隐藏
                  </div>
                </div>
                <Switch
                  aria-label="共享屏幕隐身"
                  checked={settings.contentProtectionEnabled}
                  onCheckedChange={(checked) =>
                    void onUpdateSettings({ contentProtectionEnabled: checked })
                  }
                />
              </div>

              <div className="flex items-center justify-between gap-4 py-3">
                <div>
                  <div className="text-[13px] font-medium text-[var(--text-primary)]">窗口置顶</div>
                  <div className="mt-0.5 text-xs text-[var(--text-secondary)]">
                    将主窗口保持在其他应用之上，便于面试时随时扫读
                  </div>
                </div>
                <Switch
                  aria-label="窗口置顶"
                  checked={settings.alwaysOnTop}
                  onCheckedChange={(checked) => void onUpdateSettings({ alwaysOnTop: checked })}
                />
              </div>

              <div className="py-3 last:pb-0">
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <div className="text-[13px] font-medium text-[var(--text-primary)]">
                      悬浮模式透明度
                    </div>
                    <div className="mt-0.5 text-xs text-[var(--text-secondary)]">
                      调节悬浮窗不透明度并自动保存，也可在悬浮条随时微调
                    </div>
                  </div>
                  <span className="shrink-0 font-mono text-xs font-medium tabular-nums text-[var(--text-primary)]">
                    {Math.round(settings.floatingOpacity * 100)}%
                  </span>
                </div>
                <div className="mt-3 max-w-sm">
                  <Slider
                    min={Math.round(MIN_FLOATING_OPACITY * 100)}
                    max={Math.round(MAX_FLOATING_OPACITY * 100)}
                    step={1}
                    value={[Math.round(settings.floatingOpacity * 100)]}
                    onValueChange={([value]) => {
                      if (typeof value === 'number') {
                        void onUpdateSettings({
                          floatingOpacity: Number((value / 100).toFixed(2))
                        })
                      }
                    }}
                  />
                </div>
              </div>
            </div>
          </section>

          {/* Global Shortcuts */}
          <ShortcutsSettingsCard
            settings={settings}
            desktopWindowState={desktopWindowState}
            onUpdateSettings={onUpdateSettings}
          />
        </div>
      </main>
    </div>
  )
}
