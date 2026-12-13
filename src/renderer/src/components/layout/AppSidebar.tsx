import type { ComponentType } from 'react'
import {
  AudioLines,
  BookOpen,
  FileText,
  FlaskConical,
  Mic,
  PanelLeft,
  Settings
} from 'lucide-react'
import type { NavSection } from '@shared/domain'
import { cn } from '@renderer/lib/cn'
import { SimpleTooltip } from '@renderer/components/ui/tooltip'
import { Button } from '@renderer/components/ui/button'

interface AppSidebarProps {
  onLab?: () => void
  activeNav: NavSection
  collapsed: boolean
  onSelectNav: (nav: NavSection) => void
  onToggleCollapse: () => void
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
  onLab,
  activeNav,
  collapsed,
  onSelectNav,
  onToggleCollapse
}: AppSidebarProps): React.JSX.Element {
  const lab = typeof __REPLAY_LAB__ !== 'undefined' && __REPLAY_LAB__ && onLab && (
    <SimpleTooltip label="测试工作台" side="right">
      <Button
        variant="ghost"
        size={collapsed ? 'icon' : 'md'}
        type="button"
        aria-label="测试工作台"
        onClick={onLab}
        className={cn(
          'flex h-8 items-center gap-2.5 rounded-md text-[13px] font-medium text-text-secondary hover:bg-surface-hover hover:text-text-primary cursor-pointer',
          collapsed ? 'w-8 justify-center' : 'w-full justify-start px-2.5'
        )}
      >
        <FlaskConical className="h-4 w-4" />
        {!collapsed && '测试工作台'}
      </Button>
    </SimpleTooltip>
  )
  if (collapsed) {
    return (
      <aside
        aria-label="主导航栏（已收起）"
        className="flex h-full w-12 shrink-0 flex-col items-center bg-[var(--bg-sidebar)] py-2.5"
      >
        <SimpleTooltip label="面试助手" side="right">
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
          {lab}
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
            <div className="truncate text-[13.5px] font-semibold leading-tight tracking-tight text-[var(--text-primary)]">
              面试助手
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
        {lab}
      </nav>
    </aside>
  )
}
