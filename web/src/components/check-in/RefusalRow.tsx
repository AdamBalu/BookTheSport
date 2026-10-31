import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { StatusBadge } from 'src/components/StatusBadge'

import { FlatRow } from './CheckInPanel.styles'

import type { BookingStatus, CheckInViewDto } from 'src/api/model'

const KEY_OF: Partial<Record<BookingStatus, { key: string; tone: 'neutral' | 'danger' }>> = {
  completed: { key: 'completed', tone: 'neutral' },
  cancelled: { key: 'cancelled', tone: 'neutral' },
  no_show: { key: 'noShow', tone: 'danger' },
  expired: { key: 'expired', tone: 'neutral' },
  held: { key: 'held', tone: 'neutral' },
}

// G-K8: a booking that can no longer be checked in, one note and no action.
export const RefusalRow = ({ view }: { view: CheckInViewDto }) => {
  const { t } = useTranslation()
  const refusal = KEY_OF[view.status] ?? KEY_OF.completed
  if (!refusal) return null
  return (
    <FlatRow>
      <StatusBadge tone={refusal.tone}>{t(`checkIn.refusal.${refusal.key}.badge`)}</StatusBadge>
      <Typography variant="subtitle1" className="grow">
        {t(`checkIn.refusal.${refusal.key}.text`)}
      </Typography>
    </FlatRow>
  )
}
