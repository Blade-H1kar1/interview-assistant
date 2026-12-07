import * as React from 'react'
import { Activity, Check, ChevronDown, Mic, RefreshCw, Square, Volume2 } from 'lucide-react'
import {
  listAudioInputDevices,
  runAudioSelfCheck,
  type AudioInputDeviceOption,
  type AudioLevels,
  type AudioSelfCheckChannelResult,
  type AudioSelfCheckResult
} from '@renderer/lib/audio-capture'
import { Badge } from '@renderer/components/ui/badge'
import { Button } from '@renderer/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@renderer/components/ui/popover'
import { cn } from '@renderer/lib/cn'

interface MicDeviceSelectorCardProps {
  selectedDeviceId: string
  onSelectDevice: (deviceId: string) => Promise<void>
}

function renderChannelStatusBadge(result?: AudioSelfCheckChannelResult): React.JSX.Element | null {
  if (!result) return null
  if (result.status === 'detected') {
    return <Badge tone="active">{result.message}</Badge>
  }
  if (result.status === 'error') {
    return <Badge tone="danger">采集异常</Badge>
  }
  return <Badge tone="neutral">{result.message}</Badge>
}

export function MicDeviceSelectorCard({
  selectedDeviceId,
  onSelectDevice
}: MicDeviceSelectorCardProps): React.JSX.Element {
  const [devices, setDevices] = React.useState<AudioInputDeviceOption[]>([])
  const [open, setOpen] = React.useState(false)
  const [loading, setLoading] = React.useState(false)
  const [selfChecking, setSelfChecking] = React.useState(false)
  const [selfCheckLevels, setSelfCheckLevels] = React.useState<AudioLevels>({ system: 0, mic: 0 })
  const [selfCheckResult, setSelfCheckResult] = React.useState<AudioSelfCheckResult | null>(null)
  const selfCheckAbortRef = React.useRef<AbortController | null>(null)

  React.useEffect(() => {
    return () => {
      selfCheckAbortRef.current?.abort()
    }
  }, [])

  async function handleToggleSelfCheck(): Promise<void> {
    if (selfChecking) {
      selfCheckAbortRef.current?.abort()
      return
    }
    const controller = new AbortController()
    selfCheckAbortRef.current = controller
    setSelfChecking(true)
    setSelfCheckResult(null)
    setSelfCheckLevels({ system: 0, mic: 0 })
    try {
      const result = await runAudioSelfCheck({
        captureMode: 'dual',
        micDeviceId: selectedDeviceId,
        durationMs: 3000,
        signal: controller.signal,
        onLevel: setSelfCheckLevels
      })
      setSelfCheckResult(result)
    } finally {
      if (selfCheckAbortRef.current === controller) {
        selfCheckAbortRef.current = null
      }
      setSelfChecking(false)
      setSelfCheckLevels({ system: 0, mic: 0 })
    }
  }

  const loadDevices = React.useCallback(async (requestPermission: boolean) => {
    setLoading(true)
    try {
      const list = await listAudioInputDevices(requestPermission)
      setDevices(list)
    } finally {
      setLoading(false)
    }
  }, [])

  React.useEffect(() => {
    void loadDevices(false)
    const mediaDevices = navigator.mediaDevices
    if (!mediaDevices?.addEventListener) return
    const onDeviceChange = (): void => {
      void loadDevices(false)
    }
    mediaDevices.addEventListener('devicechange', onDeviceChange)
    return () => {
      mediaDevices.removeEventListener('devicechange', onDeviceChange)
    }
  }, [loadDevices])

  const selectedDevice = devices.find((d) => d.deviceId === selectedDeviceId)
  const currentLabel = !selectedDeviceId
    ? '跟随系统默认麦克风'
    : selectedDevice
      ? selectedDevice.label
      : '已保存设备（当前未连接，自动回退默认）'

  async function handleSelect(deviceId: string): Promise<void> {
    setOpen(false)
    if (deviceId !== selectedDeviceId) {
      await onSelectDevice(deviceId)
    }
  }

  function handleOpenChange(nextOpen: boolean): void {
    setOpen(nextOpen)
    if (nextOpen) {
      void loadDevices(true)
    }
  }

  return (
    <section>
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-[14px] font-semibold text-[var(--text-primary)]">麦克风</h2>
          <p className="mt-1 text-xs text-[var(--text-secondary)]">
            选择采集「我」通道或单麦模式使用的输入设备，切换后即时生效
          </p>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={loading}
          onClick={() => void loadDevices(true)}
          title="重新扫描麦克风设备"
        >
          <RefreshCw className={cn('h-3.5 w-3.5', loading && 'animate-spin')} />
          <span>刷新设备</span>
        </Button>
      </div>

      <div className="mt-4">
        <Popover open={open} onOpenChange={handleOpenChange}>
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label="选择麦克风输入设备"
              className="flex h-8 w-full items-center justify-between gap-2 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2.5 text-left text-[13px] text-[var(--text-primary)] transition-colors duration-[120ms] hover:border-[var(--border-strong)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/60 cursor-pointer"
            >
              <span className="flex min-w-0 items-center gap-2">
                <Mic className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                <span className="truncate">{currentLabel}</span>
              </span>
              <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
            </button>
          </PopoverTrigger>

          <PopoverContent align="start" className="w-[var(--radix-popover-trigger-width)] p-1.5">
            <div className="max-h-56 space-y-0.5 overflow-y-auto">
              <button
                type="button"
                onClick={() => void handleSelect('')}
                className={cn(
                  'flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-2 text-left text-xs transition-colors duration-[120ms] cursor-pointer',
                  selectedDeviceId === ''
                    ? 'bg-[var(--accent-soft)] font-medium text-[var(--accent)]'
                    : 'text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]'
                )}
              >
                <span className="truncate">跟随系统默认麦克风</span>
                {selectedDeviceId === '' && <Check className="h-3.5 w-3.5 shrink-0" />}
              </button>

              {devices.map((device) => (
                <button
                  key={device.deviceId}
                  type="button"
                  onClick={() => void handleSelect(device.deviceId)}
                  className={cn(
                    'flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-2 text-left text-xs transition-colors duration-[120ms] cursor-pointer',
                    selectedDeviceId === device.deviceId
                      ? 'bg-[var(--accent-soft)] font-medium text-[var(--accent)]'
                      : 'text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]'
                  )}
                >
                  <span className="truncate">{device.label}</span>
                  {selectedDeviceId === device.deviceId && (
                    <Check className="h-3.5 w-3.5 shrink-0" />
                  )}
                </button>
              ))}

              {devices.length === 0 && (
                <div className="px-2.5 py-2 text-[11px] text-[var(--text-muted)]">
                  未检测到其他独立麦克风设备，点击「刷新设备」重新扫描
                </div>
              )}
            </div>
          </PopoverContent>
        </Popover>
      </div>
      {/* Dual-channel Audio Self-Check */}
      <div className="mt-4 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3.5">
        <div className="flex items-center justify-between gap-3">
          <div>
            <div className="text-xs font-medium text-[var(--text-primary)]">双通道音频自检</div>
            <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
              仅在本地检测 3 秒，不连接云端语音识别，用于确认系统音频与麦克风均有输入
            </p>
          </div>
          <Button
            type="button"
            variant={selfChecking ? 'danger' : 'secondary'}
            size="sm"
            onClick={() => void handleToggleSelfCheck()}
            className="shrink-0"
          >
            {selfChecking ? (
              <Square className="h-3 w-3" />
            ) : (
              <Activity className="h-3.5 w-3.5" />
            )}
            <span>{selfChecking ? '停止自检' : '一键自检'}</span>
          </Button>
        </div>

        <div className="mt-3 space-y-2.5">
          {(
            [
              {
                key: 'system',
                label: '系统音频（面试官）',
                level: selfCheckLevels.system,
                result: selfCheckResult?.system
              },
              {
                key: 'mic',
                label: '麦克风（我）',
                level: selfCheckLevels.mic,
                result: selfCheckResult?.mic
              }
            ] as const
          ).map((item) => (
            <div key={item.key} className="space-y-1">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="inline-flex items-center gap-1.5 text-[var(--text-secondary)]">
                  {item.key === 'system' ? (
                    <Volume2 className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                  ) : (
                    <Mic className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                  )}
                  <span>{item.label}</span>
                </span>
                <div className="flex items-center gap-2">
                  {selfChecking && (
                    <span className="font-mono text-[11px] tabular-nums text-[var(--text-muted)]">
                      {Math.round(item.level * 100)}%
                    </span>
                  )}
                  {renderChannelStatusBadge(item.result)}
                </div>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-surface-hover)]">
                <div
                  className={cn(
                    'h-full rounded-full transition-all duration-[120ms]',
                    item.key === 'system' ? 'bg-[var(--accent)]' : 'bg-[var(--status-active-text)]'
                  )}
                  style={{ width: `${Math.round(item.level * 100)}%` }}
                />
              </div>
              {item.result?.status === 'error' && (
                <p className="text-[11px] text-[var(--danger)]">{item.result.message}</p>
              )}
            </div>
          ))}
        </div>
      </div>
    </section>
  )
}
