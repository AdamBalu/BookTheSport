import { useTranslation } from 'react-i18next'

import { useCentre, useCentreModules } from 'src/centre/useCentre'
import { useMoney } from 'src/centre/useMoney'
import { addDays, centreToday, formatLocalDate, formatMinute } from 'src/utils/localTime'

import type { CustomerHitDto } from 'src/api/model'

export const MAX_HIT_BADGES = 3

export type HitBadge = { key: string; tone: 'danger' | 'pending' | 'neutral' | 'accent'; label: string }

// A search hit, or a list row (no next booking).
type BadgeSource = Pick<CustomerHitDto, 'standing' | 'owedMinor' | 'groups'> &
  Partial<Pick<CustomerHitDto, 'nextBooking'>>

// A customer's badges in the §11 priority: block, BKG-7 limit, debt, next booking, groups.
export const useHitBadges = () => {
  const { t, i18n } = useTranslation()
  const money = useMoney()
  const { timezone } = useCentre()
  const { reservations } = useCentreModules()
  const today = centreToday(timezone)

  return (hit: BadgeSource): HitBadge[] => {
    const badges: HitBadge[] = []
    if (hit.standing === 'blocked')
      badges.push({
        key: 'blocked',
        tone: 'danger',
        label: t(reservations ? 'customers.badge.blocked' : 'customers.badge.blockedSales'),
      })
    if (reservations && hit.standing === 'limited')
      badges.push({ key: 'limited', tone: 'pending', label: t('customers.badge.limited') })
    if (hit.owedMinor > 0)
      badges.push({ key: 'debt', tone: 'pending', label: t('customers.badge.debt', { amount: money(hit.owedMinor) }) })
    const next = hit.nextBooking
    if (next) {
      const day =
        next.date === today
          ? t('customers.badge.today')
          : next.date === addDays(today, 1)
            ? t('customers.badge.tomorrow')
            : formatLocalDate(next.date, i18n.language)
      badges.push({
        key: 'next',
        tone: 'neutral',
        label: t('customers.badge.next', { day, time: formatMinute(next.startMinute), resource: next.resourceName }),
      })
    }
    for (const group of hit.groups) {
      badges.push({
        key: group.groupId,
        tone: 'accent',
        label: group.validUntil
          ? t('customers.badge.groupUntil', {
              name: group.name,
              date: formatLocalDate(group.validUntil, i18n.language, true),
            })
          : group.name,
      })
    }
    return badges
  }
}
