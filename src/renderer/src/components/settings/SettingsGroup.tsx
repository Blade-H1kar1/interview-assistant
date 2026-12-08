import * as React from 'react'
import { cn } from '@renderer/lib/cn'

interface SettingsPageHeaderProps {
  title: string
  description?: string
  action?: React.ReactNode
}

export function SettingsPageHeader({
  title,
  description,
  action
}: SettingsPageHeaderProps): React.JSX.Element {
  return (
    <header className="flex items-start justify-between gap-3 border-b border-[var(--border-subtle)] pb-4">
      <div className="min-w-0">
        <h2 className="text-[15px] font-semibold tracking-tight text-[var(--text-primary)]">
          {title}
        </h2>
        {description && (
          <p className="mt-1 text-xs text-[var(--text-secondary)]">{description}</p>
        )}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </header>
  )
}

interface SettingsGroupProps {
  title: string
  description?: string
  meta?: React.ReactNode
  children: React.ReactNode
  className?: string
  bodyClassName?: string
}

export function SettingsGroup({
  title,
  description,
  meta,
  children,
  className,
  bodyClassName
}: SettingsGroupProps): React.JSX.Element {
  return (
    <div
      className={cn(
        'space-y-3 border-t border-[var(--border-subtle)] pt-5 first-of-type:border-t-0 first-of-type:pt-0',
        className
      )}
    >
      <div className="flex items-baseline justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-xs font-semibold text-[var(--text-primary)]">{title}</h3>
          {description && (
            <p className="mt-0.5 text-xs text-[var(--text-secondary)]">{description}</p>
          )}
        </div>
        {meta && <div className="shrink-0 text-[11px] text-[var(--text-muted)]">{meta}</div>}
      </div>
      <div className={bodyClassName}>{children}</div>
    </div>
  )
}
