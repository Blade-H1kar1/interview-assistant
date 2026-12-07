import * as React from 'react'
import { CheckCircle2, KeyRound, Loader2, Moon, Plug, Sun, XCircle } from 'lucide-react'
import {
  DEFAULT_UI_FONT_SCALE,
  MAX_FLOATING_OPACITY,
  MAX_UI_FONT_SCALE,
  MIN_FLOATING_OPACITY,
  MIN_UI_FONT_SCALE,
  type AppSettings,
  type AsrConfigSummary,
  type AsrConnectionTestResult,
  type DesktopWindowState,
  type LlmConfigSummary,
  type LlmConnectionTestResult,
  type ThemeMode,
  type UpdateAsrConfigInput,
  type UpdateLlmConfigInput,
  type VoiceprintDownloadProgress,
  type VoiceprintEnrollOptions,
  type VoiceprintMatchResult,
  type VoiceprintProfileSummary
} from '@shared/domain'
import { AsrSettingsCard } from './AsrSettingsCard'
import { MicDeviceSelectorCard } from './MicDeviceSelectorCard'
import { ShortcutsSettingsCard } from './ShortcutsSettingsCard'
import { TriggerPolicySettingsCard } from './TriggerPolicySettingsCard'
import { VoiceprintSettingsCard } from './VoiceprintSettingsCard'
import { Badge } from '@renderer/components/ui/badge'
import { Button } from '@renderer/components/ui/button'
import { Input } from '@renderer/components/ui/input'
import { Slider } from '@renderer/components/ui/slider'
import { Switch } from '@renderer/components/ui/switch'
import { cn } from '@renderer/lib/cn'
import { formatSecretMask } from '@renderer/lib/format'

interface SettingsViewProps {
  settings: AppSettings
  desktopWindowState: DesktopWindowState
  llmConfig: LlmConfigSummary
  asrConfig: AsrConfigSummary
  voiceprintProfile: VoiceprintProfileSummary
  voiceprintDownloadProgress: VoiceprintDownloadProgress | null
  onUpdateSettings: (patch: Partial<AppSettings>) => Promise<void>
  onUpdateLlmConfig: (input: UpdateLlmConfigInput) => Promise<LlmConfigSummary>
  onTestLlmConnection: (override?: UpdateLlmConfigInput) => Promise<LlmConnectionTestResult>
  onUpdateAsrConfig: (input: UpdateAsrConfigInput) => Promise<AsrConfigSummary>
  onTestAsrConnection: (override?: UpdateAsrConfigInput) => Promise<AsrConnectionTestResult>
  onEnrollVoiceprint: (
    pcmData: Uint8Array,
    options?: VoiceprintEnrollOptions
  ) => Promise<VoiceprintProfileSummary>
  onSelectVoiceprint: (profileId: string) => Promise<VoiceprintProfileSummary>
  onDeleteVoiceprint: (profileId?: string) => Promise<VoiceprintProfileSummary>
  onUpdateVoiceprintThreshold: (
    threshold: number,
    profileId?: string
  ) => Promise<VoiceprintProfileSummary>
  onVerifyVoiceprint: (pcmData: Uint8Array) => Promise<VoiceprintMatchResult>
  onImportVoiceprintModel: () => Promise<VoiceprintProfileSummary | null>
  onDownloadVoiceprintModel: () => Promise<VoiceprintProfileSummary>
  onDeleteVoiceprintModel: () => Promise<VoiceprintProfileSummary>
}

type SettingsSectionId = 'llm' | 'asr' | 'mic' | 'voiceprint' | 'trigger' | 'shortcuts' | 'appearance'

const SETTINGS_NAV_ITEMS: Array<{ id: SettingsSectionId; label: string }> = [
  { id: 'llm', label: '大模型' },
  { id: 'asr', label: '语音识别' },
  { id: 'mic', label: '麦克风' },
  { id: 'voiceprint', label: '声纹模板' },
  { id: 'trigger', label: '触发策略' },
  { id: 'shortcuts', label: '快捷键' },
  { id: 'appearance', label: '外观' }
]

export function SettingsView({
  settings,
  desktopWindowState,
  llmConfig,
  asrConfig,
  voiceprintProfile,
  voiceprintDownloadProgress,
  onUpdateSettings,
  onUpdateLlmConfig,
  onTestLlmConnection,
  onUpdateAsrConfig,
  onTestAsrConnection,
  onEnrollVoiceprint,
  onSelectVoiceprint,
  onDeleteVoiceprint,
  onUpdateVoiceprintThreshold,
  onVerifyVoiceprint,
  onImportVoiceprintModel,
  onDownloadVoiceprintModel,
  onDeleteVoiceprintModel
}: SettingsViewProps): React.JSX.Element {
  const [activeSection, setActiveSection] = React.useState<SettingsSectionId>('llm')
  const [baseUrl, setBaseUrl] = React.useState(llmConfig.baseUrl)
  const [model, setModel] = React.useState(llmConfig.model)
  const [apiKeyInput, setApiKeyInput] = React.useState('')
  const [savingLlm, setSavingLlm] = React.useState(false)
  const [savedNotice, setSavedNotice] = React.useState(false)
  const [testingLlm, setTestingLlm] = React.useState(false)
  const [testResult, setTestResult] = React.useState<LlmConnectionTestResult | null>(null)

  const scrollContainerRef = React.useRef<HTMLDivElement | null>(null)
  const sectionRefs = React.useRef<Partial<Record<SettingsSectionId, HTMLDivElement | null>>>({})
  const manualScrollUntilRef = React.useRef(0)

  React.useEffect(() => {
    setBaseUrl(llmConfig.baseUrl)
    setModel(llmConfig.model)
  }, [llmConfig.baseUrl, llmConfig.model])

  function scrollToSection(id: SettingsSectionId): void {
    setActiveSection(id)
    manualScrollUntilRef.current = Date.now() + 450
    const target = sectionRefs.current[id]
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }
  }

  function handleContentScroll(): void {
    if (Date.now() < manualScrollUntilRef.current) return
    const container = scrollContainerRef.current
    if (!container) return
    const atBottom =
      container.scrollTop + container.clientHeight >= container.scrollHeight - 8
    if (atBottom) {
      setActiveSection(SETTINGS_NAV_ITEMS[SETTINGS_NAV_ITEMS.length - 1].id)
      return
    }
    const containerTop = container.getBoundingClientRect().top + 36
    let current: SettingsSectionId = 'llm'
    for (const item of SETTINGS_NAV_ITEMS) {
      const el = sectionRefs.current[item.id]
      if (!el) continue
      if (el.getBoundingClientRect().top <= containerTop) {
        current = item.id
      }
    }
    setActiveSection(current)
  }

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
    <div className="flex h-full flex-col overflow-hidden bg-[var(--bg-canvas)]">
      <header className="flex h-12 shrink-0 items-center justify-between gap-4 border-b border-[var(--border-subtle)] px-5">
        <div className="flex min-w-0 items-baseline gap-3">
          <h1 className="shrink-0 text-[14px] font-semibold tracking-tight text-[var(--text-primary)]">
            设置
          </h1>
          <p className="truncate text-xs text-[var(--text-muted)]">偏好与加密密钥均仅保存在本机</p>
        </div>
      </header>

      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Left Secondary Navigation */}
        <nav
          aria-label="设置分类"
          className="w-44 shrink-0 space-y-0.5 border-r border-[var(--border-subtle)] p-2.5"
        >
          {SETTINGS_NAV_ITEMS.map((item) => {
            const active = activeSection === item.id
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => scrollToSection(item.id)}
                className={cn(
                  'flex h-8 w-full items-center rounded-md px-2.5 text-[13px] font-medium transition-colors duration-[120ms] cursor-pointer',
                  active
                    ? 'bg-[var(--bg-surface-hover)] text-[var(--text-primary)]'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]/70 hover:text-[var(--text-primary)]'
                )}
              >
                {item.label}
              </button>
            )
          })}
        </nav>

        {/* Right Single-Column Flat Settings Content */}
        <main
          ref={scrollContainerRef}
          onScroll={handleContentScroll}
          className="flex-1 overflow-y-auto px-8 py-6"
        >
          <div className="max-w-[640px] divide-y divide-[var(--border-subtle)]">
            {/* 1. 大模型 */}
            <div
              ref={(el) => {
                sectionRefs.current.llm = el
              }}
              className="pb-8"
            >
              <section>
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2 className="text-[14px] font-semibold text-[var(--text-primary)]">大模型</h2>
                    <p className="mt-1 text-xs text-[var(--text-secondary)]">
                      兼容 OpenAI 接口，支持 DeepSeek、通义千问、豆包、Ollama
                    </p>
                  </div>
                  {llmConfig.hasApiKey ? (
                    <Badge tone="active" className="shrink-0 whitespace-nowrap font-mono">
                      <span className="h-1.5 w-1.5 rounded-full bg-[var(--status-active-text)]" />
                      <span>已保存 {formatSecretMask(llmConfig.apiKeyMask)}</span>
                    </Badge>
                  ) : (
                    <Badge tone="neutral" className="shrink-0 whitespace-nowrap">
                      未保存
                    </Badge>
                  )}
                </div>

                <form onSubmit={handleSaveLlm} className="mt-5 space-y-4">
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-[var(--text-primary)]">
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
                    <label className="mb-1.5 block text-xs font-medium text-[var(--text-primary)]">
                      模型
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
                    <div className="mb-1.5 flex items-center justify-between">
                      <label className="text-xs font-medium text-[var(--text-primary)]">
                        API Key
                      </label>
                      {llmConfig.hasApiKey && (
                        <button
                          type="button"
                          onClick={() => void handleClearApiKey()}
                          className="text-xs text-[var(--danger)] hover:underline cursor-pointer"
                        >
                          清除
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
                        placeholder={llmConfig.hasApiKey ? '留空则保持不变' : '输入 API Key'}
                      />
                    </div>
                    <p className="mt-1.5 text-xs text-[var(--text-muted)]">密钥加密存储在本机</p>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <div className="flex items-center gap-2">
                      <Button type="submit" variant="primary" size="sm" disabled={savingLlm}>
                        {savingLlm ? '保存中…' : '保存配置'}
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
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
                      <span className="text-xs text-[var(--status-active-text)]">已保存</span>
                    )}
                  </div>

                  {testResult && (
                    <div
                      className={cn(
                        'flex items-center gap-2 rounded-md px-3 py-2 text-xs',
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
            </div>

            {/* 2. 语音识别 */}
            <div
              ref={(el) => {
                sectionRefs.current.asr = el
              }}
              className="py-8"
            >
              <AsrSettingsCard
                asrConfig={asrConfig}
                llmConfig={llmConfig}
                transcriptPolishLevel={settings.transcriptPolishLevel}
                onUpdateTranscriptPolishLevel={(transcriptPolishLevel) =>
                  onUpdateSettings({ transcriptPolishLevel })
                }
                onUpdateAsrConfig={onUpdateAsrConfig}
                onTestAsrConnection={onTestAsrConnection}
              />
            </div>

            {/* 3. 麦克风 */}
            <div
              ref={(el) => {
                sectionRefs.current.mic = el
              }}
              className="py-8"
            >
              <MicDeviceSelectorCard
                selectedDeviceId={settings.micDeviceId}
                onSelectDevice={(micDeviceId) => onUpdateSettings({ micDeviceId })}
              />
            </div>

            {/* 4. 声纹模板 */}
            <div
              ref={(el) => {
                sectionRefs.current.voiceprint = el
              }}
              className="py-8"
            >
              <VoiceprintSettingsCard
                profile={voiceprintProfile}
                downloadProgress={voiceprintDownloadProgress}
                micDeviceId={settings.micDeviceId}
                singleMicAiSpeakerEnabled={settings.singleMicAiSpeakerEnabled}
                onUpdateSingleMicAiSpeakerEnabled={(singleMicAiSpeakerEnabled) =>
                  onUpdateSettings({ singleMicAiSpeakerEnabled })
                }
                onEnroll={onEnrollVoiceprint}
                onSelect={onSelectVoiceprint}
                onDelete={onDeleteVoiceprint}
                onUpdateThreshold={onUpdateVoiceprintThreshold}
                onVerify={onVerifyVoiceprint}
                onImportModel={onImportVoiceprintModel}
                onDownloadModel={onDownloadVoiceprintModel}
                onDeleteModel={onDeleteVoiceprintModel}
              />
            </div>

            {/* 5. 触发策略 */}
            <div
              ref={(el) => {
                sectionRefs.current.trigger = el
              }}
              className="py-8"
            >
              <TriggerPolicySettingsCard
                settings={settings}
                onUpdateSettings={onUpdateSettings}
              />
            </div>

            {/* 5. 快捷键 */}
            <div
              ref={(el) => {
                sectionRefs.current.shortcuts = el
              }}
              className="py-8"
            >
              <ShortcutsSettingsCard
                settings={settings}
                desktopWindowState={desktopWindowState}
                onUpdateSettings={onUpdateSettings}
              />
            </div>

            {/* 6. 外观 */}
            <div
              ref={(el) => {
                sectionRefs.current.appearance = el
              }}
              className="pt-8 pb-12"
            >
              <section>
                <h2 className="text-[14px] font-semibold text-[var(--text-primary)]">外观</h2>
                <p className="mt-1 text-xs text-[var(--text-secondary)]">
                  界面主题、窗口隐私与悬浮模式透明度
                </p>

                <div className="mt-5 divide-y divide-[var(--border-subtle)]">
                  <div className="flex items-center justify-between gap-4 py-3.5 first:pt-0">
                    <div>
                      <div className="text-[13px] font-medium text-[var(--text-primary)]">
                        界面主题
                      </div>
                      <div className="mt-0.5 text-xs text-[var(--text-secondary)]">
                        浅色与深色双主题切换
                      </div>
                    </div>
                    <div className="inline-flex shrink-0 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-0.5">
                      <button
                        type="button"
                        onClick={() => handleThemeChange('light')}
                        className={cn(
                          'inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium transition-colors duration-[120ms] cursor-pointer',
                          settings.theme === 'light'
                            ? 'bg-[var(--bg-surface)] text-[var(--text-primary)]'
                            : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                        )}
                      >
                        <Sun className="h-3.5 w-3.5" />
                        <span>浅色</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleThemeChange('dark')}
                        className={cn(
                          'inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium transition-colors duration-[120ms] cursor-pointer',
                          settings.theme === 'dark'
                            ? 'bg-[var(--bg-surface)] text-[var(--text-primary)]'
                            : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                        )}
                      >
                        <Moon className="h-3.5 w-3.5" />
                        <span>深色</span>
                      </button>
                    </div>
                  </div>

                  <div className="py-3.5">
                    <div className="flex items-center justify-between gap-4">
                      <div>
                        <div className="text-[13px] font-medium text-[var(--text-primary)]">
                          界面字体缩放
                        </div>
                        <div className="mt-0.5 text-xs text-[var(--text-secondary)]">
                          调整界面整体缩放比例，不影响答题区字号
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        {settings.uiFontScale !== DEFAULT_UI_FONT_SCALE && (
                          <button
                            type="button"
                            onClick={() =>
                              void onUpdateSettings({ uiFontScale: DEFAULT_UI_FONT_SCALE })
                            }
                            className="text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                          >
                            恢复默认
                          </button>
                        )}
                        <span className="font-mono text-xs font-medium tabular-nums text-[var(--text-primary)]">
                          {Math.round(settings.uiFontScale * 100)}%
                        </span>
                      </div>
                    </div>
                    <div className="mt-3 max-w-sm">
                      <Slider
                        aria-label="界面字体缩放"
                        min={Math.round(MIN_UI_FONT_SCALE * 100)}
                        max={Math.round(MAX_UI_FONT_SCALE * 100)}
                        step={5}
                        value={[Math.round(settings.uiFontScale * 100)]}
                        onValueChange={([value]) => {
                          if (typeof value === 'number') {
                            void onUpdateSettings({
                              uiFontScale: Number((value / 100).toFixed(2))
                            })
                          }
                        }}
                      />
                      <div className="mt-1.5 flex justify-between text-[10px] tabular-nums text-[var(--text-muted)]">
                        <span>{Math.round(MIN_UI_FONT_SCALE * 100)}%</span>
                        <span>默认 100%</span>
                        <span>{Math.round(MAX_UI_FONT_SCALE * 100)}%</span>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-4 py-3.5">
                    <div>
                      <div className="text-[13px] font-medium text-[var(--text-primary)]">
                        共享屏幕隐身
                      </div>
                      <div className="mt-0.5 text-xs text-[var(--text-secondary)]">
                        仅本机可见，在共享屏幕和第三方截图中对外部隐藏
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

                  <div className="flex items-center justify-between gap-4 py-3.5">
                    <div>
                      <div className="text-[13px] font-medium text-[var(--text-primary)]">
                        窗口置顶
                      </div>
                      <div className="mt-0.5 text-xs text-[var(--text-secondary)]">
                        将主窗口保持在其他应用之上
                      </div>
                    </div>
                    <Switch
                      aria-label="窗口置顶"
                      checked={settings.alwaysOnTop}
                      onCheckedChange={(checked) =>
                        void onUpdateSettings({ alwaysOnTop: checked })
                      }
                    />
                  </div>

                  <div className="py-3.5 last:pb-0">
                    <div className="flex items-center justify-between gap-4">
                      <div>
                        <div className="text-[13px] font-medium text-[var(--text-primary)]">
                          悬浮模式透明度
                        </div>
                        <div className="mt-0.5 text-xs text-[var(--text-secondary)]">
                          调节悬浮窗不透明度，也可在悬浮条随时微调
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
            </div>
          </div>
        </main>
      </div>
    </div>
  )
}
