import { Moon, Sun } from 'lucide-react'
import type { AppSettings, ThemeMode } from '@shared/domain'
import { Switch } from '@renderer/components/ui/switch'
import { cn } from '@renderer/lib/cn'

interface SettingsViewProps {
  settings: AppSettings
  onUpdateSettings: (patch: Partial<AppSettings>) => Promise<void>
}

export function SettingsView({
  settings,
  onUpdateSettings
}: SettingsViewProps): React.JSX.Element {
  function handleThemeChange(theme: ThemeMode): void {
    if (settings.theme !== theme) {
      void onUpdateSettings({ theme })
    }
  }

  return (
    <div className="flex h-full flex-col overflow-hidden">
      <header className="border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-7 py-5">
        <h1 className="text-lg font-semibold text-[var(--text-primary)]">设置</h1>
        <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
          所有偏好设置自动保存在本机 SQLite，无需登录账号。
        </p>
      </header>

      <main className="flex-1 overflow-y-auto px-7 py-6">
        <div className="mx-auto max-w-2xl space-y-5">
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
