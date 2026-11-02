import { useTranslation } from 'react-i18next'

import { useMoney } from 'src/centre/useMoney'
import { CheckIcon } from 'src/components/icons/icons'
import { StatusBadge } from 'src/components/StatusBadge'

import { Badges } from './MyBookingsView.styles'

import type { Badge } from './myBookings.badges'

export const BadgeList = ({ badges }: { badges: Badge[] }) => {
  const { t } = useTranslation()
  const money = useMoney()
  const copyOf = ({ minor, values }: Badge) => {
    if (minor !== undefined) return { price: money(minor) }
    return values?.total === undefined
      ? { ...values }
      : { ...values, of: t('myBookings.ofTotal', { count: values.total }) }
  }
  return (
    <Badges>
      {badges.map((badge) => (
        <StatusBadge key={badge.key} tone={badge.tone}>
          {badge.tone === 'done' && <CheckIcon />}
          {t(badge.key, copyOf(badge))}
        </StatusBadge>
      ))}
    </Badges>
  )
}
