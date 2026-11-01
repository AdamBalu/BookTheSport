import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { AlertIcon } from 'src/components/icons/icons'
import { Notice } from 'src/components/Notice'
import { formatBookingWhen } from 'src/utils/bookingFormat'

import { MoneyLine, StrikeCard, Tight } from './FeeDialogParts.styles'

import type { ReactNode } from 'react'
import type { ReceptionBookingDto, StrikePreviewDto } from 'src/api/model'

// "Filip Novotný · Čt 30. 10. · 18:30–19:30 · Kurt 5".
export const BookingLine = ({ booking }: { booking: ReceptionBookingDto }) => {
  const { i18n } = useTranslation()
  const when = formatBookingWhen(booking.date, booking.startMinute, booking.endMinute, i18n.language)
  return (
    <Typography variant="body1" className="tnum">
      {[booking.customer.name, when, booking.resource.name].join(' · ')}
    </Typography>
  )
}

export const FeeRows = ({
  label,
  amount,
  paid,
}: {
  label: string
  amount: ReactNode
  // What was paid, when anything was (G-R21 middle, G-R22 last).
  paid: string | null
}) => {
  const { t } = useTranslation()
  return (
    <Tight>
      <MoneyLine>
        <Typography variant="subtitle1" component="span">
          {label}
        </Typography>
        <Typography variant="subtitle1" component="span" className="tnum">
          {amount}
        </Typography>
      </MoneyLine>
      {paid && (
        <MoneyLine>
          <span className="muted">{t('receptionBooking.panel.paid')}</span>
          <span className="tnum">{paid}</span>
        </MoneyLine>
      )}
    </Tight>
  )
}

// "1. přestupek z 2" and what it counts, or that it reaches the centre's limit (G-R21).
export const StrikeBox = ({ strike, free }: { strike: StrikePreviewDto; free: boolean }) => {
  const { t } = useTranslation()
  if (!strike.ruleOn || !strike.adds) return null
  const caption = () => {
    if (strike.reachesLimit) return t('receptionBooking.strike.reaches')
    return free ? t('receptionBooking.strike.evenFree') : t('receptionBooking.strike.counts')
  }
  return (
    <StrikeCard>
      <Typography variant="subtitle1">
        {t('receptionBooking.strike.count', { strikes: strike.strikesAfter, limit: strike.limitCount })}
      </Typography>
      <Typography variant="caption" component="p">
        {caption()}
      </Typography>
    </StrikeCard>
  )
}

// G-V11: what becomes of the uses, as its own line under the fee (design §13.3).
export const PassUsesLine = ({ returned, kept }: { returned: number; kept: number }) => {
  const { t } = useTranslation()
  if (returned === 0 && kept === 0) return null
  return (
    <>
      {kept > 0 && (
        <Typography variant="caption" component="p">
          {t('holdings.usesKept', { count: kept })}
        </Typography>
      )}
      {returned > 0 && (
        <Typography variant="caption" component="p">
          {t('holdings.usesReturned', { count: returned })}
        </Typography>
      )}
    </>
  )
}

export const WarnNote = ({ children }: { children: ReactNode }) => (
  <Notice tone="caution">
    <AlertIcon />
    <span>{children}</span>
  </Notice>
)
