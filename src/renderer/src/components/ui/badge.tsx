import * as React from 'react'
import { cn } from '@renderer/lib/cn'

export type BadgeTone = 'neutral' | 'active' | 'ended' | 'accent' | 'danger'

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  tone?: BadgeTone
}

const TONE_CLASSES: Record<BadgeTone, string> = {
  neutral: 'bg-[var(--bg-subtle)] text-[var(--text-secondary)] border-[var(--border-subtle)]',
  active: 'bg-[var(--status-active-bg)] text-[var(--status-active-text)] border-transparent',
  ended: 'bg-[var(--status-ended-bg)] text-[var(--status-ended-text)] border-transparent',
  accent: 'bg-[var(--accent-soft)] text-[var(--accent)] border-transparent',
  danger: 'bg-[var(--danger-soft)] text-[var(--danger)] border-transparent'
}

export function Badge({ className, tone = 'neutral', ...props }: BadgeProps): React.JSX.Element {
  return (
    <span
      className={cn(
        'inline-flex h-5 items-center gap-1 rounded-full border px-2 text-[11px] font-medium leading-none tabular-nums',
        TONE_CLASSES[tone],
        className
      )}
      {...props}
    />
  )
}
