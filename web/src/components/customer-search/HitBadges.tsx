import { useTranslation } from 'react-i18next'

import { StatusBadge } from 'src/components/StatusBadge'

import { Badges, OutlinedBadge } from './CustomerSearchField.styles'
import { type HitBadge, MAX_HIT_BADGES } from './useHitBadges'

// At most three badges, the rest collapsed into "+N" (G-Q6); a search row and a list row draw the same strip.
export const HitBadges = ({ badges, className }: { badges: HitBadge[]; className?: string }) => {
  const { t } = useTranslation()
  const shown = badges.slice(0, MAX_HIT_BADGES)
  const hidden = badges.length - shown.length
  if (shown.length === 0) return null
  return (
    <Badges className={className}>
      {shown.map((badge) =>
        badge.tone === 'neutral' ? (
          <OutlinedBadge key={badge.key} tone="neutral">
            {badge.label}
          </OutlinedBadge>
        ) : (
          <StatusBadge key={badge.key} tone={badge.tone}>
            {badge.label}
          </StatusBadge>
        ),
      )}
      {hidden > 0 && (
        <OutlinedBadge tone="neutral" aria-label={t('customers.badge.more', { count: hidden })}>
          {t('customers.badge.moreShort', { count: hidden })}
        </OutlinedBadge>
      )}
    </Badges>
  )
}
