import { useTranslation } from 'react-i18next'

import { useMoney } from 'src/centre/useMoney'
import { StatusBadge } from 'src/components/StatusBadge'

import { cardBadges } from './myBookings.badges'
import { Badges } from './MyBookingsView.styles'

import type { MyBookingSummaryDto } from 'src/api/model'

export const BookingBadges = ({ booking }: { booking: Pick<MyBookingSummaryDto, 'status' | 'payment' | 'fee'> }) => {
  const { t } = useTranslation()
  const money = useMoney()
  return (
    <Badges>
      {cardBadges(booking).map(({ tone, key, minor }) => (
        <StatusBadge key={key} tone={tone}>
          {t(key, minor === undefined ? {} : { price: money(minor) })}
        </StatusBadge>
      ))}
    </Badges>
  )
}
