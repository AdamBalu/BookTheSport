import { useTranslation } from 'react-i18next'
import { Button, Typography } from '@mui/material'

import { useMoney } from 'src/centre/useMoney'
import { AlertIcon } from 'src/components/icons/icons'
import { Notice } from 'src/components/Notice'
import { StateView } from 'src/components/StateView'
import { weekdayIndex } from 'src/utils/bookingFormat'
import { formatLocalDate } from 'src/utils/localTime'

import { PanelCard } from './BookingView.styles'
import { NoticeCard } from './DayStates.styles'

import type { BookingBlockDto } from 'src/api/model'

// G12 above the grid: why this customer cannot book online now (debt BKG-13, repeat late cancels BKG-7).
export const BlockedCard = ({ blocked }: { blocked: BookingBlockDto }) => {
  const { t } = useTranslation()
  const money = useMoney()
  return (
    <Notice tone="caution" role="status">
      <AlertIcon />
      <span>
        {blocked.reason === 'debt'
          ? t('booking.blocked.debt', { amount: money(blocked.owedMinor ?? 0) })
          : blocked.reason === 'limit'
            ? t('booking.blocked.limit', { count: blocked.strikes ?? 0 })
            : t('booking.blocked.other')}
      </span>
    </Notice>
  )
}

// G4: a closed day, calm, in both modes.
export const ClosedCard = ({ date }: { date: string }) => {
  const { t, i18n } = useTranslation()
  return (
    <NoticeCard component="section">
      <Typography variant="h2">
        {t(`booking.closed.title.${String(weekdayIndex(date))}`, { date: formatLocalDate(date, i18n.language) })}
      </Typography>
      <Typography variant="caption" component="p">
        {t('booking.closed.body')}
      </Typography>
    </NoticeCard>
  )
}

// G36: an open day with nothing free for that many courts at once; "Zkusit 1 kurt" sets the count to 1.
export const NothingForCountCard = ({ count, onTryOne }: { count: number; onTryOne: () => void }) => {
  const { t } = useTranslation()
  return (
    <NoticeCard component="section">
      <Typography variant="h2" component="h2">
        {t('booking.nothingForCount', { count })}
      </Typography>
      <Button variant="text" onClick={onTryOne}>
        {t('booking.tryOne')}
      </Button>
    </NoticeCard>
  )
}

// G9: the day did not load; "Načíst znovu" asks again.
export const DayErrorCard = ({ onRetry }: { onRetry: () => void }) => {
  const { t } = useTranslation()
  return (
    <PanelCard>
      <StateView
        inline
        tone="warning"
        icon={<AlertIcon />}
        title={t('booking.dayError')}
        message={t('common.error.retryLater')}
        action={<Button onClick={onRetry}>{t('common.action.reload')}</Button>}
      />
    </PanelCard>
  )
}
