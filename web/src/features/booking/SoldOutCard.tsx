import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAuth } from 'react-oidc-context'
import { useLocation, useNavigate } from 'react-router'
import { useSnackbar } from 'notistack'
import { Button, Typography } from '@mui/material'

import { PROFILE_COMPLETE_ROUTE } from 'src/app/routes'
import { useAuthActions } from 'src/auth/useAuthActions'
import { AlertIcon, BellIcon, CheckIcon } from 'src/components/icons/icons'
import { Notice } from 'src/components/Notice'
import { PillChip } from 'src/components/PillChip.styles'
import { apiErrorCode, errorMessageKey } from 'src/utils/apiError'
import { weekdayIndex } from 'src/utils/bookingFormat'

import { useWatchActions } from './booking.queries'
import { PanelCard } from './BookingView.styles'
import { Parts, Watching, WatchRow } from './DayStates.styles'
import { restorePath } from './useSelectionCheckout'

import type { WatchDto, WatchPart } from 'src/api/model'

const PARTS: WatchPart[] = ['all_day', 'afternoon', 'evening']

type SoldOutCardProps = { activityId: string; date: string; watch: WatchDto | null }

// screen-booking-full-day: the day is full; "Hlídat uvolnění" for the whole day, the afternoon or the evening (BKG-16,
// G8). Watching is the success-tinted state with "Zrušit hlídání"; a guest signs in first. v1 sends no e-mail yet, so
// the card promises none (orchestrator note): it only says the time is not held.
export const SoldOutCard = ({ activityId, date, watch }: SoldOutCardProps) => {
  const { t } = useTranslation()
  const auth = useAuth()
  const navigate = useNavigate()
  const { pathname, search } = useLocation()
  const { signIn } = useAuthActions()
  const { enqueueSnackbar } = useSnackbar()
  const { save, stop } = useWatchActions()
  const [part, setPart] = useState<WatchPart>(watch?.part ?? 'all_day')
  const guest = !auth.isLoading && !auth.isAuthenticated
  const weekday = String(weekdayIndex(date))
  const chosen = watch?.part ?? part
  const limited = apiErrorCode(save.error) === 'WATCH_LIMIT_REACHED'
  const back = restorePath(pathname, search)

  const refused = (error: unknown) => {
    if (apiErrorCode(error) === 'PROFILE_NOT_FOUND')
      void navigate(`${PROFILE_COMPLETE_ROUTE}?${new URLSearchParams({ returnTo: back }).toString()}`)
    else if (apiErrorCode(error) !== 'WATCH_LIMIT_REACHED')
      enqueueSnackbar(t(errorMessageKey(error, 'common.error.retryLater')), { variant: 'error' })
  }
  const watchPart = (next: WatchPart) => {
    save.mutate({ activityId, date, part: next }, { onError: refused })
  }
  const choose = (next: WatchPart) => {
    setPart(next)
    if (watch && next !== watch.part) watchPart(next)
  }

  return (
    <PanelCard component="section">
      <Typography variant="h2">{t(`booking.soldOut.${weekday}`)}</Typography>
      <Typography variant="caption" component="p">
        {guest ? t('booking.watch.signInNote') : watch ? t('booking.watch.note') : t('booking.watch.pick')}
      </Typography>
      <WatchRow>
        {watch ? (
          <Watching role="status">
            <CheckIcon />
            {t(`booking.watch.watching.${watch.part}`, { day: t(`booking.dayAccusative.${weekday}`) })}
          </Watching>
        ) : (
          <Button
            startIcon={<BellIcon />}
            disabled={save.isPending}
            onClick={() => {
              if (guest)
                signIn(back).catch(() => {
                  enqueueSnackbar(t('auth.signInUnavailable'), { variant: 'error' })
                })
              else watchPart(part)
            }}
          >
            {guest ? t('booking.watch.signIn') : t('booking.watch.action')}
          </Button>
        )}
        <Parts role="group" aria-label={t('booking.watch.parts')}>
          {PARTS.map((value) => (
            <PillChip
              key={value}
              onSurface
              aria-pressed={chosen === value}
              disabled={save.isPending}
              onClick={() => {
                choose(value)
              }}
            >
              {t(`booking.watch.part.${value}`)}
            </PillChip>
          ))}
        </Parts>
      </WatchRow>
      {watch && (
        <div>
          <Button
            variant="text"
            disabled={stop.isPending}
            onClick={() => {
              stop.mutate(watch.id, { onError: refused })
            }}
          >
            {t('booking.watch.stop')}
          </Button>
        </div>
      )}
      {limited && (
        <Notice tone="caution" role="alert">
          <AlertIcon />
          <span>{t('errors.WATCH_LIMIT_REACHED')}</span>
        </Notice>
      )}
    </PanelCard>
  )
}
