import * as React from 'react'
import { CheckCircle2, ChevronDown, KeyRound, Loader2, Plug, XCircle } from 'lucide-react'
import type {
  LlmConfigSummary,
  LlmConnectionTarget,
  LlmConnectionTestResult,
  LlmOverrideRole,
  LlmRoleConfigSummary,
  UpdateLlmConfigInput
} from '@shared/domain'
import { SettingsGroup } from './SettingsGroup'
import { Badge } from '@renderer/components/ui/badge'
import { Button } from '@renderer/components/ui/button'
import { Input } from '@renderer/components/ui/input'
import { cn } from '@renderer/lib/cn'
import { formatSecretMask } from '@renderer/lib/format'

interface RoleMeta {
  role: LlmOverrideRole
  title: string
  description: string
  modelPlaceholder: string
}

const LLM_ROLE_ITEMS: readonly RoleMeta[] = [
  {
    role: 'vision',
    title: '视觉模型',
    description: '用于 PDF 智能识别与截屏提问',
    modelPlaceholder: '留空默认继承主模型，例如：qwen-vl-max / gpt-4o'
  },
  {
    role: 'offline',
    title: '离线增强模型',
    description: '用于知识库索引增强、热词提取与 PDF 文本整理',
    modelPlaceholder: '留空默认继承主模型，例如：qwen-plus / deepseek-chat'
  },
  {
    role: 'refine',
    title: 'AI 文本精修模型',
    description: '用于实时语音转写的快速纠错与标点精修',
    modelPlaceholder: '留空默认继承主模型，例如：qwen-turbo / gpt-4o-mini'
  }
]

interface PrimaryDraft {
  baseUrl: string
  model: string
  apiKey?: string
}

interface LlmRoleOverrideRowProps {
  meta: RoleMeta
  config: LlmRoleConfigSummary
  primaryDraft: PrimaryDraft
  onUpdateLlmConfig: (input: UpdateLlmConfigInput) => Promise<LlmConfigSummary>
  onTestLlmConnection: (
    override?: UpdateLlmConfigInput,
    target?: LlmConnectionTarget
  ) => Promise<LlmConnectionTestResult>
}

function LlmRoleOverrideRow({
  meta,
  config,
  primaryDraft,
  onUpdateLlmConfig,
  onTestLlmConnection
}: LlmRoleOverrideRowProps): React.JSX.Element {
  const [expanded, setExpanded] = React.useState(false)
  const [baseUrl, setBaseUrl] = React.useState(config.baseUrl)
  const [model, setModel] = React.useState(config.model)
  const [apiKeyInput, setApiKeyInput] = React.useState('')
  const [saving, setSaving] = React.useState(false)
  const [savedNotice, setSavedNotice] = React.useState(false)
  const [testing, setTesting] = React.useState(false)
  const [testResult, setTestResult] = React.useState<LlmConnectionTestResult | null>(null)

  React.useEffect(() => {
    setBaseUrl(config.baseUrl)
    setModel(config.model)
  }, [config.baseUrl, config.model])

  const trimmedModel = config.model.trim()
  const hasOverride = Boolean(trimmedModel || config.baseUrl.trim() || config.hasApiKey)

  async function handleSave(event: React.FormEvent): Promise<void> {
    event.preventDefault()
    setSaving(true)
    setSavedNotice(false)
    try {
      await onUpdateLlmConfig({
        [meta.role]: {
          baseUrl,
          model,
          ...(apiKeyInput.trim() ? { apiKey: apiKeyInput.trim() } : {})
        }
      })
      setApiKeyInput('')
      setSavedNotice(true)
      setTestResult(null)
    } finally {
      setSaving(false)
    }
  }

  async function handleClearApiKey(): Promise<void> {
    setSaving(true)
    try {
      await onUpdateLlmConfig({ [meta.role]: { apiKey: '' } })
      setApiKeyInput('')
      setTestResult(null)
    } finally {
      setSaving(false)
    }
  }

  async function handleTestConnection(): Promise<void> {
    setTesting(true)
    setTestResult(null)
    try {
      const override: UpdateLlmConfigInput = {
        baseUrl: primaryDraft.baseUrl,
        model: primaryDraft.model,
        ...(primaryDraft.apiKey ? { apiKey: primaryDraft.apiKey } : {}),
        [meta.role]: {
          baseUrl,
          model,
          ...(apiKeyInput.trim() ? { apiKey: apiKeyInput.trim() } : {})
        }
      }
      const result = await onTestLlmConnection(override, meta.role)
      setTestResult(result)
    } finally {
      setTesting(false)
    }
  }

  return (
    <div className="py-3 first:pt-0 last:pb-0">
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded((prev) => !prev)}
        className="flex w-full items-center justify-between gap-3 rounded-md py-1 text-left transition-colors duration-[120ms] hover:bg-[var(--bg-surface-hover)] cursor-pointer"
      >
        <div className="min-w-0">
          <div className="text-[13px] font-medium text-[var(--text-primary)]">{meta.title}</div>
          <div className="mt-0.5 text-xs text-[var(--text-secondary)]">{meta.description}</div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {!hasOverride ? (
            <Badge tone="neutral" className="whitespace-nowrap">
              继承主模型
            </Badge>
          ) : (
            <>
              {trimmedModel && (
                <Badge tone="accent" className="max-w-[180px] truncate font-mono">
                  已指定 {trimmedModel}
                </Badge>
              )}
              {config.hasApiKey && (
                <Badge tone="active" className="whitespace-nowrap">
                  独立密钥
                </Badge>
              )}
              {!trimmedModel && !config.hasApiKey && (
                <Badge tone="accent" className="whitespace-nowrap">
                  独立接口
                </Badge>
              )}
            </>
          )}
          <ChevronDown
            className={cn(
              'h-4 w-4 shrink-0 text-[var(--text-muted)] transition-transform duration-[150ms]',
              expanded && 'rotate-180'
            )}
          />
        </div>
      </button>

      {expanded && (
        <form
          onSubmit={handleSave}
          className="mt-3 space-y-3.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3.5"
        >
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
              placeholder={meta.modelPlaceholder}
            />
          </div>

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
              placeholder="留空默认继承主模型"
            />
          </div>

          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <label className="text-xs font-medium text-[var(--text-primary)]">API Key</label>
              {config.hasApiKey && (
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
                placeholder={
                  config.hasApiKey
                    ? `已保存 ${formatSecretMask(config.apiKeyMask)}，留空则保持不变`
                    : '留空默认继承主模型 API Key'
                }
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="flex items-center gap-2">
              <Button type="submit" variant="primary" size="sm" disabled={saving}>
                {saving ? '保存中…' : '保存'}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={testing}
                onClick={() => void handleTestConnection()}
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
      )}
    </div>
  )
}

interface LlmRoleOverrideCardProps {
  llmConfig: LlmConfigSummary
  primaryDraft: PrimaryDraft
  onUpdateLlmConfig: (input: UpdateLlmConfigInput) => Promise<LlmConfigSummary>
  onTestLlmConnection: (
    override?: UpdateLlmConfigInput,
    target?: LlmConnectionTarget
  ) => Promise<LlmConnectionTestResult>
}

export function LlmRoleOverrideCard({
  llmConfig,
  primaryDraft,
  onUpdateLlmConfig,
  onTestLlmConnection
}: LlmRoleOverrideCardProps): React.JSX.Element {
  return (
    <SettingsGroup
      title="场景模型（可选）"
      description="Base URL 与 API Key 留空时默认继承主模型配置，仅填模型名称即可复用同一接口"
      bodyClassName="divide-y divide-[var(--border-subtle)]"
    >
      {LLM_ROLE_ITEMS.map((item) => (
        <LlmRoleOverrideRow
          key={item.role}
          meta={item}
          config={llmConfig[item.role]}
          primaryDraft={primaryDraft}
          onUpdateLlmConfig={onUpdateLlmConfig}
          onTestLlmConnection={onTestLlmConnection}
        />
      ))}
    </SettingsGroup>
  )
}
