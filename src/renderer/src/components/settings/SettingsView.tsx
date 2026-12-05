import * as React from 'react'
import { CheckCircle2, KeyRound, Loader2, Moon, Plug, Sun, XCircle } from 'lucide-react'
import type {
  AppSettings,
  LlmConfigSummary,
  LlmConnectionTestResult,
  ThemeMode,
  UpdateLlmConfigInput
} from '@shared/domain'
import { Badge } from '@renderer/components/ui/badge'
import { Button } from '@renderer/components/ui/button'
import { Input } from '@renderer/components/ui/input'
import { Slider } from '@renderer/components/ui/slider'
import { Switch } from '@renderer/components/ui/switch'
import { Textarea } from '@renderer/components/ui/textarea'
import { cn } from '@renderer/lib/cn'

interface SettingsViewProps {
  settings: AppSettings
  llmConfig: LlmConfigSummary
  onUpdateSettings: (patch: Partial<AppSettings>) => Promise<void>
  onUpdateLlmConfig: (input: UpdateLlmConfigInput) => Promise<LlmConfigSummary>
  onTestLlmConnection: (override?: UpdateLlmConfigInput) => Promise<LlmConnectionTestResult>
}

export function SettingsView({
  settings,
  llmConfig,
  onUpdateSettings,
  onUpdateLlmConfig,
  onTestLlmConnection
}: SettingsViewProps): React.JSX.Element {
  const [baseUrl, setBaseUrl] = React.useState(llmConfig.baseUrl)
  const [model, setModel] = React.useState(llmConfig.model)
  const [apiKeyInput, setApiKeyInput] = React.useState('')
  const [savingLlm, setSavingLlm] = React.useState(false)
  const [savedNotice, setSavedNotice] = React.useState(false)
  const [testingLlm, setTestingLlm] = React.useState(false)
  const [testResult, setTestResult] = React.useState<LlmConnectionTestResult | null>(null)
  const [stylePrompt, setStylePrompt] = React.useState(settings.customStylePrompt)

  React.useEffect(() => {
    setBaseUrl(llmConfig.baseUrl)
    setModel(llmConfig.model)
  }, [llmConfig.baseUrl, llmConfig.model])

  React.useEffect(() => {
    setStylePrompt(settings.customStylePrompt)
  }, [settings.customStylePrompt])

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
      <header className="border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-7 py-5">
        <h1 className="text-lg font-semibold text-[var(--text-primary)]">设置</h1>
        <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
          所有偏好与加密密钥均仅保存在本机，无需登录账号。
        </p>
      </header>

      <main className="flex-1 overflow-y-auto px-7 py-6">
        <div className="mx-auto max-w-2xl space-y-5">
          {/* OpenAI-Compatible LLM Configuration */}
          <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                  大模型配置（OpenAI 兼容）
                </h2>
                <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                  支持 OpenAI、DeepSeek、通义千问、豆包或本地 Ollama；API Key 经 Windows 系统安全存储加密。
                </p>
              </div>
              {llmConfig.hasApiKey ? (
                <Badge tone="active">已配置密钥 {llmConfig.apiKeyMask}</Badge>
              ) : (
                <Badge tone="neutral">未配置密钥</Badge>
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
                    API Key（仅主进程解密使用，不回传明文）
                  </label>
                  {llmConfig.hasApiKey && (
                    <button
                      type="button"
                      onClick={() => void handleClearApiKey()}
                      className="text-[11px] text-[var(--danger)] hover:underline cursor-pointer"
                    >
                      清除已保存密钥
                    </button>
                  )}
                </div>
                <div className="relative">
                  <KeyRound className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[var(--text-muted)]" />
                  <Input
                    type="password"
                    className="pl-9"
                    value={apiKeyInput}
                    onChange={(e) => {
                      setApiKeyInput(e.target.value)
                      setSavedNotice(false)
                    }}
                    placeholder={
                      llmConfig.hasApiKey
                        ? `已加密保存（${llmConfig.apiKeyMask}），留空则保持不变`
                        : '输入您的 API Key'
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

          {/* Answer Preferences */}
          <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5">
            <h2 className="text-sm font-semibold text-[var(--text-primary)]">答题偏好</h2>
            <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
              控制第一人称口语输出结构、目标篇幅、回答风格提示词与阅读字号。
            </p>

            <div className="mt-4 space-y-4">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <div className="text-sm font-medium text-[var(--text-primary)]">
                    输出「核心要点 + 展开详述」两段式
                  </div>
                  <div className="mt-0.5 text-xs text-[var(--text-secondary)]">
                    关闭后将跳过核心要点，直接流式输出完整回答。
                  </div>
                </div>
                <Switch
                  aria-label="输出核心要点与展开详述两段式"
                  checked={settings.enableBriefAnswer}
                  onCheckedChange={(checked) =>
                    void onUpdateSettings({ enableBriefAnswer: checked })
                  }
                />
              </div>

              {settings.enableBriefAnswer && (
                <div>
                  <div className="mb-2 flex items-center justify-between text-xs">
                    <span className="font-medium text-[var(--text-secondary)]">
                      核心要点目标篇幅
                    </span>
                    <span className="text-[var(--text-primary)]">
                      约 {settings.briefLengthHint} 字
                    </span>
                  </div>
                  <Slider
                    min={40}
                    max={300}
                    step={20}
                    value={[settings.briefLengthHint]}
                    onValueChange={([value]) => void onUpdateSettings({ briefLengthHint: value })}
                  />
                </div>
              )}

              <div>
                <div className="mb-2 flex items-center justify-between text-xs">
                  <span className="font-medium text-[var(--text-secondary)]">
                    {settings.enableBriefAnswer ? '展开详述目标篇幅' : '完整回答目标篇幅'}
                  </span>
                  <span className="text-[var(--text-primary)]">
                    约 {settings.detailedLengthHint} 字
                  </span>
                </div>
                <Slider
                  min={120}
                  max={1200}
                  step={40}
                  value={[settings.detailedLengthHint]}
                  onValueChange={([value]) => void onUpdateSettings({ detailedLengthHint: value })}
                />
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
                <div className="mb-1 flex items-center justify-between">
                  <label className="text-xs font-medium text-[var(--text-secondary)]">
                    自定义回答风格提示词（可选）
                  </label>
                  {stylePrompt !== settings.customStylePrompt && (
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => void onUpdateSettings({ customStylePrompt: stylePrompt })}
                    >
                      保存风格提示词
                    </Button>
                  )}
                </div>
                <Textarea
                  rows={3}
                  value={stylePrompt}
                  onChange={(e) => setStylePrompt(e.target.value)}
                  onBlur={() => {
                    if (stylePrompt !== settings.customStylePrompt) {
                      void onUpdateSettings({ customStylePrompt: stylePrompt })
                    }
                  }}
                  placeholder="例如：优先用 STAR 法则组织项目经历，代码题先给复杂度分析再给核心实现。"
                />
              </div>
            </div>
          </section>

          {/* Theme */}
          <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5">
            <h2 className="text-sm font-semibold text-[var(--text-primary)]">界面主题</h2>
            <p className="mt-1 text-xs text-[var(--text-secondary)]">
              默认采用柔和纸白浅色阅读器风格，可一键切换为冷静暗色主题。
            </p>

            <div className="mt-4 grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => handleThemeChange('light')}
                className={cn(
                  'flex items-center gap-3 rounded-lg border px-4 py-3 text-left transition-colors cursor-pointer',
                  settings.theme === 'light'
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-subtle)]'
                )}
              >
                <Sun className="h-4 w-4 shrink-0 text-[var(--accent)]" />
                <div>
                  <div className="text-sm font-medium text-[var(--text-primary)]">清爽浅色</div>
                  <div className="text-xs text-[var(--text-secondary)]">柔和纸白 + 沉稳墨蓝</div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => handleThemeChange('dark')}
                className={cn(
                  'flex items-center gap-3 rounded-lg border px-4 py-3 text-left transition-colors cursor-pointer',
                  settings.theme === 'dark'
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-subtle)]'
                )}
              >
                <Moon className="h-4 w-4 shrink-0 text-[var(--accent)]" />
                <div>
                  <div className="text-sm font-medium text-[var(--text-primary)]">冷静暗色</div>
                  <div className="text-xs text-[var(--text-secondary)]">低眩光深岩灰阅读背景</div>
                </div>
              </button>
            </div>
          </section>

          {/* Window Privacy */}
          <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5">
            <h2 className="text-sm font-semibold text-[var(--text-primary)]">桌面隐身与窗口</h2>
            <p className="mt-1 text-xs text-[var(--text-secondary)]">
              控制 Windows 防共享屏幕保护与窗口置顶状态，也可在左下角快捷栏随时切换。
            </p>

            <div className="mt-4 divide-y divide-[var(--border-subtle)]">
              <div className="flex items-center justify-between gap-4 py-3 first:pt-0">
                <div>
                  <div className="text-sm font-medium text-[var(--text-primary)]">
                    防共享屏幕与截图自动隐身
                  </div>
                  <div className="mt-0.5 text-xs text-[var(--text-secondary)]">
                    默认开启。开启后本机可见，但在共享屏幕和第三方截图中对外部不可见。
                  </div>
                </div>
                <Switch
                  aria-label="防共享屏幕与截图自动隐身"
                  checked={settings.contentProtectionEnabled}
                  onCheckedChange={(checked) =>
                    void onUpdateSettings({ contentProtectionEnabled: checked })
                  }
                />
              </div>

              <div className="flex items-center justify-between gap-4 py-3 last:pb-0">
                <div>
                  <div className="text-sm font-medium text-[var(--text-primary)]">窗口置顶</div>
                  <div className="mt-0.5 text-xs text-[var(--text-secondary)]">
                    将主窗口保持在其他应用窗口之上，便于面试时快速扫读。
                  </div>
                </div>
                <Switch
                  aria-label="窗口置顶"
                  checked={settings.alwaysOnTop}
                  onCheckedChange={(checked) => void onUpdateSettings({ alwaysOnTop: checked })}
                />
              </div>
            </div>
          </section>
        </div>
      </main>
    </div>
  )
}
