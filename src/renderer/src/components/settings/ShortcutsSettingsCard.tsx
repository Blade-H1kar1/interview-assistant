import * as React from 'react'
import { Keyboard, RotateCcw, X } from 'lucide-react'
import {
  DEFAULT_GLOBAL_SHORTCUTS,
  type AppSettings,
  type DesktopWindowState,
  type GlobalShortcuts,
  type ShortcutAction
} from '@shared/domain'
import { Button } from '@renderer/components/ui/button'
import { cn } from '@renderer/lib/cn'

interface ShortcutsSettingsCardProps {
  settings: AppSettings
  desktopWindowState: DesktopWindowState
  onUpdateSettings: (patch: Partial<AppSettings>) => Promise<void>
}

const SHORTCUT_ITEMS: Array<{
  action: ShortcutAction
  label: string
  description: string
}> = [
  {
    action: 'quickAnswer',
    label: '快速作答',
    description: '随时抓取当前未答转写片段发起大模型解答'
  },
  {
    action: 'toggleFloating',
    label: '切换悬浮模式',
    description: '在完整主窗口与无边框悬浮模式间无缝互切'
  },
  {
    action: 'toggleStealth',
    label: '老板键（一键隐身 / 唤出）',
    description: '在本机屏幕上彻底隐藏或恢复当前活跃窗口，不中断监听'
  },
  {
    action: 'screenshotQa',
    label: '截屏提问',
    description: '触发屏幕截图提问（将在下一阶段接入图像识别）'
  }
]

const MODIFIER_KEYS = new Set(['Control', 'Shift', 'Alt', 'Meta'])

function formatKeyEventToAccelerator(event: React.KeyboardEvent): string | null {
  if (MODIFIER_KEYS.has(event.key)) {
    return null
  }

  const parts: string[] = []
  if (event.ctrlKey) parts.push('Ctrl')
  if (event.altKey) parts.push('Alt')
  if (event.shiftKey) parts.push('Shift')
  if (event.metaKey) parts.push('Super')

  // Require at least one modifier key for global shortcuts to avoid hijacking normal typing
  if (parts.length === 0) {
    return null
  }

  let mainKey = ''
  if (/^Key[A-Z]$/.test(event.code)) {
    mainKey = event.code.slice(3)
  } else if (/^Digit[0-9]$/.test(event.code)) {
    mainKey = event.code.slice(5)
  } else if (/^F([1-9]|1[0-2])$/.test(event.key)) {
    mainKey = event.key
  } else if (event.code === 'Space') {
    mainKey = 'Space'
  } else if (event.key === 'ArrowUp') {
    mainKey = 'Up'
  } else if (event.key === 'ArrowDown') {
    mainKey = 'Down'
  } else if (event.key === 'ArrowLeft') {
    mainKey = 'Left'
  } else if (event.key === 'ArrowRight') {
    mainKey = 'Right'
  } else if (event.key.length === 1) {
    mainKey = event.key.toUpperCase()
  }

  if (!mainKey) {
    return null
  }

  parts.push(mainKey)
  return parts.join('+')
}

export function ShortcutsSettingsCard({
  settings,
  desktopWindowState,
  onUpdateSettings
}: ShortcutsSettingsCardProps): React.JSX.Element {
  const [recordingAction, setRecordingAction] = React.useState<ShortcutAction | null>(null)
  const [localError, setLocalError] = React.useState<string | null>(null)

  async function saveShortcuts(next: GlobalShortcuts): Promise<void> {
    setLocalError(null)
    await onUpdateSettings({ shortcuts: next })
  }

  function handleKeyDown(action: ShortcutAction, event: React.KeyboardEvent<HTMLButtonElement>): void {
    if (recordingAction !== action) return
    event.preventDefault()
    event.stopPropagation()

    if (event.key === 'Escape') {
      setRecordingAction(null)
      setLocalError(null)
      return
    }

    const accelerator = formatKeyEventToAccelerator(event)
    if (!accelerator) {
      if (!MODIFIER_KEYS.has(event.key)) {
        setLocalError('全局快捷键需包含修饰键（如 Alt / Ctrl / Shift）+ 主键')
      }
      return
    }

    const duplicate = (Object.entries(settings.shortcuts) as Array<[ShortcutAction, string]>).find(
      ([otherAction, value]) =>
        otherAction !== action && value.trim().toLowerCase() === accelerator.toLowerCase()
    )
    if (duplicate) {
      setLocalError(`快捷键 ${accelerator} 已被其他操作使用，请选择不同组合键`)
      return
    }

    setRecordingAction(null)
    void saveShortcuts({
      ...settings.shortcuts,
      [action]: accelerator
    })
  }

  return (
    <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-1.5 text-sm font-semibold text-[var(--text-primary)]">
            <Keyboard className="h-4 w-4 text-[var(--accent)]" />
            <span>全局快捷键</span>
          </h2>
          <p className="mt-1 text-xs text-[var(--text-secondary)]">
            即使客户端处于后台或悬浮模式也能随时触发；点击按键框后直接按下组合键即可修改并即时生效。
          </p>
        </div>

        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() => {
            setRecordingAction(null)
            void saveShortcuts({ ...DEFAULT_GLOBAL_SHORTCUTS })
          }}
        >
          <RotateCcw className="h-3.5 w-3.5" />
          <span>恢复默认</span>
        </Button>
      </div>

      {localError && (
        <div className="mt-3 rounded-lg bg-[var(--danger-soft)] px-3 py-2 text-xs text-[var(--danger)]">
          {localError}
        </div>
      )}

      <div className="mt-4 divide-y divide-[var(--border-subtle)]">
        {SHORTCUT_ITEMS.map((item) => {
          const currentValue = settings.shortcuts[item.action]
          const isRecording = recordingAction === item.action
          const hostError = desktopWindowState.shortcutErrors[item.action]

          return (
            <div key={item.action} className="py-3 first:pt-0 last:pb-0">
              <div className="flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <div className="text-sm font-medium text-[var(--text-primary)]">{item.label}</div>
                  <div className="mt-0.5 text-xs text-[var(--text-secondary)]">
                    {item.description}
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setLocalError(null)
                      setRecordingAction(isRecording ? null : item.action)
                    }}
                    onBlur={() => {
                      if (isRecording) setRecordingAction(null)
                    }}
                    onKeyDown={(e) => handleKeyDown(item.action, e)}
                    aria-label={`${item.label}快捷键`}
                    className={cn(
                      'min-w-[126px] rounded-lg border px-3 py-1.5 text-center font-mono text-xs transition-colors cursor-pointer',
                      isRecording
                        ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-primary)] hover:border-[var(--accent)]'
                    )}
                  >
                    {isRecording ? '请按下组合键…' : currentValue || '未设置'}
                  </button>

                  {currentValue && (
                    <button
                      type="button"
                      title="清除该快捷键"
                      aria-label={`清除${item.label}快捷键`}
                      onClick={() =>
                        void saveShortcuts({
                          ...settings.shortcuts,
                          [item.action]: ''
                        })
                      }
                      className="inline-flex h-7 w-7 items-center justify-center rounded-md text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)] cursor-pointer"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {hostError && (
                <div className="mt-1.5 text-[11px] text-[var(--danger)]">{hostError}</div>
              )}
            </div>
          )
        })}
      </div>
    </section>
  )
}
