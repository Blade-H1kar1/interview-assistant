import type { ComponentType } from 'react'
import {
  AudioLines,
  BookOpen,
  EyeOff,
  FileText,
  Mic,
  PanelLeft,
  Pin,
  Settings
} from 'lucide-react'
import type { AppSettings, NavSection } from '@shared/domain'
import { cn } from '@renderer/lib/cn'
import { Switch } from '@renderer/components/ui/switch'
import { SimpleTooltip } from '@renderer/components/ui/tooltip'

interface AppSidebarProps {
  activeNav: NavSection
  collapsed: boolean
  settings: AppSettings
  onSelectNav: (nav: NavSection) => void
  onToggleCollapse: () => void
  onToggleContentProtection: (enabled: boolean) => void
  onToggleAlwaysOnTop: (enabled: boolean) => void
}

const NAV_ITEMS: Array<{
  id: NavSection
  label: string
  icon: ComponentType<{ className?: string }>
}> = [
  { id: 'interviews', label: '面试', icon: Mic },
  { id: 'resumes', label: '简历', icon: FileText },
  { id: 'knowledgeBases', label: '知识库', icon: BookOpen },
  { id: 'settings', label: '设置', icon: Settings }
]

export function AppSidebar({
  activeNav,
  collapsed,
  settings,
  onSelectNav,
  onToggleCollapse,
  onToggleContentProtection,
  onToggleAlwaysOnTop
}: AppSidebarProps): React.JSX.Element {
  if (collapsed) {
    return (
      <aside
        aria-label="主导航栏（已收起）"
        className="flex h-full w-12 shrink-0 flex-col items-center bg-[var(--bg-sidebar)] py-2.5"
      >
        <SimpleTooltip label="Interview Assist" side="right">
          <div className="mb-3 flex h-7 w-7 items-center justify-center rounded-md bg-[var(--accent-soft)] text-[var(--accent)]">
            <AudioLines className="h-3.5 w-3.5" />
          </div>
        </SimpleTooltip>

        <nav className="flex flex-1 flex-col items-center gap-1" aria-label="主导航">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon
            const isActive = activeNav === item.id
            return (
              <SimpleTooltip key={item.id} label={item.label} side="right">
                <button
                  type="button"
                  aria-label={item.label}
                  onClick={() => onSelectNav(item.id)}
                  className={cn(
                    'flex h-8 w-8 items-center justify-center rounded-md transition-colors duration-[120ms] cursor-pointer',
                    isActive
                      ? 'bg-[var(--bg-surface-hover)] text-[var(--text-primary)]'
                      : 'text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]'
                  )}
                >
                  <Icon
                    className={cn(
                      'h-4 w-4',
                      isActive ? 'text-[var(--accent)]' : 'text-current'
                    )}
                  />
                </button>
              </SimpleTooltip>
            )
          })}
        </nav>

        <div className="flex flex-col items-center gap-1 pt-2">
          <SimpleTooltip label="展开侧栏" shortcut="Ctrl + [" side="right">
            <button
              type="button"
              aria-label="展开侧栏"
              onClick={onToggleCollapse}
              className="flex h-7 w-7 items-center justify-center rounded-md text-[var(--text-muted)] transition-colors duration-[120ms] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <PanelLeft className="h-3.5 w-3.5" />
            </button>
          </SimpleTooltip>

          <SimpleTooltip
            label={settings.contentProtectionEnabled ? '共享屏幕隐身：已开启' : '共享屏幕隐身：已关闭'}
            side="right"
          >
            <button
              type="button"
              aria-label="共享屏幕隐身"
              aria-pressed={settings.contentProtectionEnabled}
              onClick={() => onToggleContentProtection(!settings.contentProtectionEnabled)}
              className={cn(
                'flex h-7 w-7 items-center justify-center rounded-md transition-colors duration-[120ms] cursor-pointer',
                settings.contentProtectionEnabled
                  ? 'bg-[var(--bg-surface-hover)] text-[var(--status-active-text)]'
                  : 'text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]'
              )}
            >
              <EyeOff className="h-3.5 w-3.5" />
            </button>
          </SimpleTooltip>

          <SimpleTooltip
            label={settings.alwaysOnTop ? '窗口置顶：已开启' : '窗口置顶：已关闭'}
            side="right"
          >
            <button
              type="button"
              aria-label="窗口置顶"
              aria-pressed={settings.alwaysOnTop}
              onClick={() => onToggleAlwaysOnTop(!settings.alwaysOnTop)}
              className={cn(
                'flex h-7 w-7 items-center justify-center rounded-md transition-colors duration-[120ms] cursor-pointer',
                settings.alwaysOnTop
                  ? 'bg-[var(--bg-surface-hover)] text-[var(--accent)]'
                  : 'text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]'
              )}
            >
              <Pin className="h-3.5 w-3.5" />
            </button>
          </SimpleTooltip>
        </div>
      </aside>
    )
  }

  return (
    <aside
      aria-label="主导航栏"
      className="flex h-full w-52 shrink-0 flex-col bg-[var(--bg-sidebar)]"
    >
      <div className="flex h-12 items-center justify-between gap-2 px-3 pt-1">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-[var(--accent-soft)] text-[var(--accent)]">
            <AudioLines className="h-3.5 w-3.5" />
          </div>
          <div className="min-w-0">
            <div className="truncate text-[13px] font-semibold leading-tight tracking-tight text-[var(--text-primary)]">
              Interview Assist
            </div>
            <div className="mt-0.5 truncate text-[11px] leading-none text-[var(--text-muted)]">
              实时面试辅助
            </div>
          </div>
        </div>

        <SimpleTooltip label="收起侧栏" shortcut="Ctrl + [" side="bottom">
          <button
            type="button"
            aria-label="收起侧栏"
            onClick={onToggleCollapse}
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[var(--text-muted)] transition-colors duration-[120ms] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <PanelLeft className="h-3.5 w-3.5" />
          </button>
        </SimpleTooltip>
      </div>

      <nav className="flex-1 space-y-0.5 px-2.5 pt-2" aria-label="主导航">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon
          const isActive = activeNav === item.id
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectNav(item.id)}
              className={cn(
                'flex h-8 w-full items-center gap-2.5 rounded-md px-2.5 text-[13px] font-medium transition-colors duration-[120ms] cursor-pointer',
                isActive
                  ? 'bg-[var(--bg-surface-hover)] text-[var(--text-primary)]'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]'
              )}
            >
              <Icon
                className={cn(
                  'h-4 w-4 shrink-0',
                  isActive ? 'text-[var(--accent)]' : 'text-[var(--text-muted)]'
                )}
              />
              <span>{item.label}</span>
            </button>
          )
        })}
      </nav>

      <div className="space-y-2.5 px-3.5 py-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs text-[var(--text-secondary)]">
            <EyeOff className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
            <span>共享屏幕隐身</span>
          </div>
          <Switch
            aria-label="共享屏幕隐身"
            checked={settings.contentProtectionEnabled}
            onCheckedChange={onToggleContentProtection}
          />
        </div>

        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs text-[var(--text-secondary)]">
            <Pin className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
            <span>窗口置顶</span>
          </div>
          <Switch
            aria-label="窗口置顶"
            checked={settings.alwaysOnTop}
            onCheckedChange={onToggleAlwaysOnTop}
          />
        </div>
      </div>
    </aside>
  )
}
