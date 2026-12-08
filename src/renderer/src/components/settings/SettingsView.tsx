import * as React from 'react'
import {
  AudioLines,
  CheckCircle2,
  Fingerprint,
  KeyRound,
  Keyboard,
  Loader2,
  Mic,
  Moon,
  Palette,
  Plug,
  Sparkles,
  Sun,
  Terminal,
  XCircle,
  Zap
} from 'lucide-react'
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
  type LlmConnectionTarget,
  type LlmConnectionTestResult,
  type OfflineCliTestResult,
  type OfflineLlmEngine,
  type TestOfflineCliInput,
  type ThemeMode,
  type UpdateAsrConfigInput,
  type UpdateLlmConfigInput,
  type VoiceprintDownloadProgress,
  type VoiceprintEnrollOptions,
  type VoiceprintMatchResult,
  type VoiceprintProfileSummary
} from '@shared/domain'
import { AsrSettingsCard } from './AsrSettingsCard'
import { LlmRoleOverrideCard } from './LlmRoleOverrideCard'
import { MicDeviceSelectorCard } from './MicDeviceSelectorCard'
import { SettingsGroup, SettingsPageHeader } from './SettingsGroup'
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
  onTestLlmConnection: (
    override?: UpdateLlmConfigInput,
    target?: LlmConnectionTarget
  ) => Promise<LlmConnectionTestResult>
  onTestOfflineCli: (input: TestOfflineCliInput) => Promise<OfflineCliTestResult>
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

const SETTINGS_NAV_GROUPS: Array<{
  title: string
  items: Array<{
    id: SettingsSectionId
    label: string
    icon: React.ComponentType<{ className?: string }>
  }>
}> = [
  {
    title: '模型与识别',
    items: [
      { id: 'llm', label: '大模型', icon: Sparkles },
      { id: 'asr', label: '语音识别', icon: AudioLines }
    ]
  },
  {
    title: '音频设备',
    items: [
      { id: 'mic', label: '麦克风', icon: Mic },
      { id: 'voiceprint', label: '声纹模板', icon: Fingerprint }
    ]
  },
  {
    title: '交互与外观',
    items: [
      { id: 'trigger', label: '触发策略', icon: Zap },
      { id: 'shortcuts', label: '快捷键', icon: Keyboard },
      { id: 'appearance', label: '外观', icon: Palette }
    ]
  }
]

const SHOW_OFFLINE_ENHANCE_ENGINE = false

const OFFLINE_LLM_ENGINE_OPTIONS: Array<{
  value: OfflineLlmEngine
  label: string
  description: string
  cliPlaceholder?: string
}> = [
  {
    value: 'api',
    label: '大模型 API',
    description: '复用上方配置'
  },
  {
    value: 'codex',
    label: 'Codex CLI',
    description: '本机 codex exec',
    cliPlaceholder: '留空默认：codex exec --sandbox read-only -'
  },
  {
    value: 'agy',
    label: 'AGY CLI',
    description: '本机 agy -p',
    cliPlaceholder: '留空默认：agy -p'
  },
  {
    value: 'custom',
    label: '自定义 CLI',
    description: '指定本机命令',
    cliPlaceholder: '例如：claude -p（正文自动通过 stdin 传入）'
  }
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
  onTestOfflineCli,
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
  const [offlineCliCommand, setOfflineCliCommand] = React.useState(settings.offlineCliCommand)
  const [savingLlm, setSavingLlm] = React.useState(false)
  const [savedNotice, setSavedNotice] = React.useState(false)
  const [testingLlm, setTestingLlm] = React.useState(false)
  const [testResult, setTestResult] = React.useState<LlmConnectionTestResult | null>(null)
  const [testingOfflineCli, setTestingOfflineCli] = React.useState(false)
  const [offlineCliTestResult, setOfflineCliTestResult] =
    React.useState<OfflineCliTestResult | null>(null)

  const scrollContainerRef = React.useRef<HTMLDivElement | null>(null)

  React.useEffect(() => {
    setBaseUrl(llmConfig.baseUrl)
    setModel(llmConfig.model)
  }, [llmConfig.baseUrl, llmConfig.model])

  React.useEffect(() => {
    setOfflineCliCommand(settings.offlineCliCommand)
    setOfflineCliTestResult(null)
  }, [settings.offlineLlmEngine, settings.offlineCliCommand])

  function handleSelectSection(id: SettingsSectionId): void {
    setActiveSection(id)
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = 0
    }
  }

  function handleThemeChange(theme: ThemeMode): void {
    if (settings.theme !== theme) {
      void onUpdateSettings({ theme })
    }
  }

  function handleOfflineEngineChange(offlineLlmEngine: OfflineLlmEngine): void {
    if (settings.offlineLlmEngine !== offlineLlmEngine) {
      setOfflineCliTestResult(null)
      void onUpdateSettings({ offlineLlmEngine })
    }
  }

  function handleOfflineCliCommandCommit(): void {
    const trimmed = offlineCliCommand.trim()
    if (trimmed !== offlineCliCommand) {
      setOfflineCliCommand(trimmed)
    }
    if (trimmed !== settings.offlineCliCommand) {
      void onUpdateSettings({ offlineCliCommand: trimmed })
    }
  }

  async function handleTestOfflineCli(): Promise<void> {
    if (settings.offlineLlmEngine === 'api') return
    setTestingOfflineCli(true)
    setOfflineCliTestResult(null)
    try {
      const result = await onTestOfflineCli({
        engine: settings.offlineLlmEngine,
        customCommand: offlineCliCommand.trim() || undefined
      })
      setOfflineCliTestResult(result)
    } finally {
      setTestingOfflineCli(false)
    }
  }

  const selectedOfflineEngineOption = OFFLINE_LLM_ENGINE_OPTIONS.find(
    (option) => option.value === settings.offlineLlmEngine
  )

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
        {/* Left Grouped Tab Navigation */}
        <nav
          aria-label="设置分类"
          className="w-48 shrink-0 space-y-4 overflow-y-auto border-r border-[var(--border-subtle)] px-2.5 py-3"
        >
          {SETTINGS_NAV_GROUPS.map((group) => (
            <div key={group.title} className="space-y-0.5">
              <div className="px-2.5 pb-1 text-[11px] font-medium text-[var(--text-muted)]">
                {group.title}
              </div>
              {group.items.map((item) => {
                const active = activeSection === item.id
                const Icon = item.icon
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-current={active ? 'page' : undefined}
                    onClick={() => handleSelectSection(item.id)}
                    className={cn(
                      'flex h-8 w-full items-center gap-2 rounded-md px-2.5 text-[13px] font-medium transition-colors duration-[120ms] cursor-pointer',
                      active
                        ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                        : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]'
                    )}
                  >
                    <Icon
                      className={cn(
                        'h-3.5 w-3.5 shrink-0',
                        active ? 'text-[var(--accent)]' : 'text-[var(--text-muted)]'
                      )}
                    />
                    <span className="truncate">{item.label}</span>
                  </button>
                )
              })}
            </div>
          ))}
        </nav>

        {/* Right Active Tab Content */}
        <main ref={scrollContainerRef} className="flex-1 overflow-y-auto px-8 py-6">
          <div className="max-w-[640px] pb-8">
            {activeSection === 'llm' && (
              <section className="space-y-5">
                <SettingsPageHeader
                  title="大模型"
                  description="兼容 OpenAI 接口，支持 DeepSeek、通义千问、豆包、Ollama"
                  action={
                    llmConfig.hasApiKey ? (
                      <Badge tone="active" className="shrink-0 whitespace-nowrap font-mono">
                        <span className="h-1.5 w-1.5 rounded-full bg-[var(--status-active-text)]" />
                        <span>已保存 {formatSecretMask(llmConfig.apiKeyMask)}</span>
                      </Badge>
                    ) : (
                      <Badge tone="neutral" className="shrink-0 whitespace-nowrap">
                        未保存
                      </Badge>
                    )
                  }
                />

                <SettingsGroup title="主模型接口">
                  <form onSubmit={handleSaveLlm} className="space-y-4">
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
                </SettingsGroup>

                <LlmRoleOverrideCard
                  llmConfig={llmConfig}
                  primaryDraft={{
                    baseUrl,
                    model,
                    ...(apiKeyInput.trim() ? { apiKey: apiKeyInput.trim() } : {})
                  }}
                  onUpdateLlmConfig={onUpdateLlmConfig}
                  onTestLlmConnection={onTestLlmConnection}
                />

                {/* 离线增强引擎（暂隐藏） */}
                {SHOW_OFFLINE_ENHANCE_ENGINE && (
                  <SettingsGroup
                    title="离线增强引擎"
                    description="用于热词提取与知识库语义标签生成，本地 CLI 失败时自动回退上方 API"
                  >
                    <div
                      role="radiogroup"
                      aria-label="离线增强引擎"
                      className="grid grid-cols-2 gap-2.5"
                    >
                      {OFFLINE_LLM_ENGINE_OPTIONS.map((option) => {
                        const active = settings.offlineLlmEngine === option.value
                        const Icon = option.value === 'api' ? Sparkles : Terminal
                        return (
                          <button
                            key={option.value}
                            type="button"
                            role="radio"
                            aria-checked={active}
                            onClick={() => handleOfflineEngineChange(option.value)}
                            className={cn(
                              'flex flex-col items-start rounded-lg border px-3 py-2.5 text-left transition-colors duration-[120ms] cursor-pointer',
                              active
                                ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                                : 'border-[var(--border-subtle)] bg-[var(--bg-subtle)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-surface-hover)]'
                            )}
                          >
                            <span
                              className={cn(
                                'inline-flex items-center gap-1.5 text-xs font-medium',
                                active ? 'text-[var(--accent)]' : 'text-[var(--text-primary)]'
                              )}
                            >
                              <Icon className="h-3.5 w-3.5 shrink-0" />
                              <span>{option.label}</span>
                            </span>
                            <span className="mt-1 text-[11px] leading-snug text-[var(--text-secondary)]">
                              {option.description}
                            </span>
                          </button>
                        )
                      })}
                    </div>

                    {settings.offlineLlmEngine !== 'api' && (
                      <div className="mt-4">
                        <label
                          htmlFor="offline-cli-command"
                          className="mb-1.5 block text-xs font-medium text-[var(--text-primary)]"
                        >
                          CLI 命令
                        </label>
                        <div className="relative">
                          <Terminal className="pointer-events-none absolute left-2.5 top-2 h-4 w-4 text-[var(--text-muted)]" />
                          <Input
                            id="offline-cli-command"
                            className="pl-8 font-mono text-xs"
                            value={offlineCliCommand}
                            onChange={(e) => {
                              setOfflineCliCommand(e.target.value)
                              setOfflineCliTestResult(null)
                            }}
                            onBlur={handleOfflineCliCommandCommit}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.currentTarget.blur()
                              }
                            }}
                            placeholder={selectedOfflineEngineOption?.cliPlaceholder ?? ''}
                          />
                        </div>
                        <div className="mt-2.5 flex flex-wrap items-center gap-2.5">
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            disabled={testingOfflineCli}
                            onClick={() => void handleTestOfflineCli()}
                          >
                            {testingOfflineCli ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Plug className="h-3.5 w-3.5" />
                            )}
                            <span>{testingOfflineCli ? '测试中…' : '测试 CLI'}</span>
                          </Button>
                          {offlineCliTestResult && (
                            <div
                              className={cn(
                                'flex min-w-0 items-center gap-1.5 text-xs',
                                offlineCliTestResult.ok
                                  ? 'text-[var(--status-active-text)]'
                                  : 'text-[var(--danger)]'
                              )}
                            >
                              {offlineCliTestResult.ok ? (
                                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                              ) : (
                                <XCircle className="h-3.5 w-3.5 shrink-0" />
                              )}
                              <span className="break-all">{offlineCliTestResult.message}</span>
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </SettingsGroup>
                )}

                <SettingsGroup title="知识库增强">
                  <div className="flex items-center justify-between gap-4">
                    <div>
                      <div className="text-[13px] font-medium text-[var(--text-primary)]">
                        知识库自动生成语义标签
                      </div>
                      <div className="mt-0.5 text-xs text-[var(--text-secondary)]">
                        导入或编辑文档后在后台生成口语问法与同义词，跨行业提升召回
                      </div>
                    </div>
                    <Switch
                      aria-label="知识库自动生成语义标签"
                      checked={settings.autoEnrichKnowledgeIndex}
                      onCheckedChange={(checked) =>
                        void onUpdateSettings({ autoEnrichKnowledgeIndex: checked })
                      }
                    />
                  </div>
                </SettingsGroup>
              </section>
            )}

            {activeSection === 'asr' && (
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
            )}

            {activeSection === 'mic' && (
              <MicDeviceSelectorCard
                selectedDeviceId={settings.micDeviceId}
                onSelectDevice={(micDeviceId) => onUpdateSettings({ micDeviceId })}
              />
            )}

            {activeSection === 'voiceprint' && (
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
            )}

            {activeSection === 'trigger' && (
              <TriggerPolicySettingsCard
                settings={settings}
                onUpdateSettings={onUpdateSettings}
              />
            )}

            {activeSection === 'shortcuts' && (
              <ShortcutsSettingsCard
                settings={settings}
                desktopWindowState={desktopWindowState}
                onUpdateSettings={onUpdateSettings}
              />
            )}

            {activeSection === 'appearance' && (
              <section className="space-y-5">
                <SettingsPageHeader title="外观" description="界面主题、窗口隐私与悬浮模式透明度" />

                <SettingsGroup
                  title="主题与缩放"
                  bodyClassName="divide-y divide-[var(--border-subtle)]"
                >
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

                  <div className="py-3.5 last:pb-0">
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
                </SettingsGroup>

                <SettingsGroup
                  title="窗口与悬浮"
                  bodyClassName="divide-y divide-[var(--border-subtle)]"
                >
                  <div className="flex items-center justify-between gap-4 py-3.5 first:pt-0">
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
                </SettingsGroup>
              </section>
            )}
          </div>
        </main>
      </div>
    </div>
  )
}
