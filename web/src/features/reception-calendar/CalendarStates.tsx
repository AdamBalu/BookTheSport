import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { Typography } from '@mui/material'

import { ADMIN_RESOURCES_ROUTE } from 'src/app/routes'
import { hasStaffRole } from 'src/auth/staffRole'
import { useMe } from 'src/auth/useMe'
import { SecondaryButton } from 'src/components/AppDialog.styles'
import { Button } from 'src/components/Button'
import { AlertIcon, CalendarIcon, ChevronRightIcon } from 'src/components/icons/icons'
import { weekdayIndex } from 'src/utils/bookingFormat'
import { formatLocalDate } from 'src/utils/localTime'

import { StateCard } from './ReceptionCalendarView.styles'

// G-R1: the view did not load; the header and date rows stay, "Zkusit znovu" asks again.
export const CalendarError = ({ retrying, onRetry }: { retrying: boolean; onRetry: () => void }) => {
  const { t } = useTranslation()
  return (
    <StateCard role="alert">
      <AlertIcon />
      <Typography variant="subtitle1">{t('receptionCalendar.error')}</Typography>
      <SecondaryButton size="small" loading={retrying} onClick={onRetry}>
        {t('receptionCalendar.retry')}
      </SecondaryButton>
    </StateCard>
  )
}

type ClosedDayProps = { date: string; activity: string; nextOpen: string | null; onGo: (date: string) => void }

// G-R2: a closed day with nothing on it names the day and the activity; the link jumps to the next open day.
export const ClosedDay = ({ date, activity, nextOpen, onGo }: ClosedDayProps) => {
  const { t, i18n } = useTranslation()
  return (
    <StateCard>
      <CalendarIcon />
      <Typography variant="subtitle1">
        {t(`receptionCalendar.closedDay.${String(weekdayIndex(date))}`, {
          date: formatLocalDate(date, i18n.language),
          activity,
        })}
      </Typography>
      {nextOpen && (
        <Button
          variant="text"
          endIcon={<ChevronRightIcon />}
          onClick={() => {
            onGo(nextOpen)
          }}
        >
          {t(`receptionCalendar.nextOpen.${String(weekdayIndex(nextOpen))}`, {
            date: formatLocalDate(nextOpen, i18n.language),
          })}
        </Button>
      )}
    </StateCard>
  )
}

// G-R2: a centre with no activity yet; the centre admin gets the way to the settings.
export const NoActivity = () => {
  const { t } = useTranslation()
  const staff = useMe().data?.staff ?? null
  return (
    <StateCard>
      <CalendarIcon />
      <Typography variant="subtitle1">{t('receptionCalendar.noActivity')}</Typography>
      {staff && hasStaffRole(staff.role, 'centre_admin') && (
        <Button variant="text" component={Link} to={ADMIN_RESOURCES_ROUTE} endIcon={<ChevronRightIcon />}>
          {t('receptionCalendar.settings')}
        </Button>
      )}
    </StateCard>
  )
}
