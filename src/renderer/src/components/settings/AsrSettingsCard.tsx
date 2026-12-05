import * as React from 'react'
import { CheckCircle2, KeyRound, Loader2, Mic, Plug, XCircle } from 'lucide-react'
import type {
  AsrConfigSummary,
  AsrConnectionTestResult,
  AsrProviderType,
  DashscopeAsrModel,
  UpdateAsrConfigInput
} from '@shared/domain'
import { Badge } from '@renderer/components/ui/badge'
import { Button } from '@renderer/components/ui/button'
import { Input } from '@renderer/components/ui/input'
import { Textarea } from '@renderer/components/ui/textarea'
import { cn } from '@renderer/lib/cn'

interface AsrSettingsCardProps {
  asrConfig: AsrConfigSummary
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
    <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-[var(--text-primary)]">
            实时语音识别配置（ASR）
          </h2>
          <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
            支持腾讯云实时语音识别与阿里云百炼 DashScope 实时语音识别自由切换，密钥本地加密存储。
          </p>
        </div>
        {currentHasSecret ? (
          <Badge tone="active">已配置密钥 {currentMask}</Badge>
        ) : (
          <Badge tone="neutral">未配置密钥</Badge>
        )}
      </div>

      <form onSubmit={handleSave} className="mt-4 space-y-3.5">
        <div className="grid grid-cols-2 gap-3">
          <button
            type="button"
            onClick={() => {
              setProvider('tencent')
              setSavedNotice(false)
              setTestResult(null)
            }}
            className={cn(
              'flex items-center gap-2.5 rounded-lg border px-3.5 py-2.5 text-left transition-colors cursor-pointer',
              provider === 'tencent'
                ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                : 'border-[var(--border-subtle)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-subtle)]'
            )}
          >
            <Mic className="h-4 w-4 shrink-0 text-[var(--accent)]" />
            <div>
              <div className="text-xs font-medium text-[var(--text-primary)]">
                腾讯云实时语音识别
              </div>
              <div className="text-[11px] text-[var(--text-secondary)]">
                支持自定义专业热词表直传
              </div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => {
              setProvider('dashscope')
              setSavedNotice(false)
              setTestResult(null)
            }}
            className={cn(
              'flex items-center gap-2.5 rounded-lg border px-3.5 py-2.5 text-left transition-colors cursor-pointer',
              provider === 'dashscope'
                ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                : 'border-[var(--border-subtle)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-subtle)]'
            )}
          >
            <Mic className="h-4 w-4 shrink-0 text-[var(--accent)]" />
            <div>
              <div className="text-xs font-medium text-[var(--text-primary)]">
                阿里云百炼 DashScope
              </div>
              <div className="text-[11px] text-[var(--text-secondary)]">
                Paraformer / Fun-ASR Realtime
              </div>
            </div>
          </button>
        </div>

        {provider === 'tencent' ? (
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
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
                <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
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
              <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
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
              <div className="mb-1 flex items-center justify-between">
                <label className="text-xs font-medium text-[var(--text-secondary)]">
                  SecretKey（仅主进程解密使用，不回传明文）
                </label>
                {asrConfig.tencent.hasSecretKey && (
                  <button
                    type="button"
                    onClick={() => void handleClearCurrentSecret()}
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
                  value={tencentSecretKeyInput}
                  onChange={(e) => {
                    setTencentSecretKeyInput(e.target.value)
                    setSavedNotice(false)
                  }}
                  placeholder={
                    asrConfig.tencent.hasSecretKey
                      ? `已加密保存（${asrConfig.tencent.secretKeyMask}），留空则保持不变`
                      : '输入腾讯云 SecretKey'
                  }
                />
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                  实时识别模型
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {(['paraformer-realtime-v2', 'fun-asr-realtime'] as const).map((modelOpt) => (
                    <button
                      key={modelOpt}
                      type="button"
                      onClick={() => {
                        setDashscopeModel(modelOpt)
                        setSavedNotice(false)
                      }}
                      className={cn(
                        'rounded-lg border px-2.5 py-2 text-center text-[11px] font-medium transition-colors cursor-pointer',
                        dashscopeModel === modelOpt
                          ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                          : 'border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-secondary)]'
                      )}
                    >
                      {modelOpt === 'paraformer-realtime-v2' ? 'Paraformer v2' : 'Fun-ASR'}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                  百炼热词表 ID（可选）
                </label>
                <Input
                  value={dashscopeVocabId}
                  onChange={(e) => {
                    setDashscopeVocabId(e.target.value)
                    setSavedNotice(false)
                  }}
                  placeholder="可选 vocabulary_id"
                />
              </div>
            </div>

            <div>
              <div className="mb-1 flex items-center justify-between">
                <label className="text-xs font-medium text-[var(--text-secondary)]">
                  DashScope API Key（仅主进程解密使用，不回传明文）
                </label>
                {asrConfig.dashscope.hasApiKey && (
                  <button
                    type="button"
                    onClick={() => void handleClearCurrentSecret()}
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
                  value={dashscopeApiKeyInput}
                  onChange={(e) => {
                    setDashscopeApiKeyInput(e.target.value)
                    setSavedNotice(false)
                  }}
                  placeholder={
                    asrConfig.dashscope.hasApiKey
                      ? `已加密保存（${asrConfig.dashscope.apiKeyMask}），留空则保持不变`
                      : '输入阿里云百炼 DashScope API Key'
                  }
                />
              </div>
            </div>
          </div>
        )}

        <div>
          <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
            {provider === 'tencent'
              ? '自定义专业热词表（每行或逗号分隔，直传腾讯云 hotword_list）'
              : '自定义专业热词表（已保存；阿里云百炼需通过上方「百炼热词表 ID」生效）'}
          </label>
          <Textarea
            rows={3}
            value={hotwordsText}
            onChange={(e) => {
              setHotwordsText(e.target.value)
              setSavedNotice(false)
            }}
            placeholder={'例如：\nKubernetes\nTypeScript\nRedis\n分布式锁'}
            className="text-xs"
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="flex items-center gap-2">
            <Button type="submit" variant="primary" size="sm" disabled={saving}>
              {saving ? '保存中…' : '保存语音识别配置'}
            </Button>
            <Button
              type="button"
              variant="secondary"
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
  )
}
