import * as React from 'react'
import { ANSWER_QUALITY_TIER_LABEL, type AnswerQualityTier } from '@shared/domain'
import { cn } from '@renderer/lib/cn'

const QUALITY_TIER_BADGE_CLASS: Record<AnswerQualityTier, string> = {
  perfect: 'bg-[var(--status-active-bg)] text-[var(--status-active-text)]',
  flawed: 'bg-[var(--accent-soft)] text-[var(--accent)]',
  rough: 'bg-[var(--bg-subtle)] text-[var(--text-secondary)]'
}

interface QualityTierBadgeProps {
  tier: AnswerQualityTier
  size?: 'xs' | 'sm'
  className?: string
}

export function QualityTierBadge({
  tier,
  size = 'sm',
  className
}: QualityTierBadgeProps): React.JSX.Element {
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center rounded-full font-medium whitespace-nowrap',
        size === 'xs' ? 'px-1.5 py-0.5 text-[10px]' : 'px-2.5 py-0.5 text-[11px]',
        QUALITY_TIER_BADGE_CLASS[tier],
        className
      )}
    >
      {ANSWER_QUALITY_TIER_LABEL[tier]}
    </span>
  )
}
