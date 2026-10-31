import { useTranslation } from 'react-i18next'

import { useMoney } from 'src/centre/useMoney'
import { CheckIcon } from 'src/components/icons/icons'
import { StatusBadge } from 'src/components/StatusBadge'

import { cardBadges } from './myBookings.badges'
import { Badges } from './MyBookingsView.styles'

import type { MyBookingSummaryDto } from 'src/api/model'

type BookingBadgesProps = { booking: Pick<MyBookingSummaryDto, 'status' | 'payment' | 'fee' | 'endsAt' | 'benefit'> }

export const BookingBadges = ({ booking }: BookingBadgesProps) => {
  const { t } = useTranslation()
  const money = useMoney()
  return (
    <Badges>
      {cardBadges(booking).map(({ tone, key, minor, values }) => (
        <StatusBadge key={key} tone={tone}>
          {tone === 'done' && <CheckIcon />}
          {t(key, minor === undefined ? { ...values } : { price: money(minor) })}
        </StatusBadge>
      ))}
    </Badges>
  )
}
