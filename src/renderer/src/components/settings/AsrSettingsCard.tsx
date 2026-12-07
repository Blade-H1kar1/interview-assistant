import * as React from 'react'
import { CheckCircle2, KeyRound, Loader2, Plug, XCircle } from 'lucide-react'
import {
  isLlmConfigReady,
  type AsrConfigSummary,
  type AsrConnectionTestResult,
  type AsrProviderType,
  type DashscopeAsrModel,
  type LlmConfigSummary,
  type TranscriptPolishLevel,
  type UpdateAsrConfigInput
} from '@shared/domain'
import { Badge } from '@renderer/components/ui/badge'
import { Button } from '@renderer/components/ui/button'
import { Input } from '@renderer/components/ui/input'
import { Textarea } from '@renderer/components/ui/textarea'
import { cn } from '@renderer/lib/cn'
import { formatSecretMask } from '@renderer/lib/format'

const TRANSCRIPT_POLISH_OPTIONS: Array<{
  value: TranscriptPolishLevel
  label: string
  description: string
}> = [
  {
    value: 'off',
    label: '关闭',
    description: '准确输出你所说的内容'
  },
  {
    value: 'standard',
    label: '标准',
    description: '改善语法和句子流畅性'
  },
  {
    value: 'advanced',
    label: '高级',
    description: '改写成简洁的草稿'
  }
]

interface AsrSettingsCardProps {
  asrConfig: AsrConfigSummary
  llmConfig: LlmConfigSummary
  transcriptPolishLevel: TranscriptPolishLevel
  onUpdateTranscriptPolishLevel: (level: TranscriptPolishLevel) => Promise<void>
  onUpdateAsrConfig: (input: UpdateAsrConfigInput) => Promise<AsrConfigSummary>
  onTestAsrConnection: (override?: UpdateAsrConfigInput) => Promise<AsrConnectionTestResult>
}

function parseHotwordsText(raw: string): string[] {
  return Array.from(
    new Set(
      raw
        .split(/[\n,，]+/)
        .map((item) => item.trim())
        .filter(Boolean)
    )
  )
}

export function AsrSettingsCard({
  asrConfig,
  llmConfig,
  transcriptPolishLevel,
  onUpdateTranscriptPolishLevel,
  onUpdateAsrConfig,
  onTestAsrConnection
}: AsrSettingsCardProps): React.JSX.Element {
  const [provider, setProvider] = React.useState<AsrProviderType>(asrConfig.provider)
  const [tencentAppId, setTencentAppId] = React.useState(asrConfig.tencent.appId)
  const [tencentSecretId, setTencentSecretId] = React.useState(asrConfig.tencent.secretId)
  const [tencentSecretKeyInput, setTencentSecretKeyInput] = React.useState('')
  const [tencentEngineModel, setTencentEngineModel] = React.useState(
    asrConfig.tencent.engineModelType
  )
  const [dashscopeModel, setDashscopeModel] = React.useState<DashscopeAsrModel>(
    asrConfig.dashscope.model
  )
  const [dashscopeApiKeyInput, setDashscopeApiKeyInput] = React.useState('')
  const [dashscopeVocabId, setDashscopeVocabId] = React.useState(asrConfig.dashscope.vocabularyId)
  const [hotwordsText, setHotwordsText] = React.useState(asrConfig.hotwords.join('\n'))

  const [saving, setSaving] = React.useState(false)
  const [savedNotice, setSavedNotice] = React.useState(false)
  const [testing, setTesting] = React.useState(false)
  const [testResult, setTestResult] = React.useState<AsrConnectionTestResult | null>(null)

  React.useEffect(() => {
    setProvider(asrConfig.provider)
    setTencentAppId(asrConfig.tencent.appId)
    setTencentSecretId(asrConfig.tencent.secretId)
    setTencentEngineModel(asrConfig.tencent.engineModelType)
    setDashscopeModel(asrConfig.dashscope.model)
    setDashscopeVocabId(asrConfig.dashscope.vocabularyId)
    setHotwordsText(asrConfig.hotwords.join('\n'))
  }, [asrConfig])

  function buildPayload(): UpdateAsrConfigInput {
    return {
      provider,
      tencent: {
        appId: tencentAppId,
        secretId: tencentSecretId,
        engineModelType: tencentEngineModel,
        ...(tencentSecretKeyInput.trim() ? { secretKey: tencentSecretKeyInput.trim() } : {})
      },
      dashscope: {
        model: dashscopeModel,
        vocabularyId: dashscopeVocabId,
        ...(dashscopeApiKeyInput.trim() ? { apiKey: dashscopeApiKeyInput.trim() } : {})
      },
      hotwords: parseHotwordsText(hotwordsText)
    }
  }

  async function handleSave(event: React.FormEvent): Promise<void> {
    event.preventDefault()
    setSaving(true)
    setSavedNotice(false)
    try {
      await onUpdateAsrConfig(buildPayload())
      setTencentSecretKeyInput('')
      setDashscopeApiKeyInput('')
      setSavedNotice(true)
      setTestResult(null)
    } finally {
      setSaving(false)
    }
  }

  async function handleClearCurrentSecret(): Promise<void> {
    setSaving(true)
    try {
      if (provider === 'tencent') {
        await onUpdateAsrConfig({ tencent: { secretKey: '' } })
        setTencentSecretKeyInput('')
      } else {
        await onUpdateAsrConfig({ dashscope: { apiKey: '' } })
        setDashscopeApiKeyInput('')
      }
      setTestResult(null)
    } finally {
      setSaving(false)
    }
  }

  async function handleTest(): Promise<void> {
    setTesting(true)
    setTestResult(null)
    try {
      const result = await onTestAsrConnection(buildPayload())
      setTestResult(result)
    } finally {
      setTesting(false)
    }
  }

  const currentHasSecret =
    provider === 'tencent' ? asrConfig.tencent.hasSecretKey : asrConfig.dashscope.hasApiKey
  const currentMask =
    provider === 'tencent' ? asrConfig.tencent.secretKeyMask : asrConfig.dashscope.apiKeyMask

  return (
    <section>
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-[14px] font-semibold text-[var(--text-primary)]">语音识别</h2>
          <p className="mt-1 text-xs text-[var(--text-secondary)]">
            支持腾讯云与阿里云百炼实时语音识别
          </p>
        </div>
        {currentHasSecret ? (
          <Badge tone="active" className="shrink-0 whitespace-nowrap font-mono">
            <span className="h-1.5 w-1.5 rounded-full bg-[var(--status-active-text)]" />
            <span>已保存 {formatSecretMask(currentMask)}</span>
          </Badge>
        ) : (
          <Badge tone="neutral" className="shrink-0 whitespace-nowrap">
            未保存
          </Badge>
        )}
      </div>

      <form onSubmit={handleSave} className="mt-5 space-y-4">
        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={() => {
              setProvider('tencent')
              setSavedNotice(false)
              setTestResult(null)
            }}
            className={cn(
              'flex h-9 items-center justify-center rounded-md border px-3 text-xs font-medium transition-colors duration-[120ms] cursor-pointer',
              provider === 'tencent'
                ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--text-primary)]'
                : 'border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'
            )}
          >
            腾讯云实时语音识别
          </button>

          <button
            type="button"
            onClick={() => {
              setProvider('dashscope')
              setSavedNotice(false)
              setTestResult(null)
            }}
            className={cn(
              'flex h-9 items-center justify-center rounded-md border px-3 text-xs font-medium transition-colors duration-[120ms] cursor-pointer',
              provider === 'dashscope'
                ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--text-primary)]'
                : 'border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'
            )}
          >
            阿里云百炼 DashScope
          </button>
        </div>

        {provider === 'tencent' ? (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1.5 block text-xs font-medium text-[var(--text-primary)]">
                  AppID
                </label>
                <Input
                  value={tencentAppId}
                  onChange={(e) => {
                    setTencentAppId(e.target.value)
                    setSavedNotice(false)
                  }}
                  placeholder="例如：1250000000"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-medium text-[var(--text-primary)]">
                  引擎模型
                </label>
                <Input
                  value={tencentEngineModel}
                  onChange={(e) => {
                    setTencentEngineModel(e.target.value)
                    setSavedNotice(false)
                  }}
                  placeholder="16k_zh"
                />
              </div>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-[var(--text-primary)]">
                SecretId
              </label>
              <Input
                value={tencentSecretId}
                onChange={(e) => {
                  setTencentSecretId(e.target.value)
                  setSavedNotice(false)
                }}
                placeholder="输入腾讯云 SecretId"
              />
            </div>

            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <label className="text-xs font-medium text-[var(--text-primary)]">SecretKey</label>
                {asrConfig.tencent.hasSecretKey && (
                  <button
                    type="button"
                    onClick={() => void handleClearCurrentSecret()}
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
                  value={tencentSecretKeyInput}
                  onChange={(e) => {
                    setTencentSecretKeyInput(e.target.value)
                    setSavedNotice(false)
                  }}
                  placeholder={asrConfig.tencent.hasSecretKey ? '留空则保持不变' : '输入 SecretKey'}
                />
              </div>
              <p className="mt-1.5 text-xs text-[var(--text-muted)]">密钥加密存储在本机</p>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1.5 block text-xs font-medium text-[var(--text-primary)]">
                  实时识别模型
                </label>
                <Input
                  value={dashscopeModel}
                  onChange={(e) => {
                    setDashscopeModel(e.target.value)
                    setSavedNotice(false)
                  }}
                  placeholder="qwen-audio-3.1-asr-flash-streaming"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium text-[var(--text-primary)]">
                  百炼热词表 ID
                </label>
                <Input
                  value={dashscopeVocabId}
                  onChange={(e) => {
                    setDashscopeVocabId(e.target.value)
                    setSavedNotice(false)
                  }}
                  placeholder="可选，填写百炼热词表 ID"
                />
              </div>
            </div>

            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <label className="text-xs font-medium text-[var(--text-primary)]">API Key</label>
                {asrConfig.dashscope.hasApiKey && (
                  <button
                    type="button"
                    onClick={() => void handleClearCurrentSecret()}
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
                  value={dashscopeApiKeyInput}
                  onChange={(e) => {
                    setDashscopeApiKeyInput(e.target.value)
                    setSavedNotice(false)
                  }}
                  placeholder={asrConfig.dashscope.hasApiKey ? '留空则保持不变' : '输入 API Key'}
                />
              </div>
              <p className="mt-1.5 text-xs text-[var(--text-muted)]">密钥加密存储在本机</p>
            </div>
          </div>
        )}

        <div>
          <label className="mb-1.5 block text-xs font-medium text-[var(--text-primary)]">
            热词表
          </label>
          <Textarea
            rows={3}
            value={hotwordsText}
            onChange={(e) => {
              setHotwordsText(e.target.value)
              setSavedNotice(false)
            }}
            placeholder={'每行一个热词，例如：\nKubernetes\n微服务架构'}
            className="text-xs"
          />
          <p className="mt-1.5 text-xs text-[var(--text-muted)]">
            {provider === 'tencent'
              ? '每行或逗号分隔，识别时自动生效'
              : '阿里云百炼需填写上方热词表 ID 后生效'}
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="flex items-center gap-2">
            <Button type="submit" variant="primary" size="sm" disabled={saving}>
              {saving ? '保存中…' : '保存配置'}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={testing}
              onClick={() => void handleTest()}
            >
              {testing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Plug className="h-3.5 w-3.5" />
              )}
              <span>测试连接</span>
            </Button>
          </div>

          {savedNotice && <span className="text-xs text-[var(--status-active-text)]">已保存</span>}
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

      {/* AI Transcript Polish Level (Dual & Single-Mic) */}
      <div className="mt-6 border-t border-[var(--border-subtle)] pt-5">
        <div className="flex items-center justify-between gap-2">
          <div>
            <div className="text-[13px] font-medium text-[var(--text-primary)]">AI 文本精修</div>
            <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
              单麦模式与双路模式通用，对「面试官」与「我」的转写片段异步润色并结合热词表纠错
            </p>
          </div>
        </div>

        <div
          role="radiogroup"
          aria-label="AI 文本精修"
          className="mt-3 grid grid-cols-3 gap-2"
        >
          {TRANSCRIPT_POLISH_OPTIONS.map((option) => {
            const active = transcriptPolishLevel === option.value
            return (
              <button
                key={option.value}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => void onUpdateTranscriptPolishLevel(option.value)}
                className={cn(
                  'flex flex-col items-start rounded-lg border px-3 py-2.5 text-left transition-colors duration-[120ms] cursor-pointer',
                  active
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-subtle)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-surface-hover)]'
                )}
              >
                <span
                  className={cn(
                    'text-xs font-medium',
                    active ? 'text-[var(--accent)]' : 'text-[var(--text-primary)]'
                  )}
                >
                  {option.label}
                </span>
                <span className="mt-1 text-[11px] leading-snug text-[var(--text-secondary)]">
                  {option.description}
                </span>
              </button>
            )
          })}
        </div>

        {transcriptPolishLevel !== 'off' && !isLlmConfigReady(llmConfig) && (
          <p className="mt-2 text-xs text-[var(--text-muted)]">
            开启精修需先在上方「大模型」区域完成模型与 API Key 配置，未配置时将自动保留识别原文
          </p>
        )}
      </div>
    </section>
  )
}
