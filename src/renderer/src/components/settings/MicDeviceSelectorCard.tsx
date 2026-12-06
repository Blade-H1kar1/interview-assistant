import * as React from 'react'
import { Check, ChevronDown, Mic, RefreshCw } from 'lucide-react'
import {
  listAudioInputDevices,
  type AudioInputDeviceOption
} from '@renderer/lib/audio-capture'
import { Button } from '@renderer/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@renderer/components/ui/popover'
import { cn } from '@renderer/lib/cn'

interface MicDeviceSelectorCardProps {
  selectedDeviceId: string
  onSelectDevice: (deviceId: string) => Promise<void>
}

export function MicDeviceSelectorCard({
  selectedDeviceId,
  onSelectDevice
}: MicDeviceSelectorCardProps): React.JSX.Element {
  const [devices, setDevices] = React.useState<AudioInputDeviceOption[]>([])
  const [open, setOpen] = React.useState(false)
  const [loading, setLoading] = React.useState(false)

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
      : '已保存设备（当前未连接，将自动回退系统默认）'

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
    <section className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-[13px] font-semibold text-[var(--text-primary)]">麦克风输入设备</h2>
          <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
            选择采集「我」通道或单麦模式使用的麦克风，切换后即时生效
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
              className="flex h-8 w-full items-center justify-between gap-2 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2.5 text-left text-xs text-[var(--text-primary)] transition-colors duration-150 hover:border-[var(--border-strong)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/60 cursor-pointer"
            >
              <span className="flex min-w-0 items-center gap-2">
                <Mic className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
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
                  'flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-2 text-left text-xs transition-colors cursor-pointer',
                  selectedDeviceId === ''
                    ? 'bg-[var(--accent-soft)] font-medium text-[var(--accent)]'
                    : 'text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]'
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
                    'flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-2 text-left text-xs transition-colors cursor-pointer',
                    selectedDeviceId === device.deviceId
                      ? 'bg-[var(--accent-soft)] font-medium text-[var(--accent)]'
                      : 'text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]'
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
                  未检测到其他独立麦克风设备，点击「刷新设备」可重新扫描
                </div>
              )}
            </div>
          </PopoverContent>
        </Popover>
      </div>
    </section>
  )
}
