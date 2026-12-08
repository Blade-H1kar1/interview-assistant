import * as React from 'react'
import {
  Check,
  Copy,
  KeyRound,
  Mic,
  RefreshCw,
  Smartphone,
  Unplug,
  Wifi
} from 'lucide-react'
import type { PhoneMicStatus } from '@shared/domain'
import { Badge } from '@renderer/components/ui/badge'
import { Button } from '@renderer/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle
} from '@renderer/components/ui/dialog'
import { cn } from '@renderer/lib/cn'

interface PhoneMicDialogProps {
  open: boolean
  status: PhoneMicStatus
  onOpenChange: (open: boolean) => void
  onSelectAddress: (address: string) => Promise<void>
  onRefreshNetworks: () => Promise<void>
  onResetToken: () => Promise<void>
  onDisconnectClient: () => Promise<void>
}

function renderStatusBadge(status: PhoneMicStatus): React.JSX.Element {
  if (status.state === 'error') {
    return <Badge tone="danger">启动失败</Badge>
  }
  if (status.state === 'streaming') {
    return (
      <Badge tone="active">
        <span className="h-1.5 w-1.5 rounded-full bg-current animate-pulse" />
        <span>收音中</span>
      </Badge>
    )
  }
  if (status.state === 'muted') {
    return <Badge tone="neutral">已静音</Badge>
  }
  if (status.state === 'connected') {
    return <Badge tone="accent">已连接</Badge>
  }
  return <Badge tone="neutral">等待扫码</Badge>
}

export function PhoneMicDialog({
  open,
  status,
  onOpenChange,
  onSelectAddress,
  onRefreshNetworks,
  onResetToken,
  onDisconnectClient
}: PhoneMicDialogProps): React.JSX.Element {
  const [copied, setCopied] = React.useState(false)
  const [refreshing, setRefreshing] = React.useState(false)
  const [resetting, setResetting] = React.useState(false)
  const [disconnecting, setDisconnecting] = React.useState(false)

  async function handleCopyUrl(): Promise<void> {
    if (!status.connectUrl) return
    try {
      await navigator.clipboard.writeText(status.connectUrl)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1800)
    } catch {
      // Clipboard may be unavailable in restricted contexts
    }
  }

  async function handleRefreshNetworks(): Promise<void> {
    setRefreshing(true)
    try {
      await onRefreshNetworks()
    } finally {
      setRefreshing(false)
    }
  }

  async function handleResetToken(): Promise<void> {
    setResetting(true)
    try {
      await onResetToken()
    } finally {
      setResetting(false)
    }
  }

  async function handleDisconnectClient(): Promise<void> {
    setDisconnecting(true)
    try {
      await onDisconnectClient()
    } finally {
      setDisconnecting(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[460px] space-y-4">
        <div className="pr-8">
          <div className="flex items-center gap-2">
            <Smartphone className="h-4 w-4 text-[var(--accent)]" />
            <DialogTitle>手机扫码收音</DialogTitle>
            {renderStatusBadge(status)}
          </div>
          <DialogDescription>
            用手机作为无线麦克风接入当前电脑，支持双路模式、单麦模式、音频自检与声纹模板录制
          </DialogDescription>
        </div>

        {status.state === 'error' && status.errorMessage && (
          <div
            role="alert"
            className="rounded-md bg-[var(--danger-soft)] px-3 py-2 text-xs text-[var(--danger)]"
          >
            {status.errorMessage}
          </div>
        )}

        {/* QR Code + LAN URL */}
        <div className="flex flex-col items-center gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-4">
          {status.qrCodeDataUrl ? (
            <img
              src={status.qrCodeDataUrl}
              alt="手机麦克风配对二维码"
              className="h-44 w-44 rounded-md border border-[var(--border-subtle)]"
            />
          ) : (
            <div className="flex h-44 w-44 items-center justify-center rounded-md border border-dashed border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 text-center text-xs text-[var(--text-muted)]">
              {status.state === 'error' ? '服务未就绪' : '正在生成二维码…'}
            </div>
          )}

          {status.connectUrl && (
            <div className="flex w-full items-center gap-2">
              <div className="min-w-0 flex-1 truncate rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-[11px] text-[var(--text-secondary)]">
                {status.connectUrl}
              </div>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => void handleCopyUrl()}
                className="shrink-0"
              >
                {copied ? (
                  <Check className="h-3.5 w-3.5 text-[var(--status-active-text)]" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
                <span>{copied ? '已复制' : '复制'}</span>
              </Button>
            </div>
          )}

          {/* LAN Interface Selector + Port Info */}
          <div className="w-full space-y-2 border-t border-[var(--border-subtle)] pt-2.5">
            {status.availableAddresses.length > 1 && (
              <div className="flex items-start justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)]">
                    <Wifi className="h-3 w-3" />
                    <span>局域网地址</span>
                  </span>
                  {status.availableAddresses.map((option) => {
                    const active = option.address === status.selectedAddress
                    return (
                      <button
                        key={option.address}
                        type="button"
                        onClick={() => void onSelectAddress(option.address)}
                        title={option.interfaceName}
                        className={cn(
                          'rounded-md border px-2 py-0.5 font-mono text-[11px] tabular-nums transition-colors duration-[120ms] cursor-pointer',
                          active
                            ? 'border-[var(--accent)] bg-[var(--accent-soft)] font-medium text-[var(--accent)]'
                            : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'
                        )}
                      >
                        {option.address}
                      </button>
                    )
                  })}
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  disabled={refreshing}
                  aria-label="刷新局域网地址"
                  title="刷新局域网地址"
                  onClick={() => void handleRefreshNetworks()}
                  className="h-6 w-6 shrink-0"
                >
                  <RefreshCw className={cn('h-3 w-3', refreshing && 'animate-spin')} />
                </Button>
              </div>
            )}

            <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--text-muted)]">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 tabular-nums">
                {status.port !== null && <span>端口 {status.port}</span>}
                {status.portFallbackUsed && <span>默认端口被占用，已自动切换备用端口</span>}
              </div>
              {status.availableAddresses.length <= 1 && (
                <button
                  type="button"
                  disabled={refreshing}
                  onClick={() => void handleRefreshNetworks()}
                  className="inline-flex items-center gap-1 text-[11px] text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)] disabled:opacity-45 cursor-pointer"
                >
                  <RefreshCw className={cn('h-3 w-3', refreshing && 'animate-spin')} />
                  <span>刷新网卡</span>
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Connected Phone Status */}
        {status.clientConnected && (
          <div className="space-y-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2 text-xs">
                <Mic className="h-3.5 w-3.5 shrink-0 text-[var(--status-active-text)]" />
                <span className="truncate font-medium text-[var(--text-primary)]">
                  {status.clientLabel || '已连接手机'}
                </span>
              </div>
              <Button
                type="button"
                variant="ghost-danger"
                size="sm"
                disabled={disconnecting}
                onClick={() => void handleDisconnectClient()}
                className="h-6 px-2 text-[11px]"
              >
                <Unplug className="h-3 w-3" />
                <span>断开手机</span>
              </Button>
            </div>
            <div className="flex items-center gap-2">
              <div className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-[var(--bg-surface-hover)]">
                <div
                  className="h-full rounded-full bg-[var(--status-active-text)] transition-all duration-[120ms]"
                  style={{ width: `${Math.round(status.level * 100)}%` }}
                />
              </div>
              <span className="w-8 text-right font-mono text-[11px] tabular-nums text-[var(--text-muted)]">
                {Math.round(status.level * 100)}%
              </span>
            </div>
          </div>
        )}

        {/* Concise Instructions */}
        <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
          请确保手机与电脑连接同一 Wi-Fi，使用手机系统相机或浏览器扫码；首次打开若提示证书风险，点击「继续访问」即可，收藏为书签后下次免扫码。
        </p>

        {/* Footer */}
        <div className="flex items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-3">
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={resetting}
              onClick={() => void handleResetToken()}
            >
              <KeyRound className="h-3.5 w-3.5" />
              <span>{resetting ? '重置中…' : '重置配对码'}</span>
            </Button>
            <span className="text-[11px] text-[var(--text-muted)]">旧书签将失效</span>
          </div>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => onOpenChange(false)}
          >
            关闭
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
