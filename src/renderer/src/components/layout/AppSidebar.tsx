import type { ComponentType } from 'react'
import {
  BookOpen,
  EyeOff,
  FileText,
  Mic,
  Pin,
  Settings
} from 'lucide-react'
import type { AppSettings, NavSection } from '@shared/domain'
import { cn } from '@renderer/lib/cn'
import { Switch } from '@renderer/components/ui/switch'

interface AppSidebarProps {
  activeNav: NavSection
  settings: AppSettings
  onSelectNav: (nav: NavSection) => void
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
  settings,
  onSelectNav,
  onToggleContentProtection,
  onToggleAlwaysOnTop
}: AppSidebarProps): React.JSX.Element {
  return (
    <aside className="flex h-full w-52 shrink-0 flex-col border-r border-[var(--border-subtle)] bg-[var(--bg-sidebar)]">
      <div className="px-4 py-5">
        <div className="text-sm font-semibold tracking-tight text-[var(--text-primary)]">
          Interview Assist
        </div>
        <div className="mt-0.5 text-[11px] text-[var(--text-muted)]">本地实时面试辅助</div>
      </div>

      <nav className="flex-1 space-y-1 px-2.5" aria-label="主导航">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon
          const isActive = activeNav === item.id
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectNav(item.id)}
              className={cn(
                'flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors cursor-pointer',
                isActive
                  ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]'
              )}
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span>{item.label}</span>
            </button>
          )
        })}
      </nav>

      <div className="space-y-2.5 border-t border-[var(--border-subtle)] px-3.5 py-3.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs text-[var(--text-secondary)]">
            <EyeOff className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
            <span>防共享屏幕隐身</span>
          </div>
          <Switch
            aria-label="防共享屏幕隐身"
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
