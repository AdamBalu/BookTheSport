import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { useMoney } from 'src/centre/useMoney'
import { leftToPay } from 'src/components/booking-fees/benefitState'
import { MoneyLine, Rule, Tight } from 'src/components/booking-fees/FeeDialogParts.styles'
import { usePanelCopy } from 'src/components/booking-fees/usePanelCopy'
import { Button } from 'src/components/Button'

import { PassLine } from './BookingPanel.styles'

import type { BookingBenefitDto, BookingLineDto, ReceptionBookingDto } from 'src/api/model'

const FEE_KINDS = new Set<BookingLineDto['kind']>(['cancellation_fee', 'no_show_fee'])

// What the money block lists: an ended booking only its fee (G-R19), any other its current lines.
const shownLines = (booking: ReceptionBookingDto) => {
  const fees = booking.lines.filter((line) => FEE_KINDS.has(line.kind))
  return booking.status === 'cancelled' || booking.status === 'no_show' ? fees : booking.lines
}

const useBenefitRow = () => {
  const { t } = useTranslation()
  return ({ status }: ReceptionBookingDto, benefit: BookingBenefitDto) => {
    const provider = benefit.providerName
    const { cardsUsed: used, cardsDeclared: declared } = benefit
    if (used !== null)
      return declared > 0 && used <= declared
        ? t('receptionBooking.panel.benefit.used', { provider, used, count: declared })
        : t('receptionBooking.panel.benefit.usedOnly', { provider, used })
    return status === 'no_show'
      ? t('receptionBooking.panel.benefit.noShow', { provider, count: declared })
      : t('receptionBooking.panel.benefit.pending', { provider, count: declared })
  }
}

type PanelMoneyProps = {
  booking: ReceptionBookingDto
  // The way back from a pass, until the booking has ended (G-V11); no way back leaves the row alone.
  onReturnUses?: () => void
}

// The panel's money (G-R19, G-B13, G-V11). Coverage reads as a settlement: the line stays at the full price and the card
// row sits under it, so "Zaplaceno" holds only what was paid. A no-show covered nothing, whatever the use's amount reads,
// so its row names the provider and the count alone. So with a pass: its row sits under the line, and "Zaplaceno" holds only
// other money, when there is any. What the old system holds is by order, so its line says so (G-M4).
export const PanelMoney = ({ booking, onReturnUses }: PanelMoneyProps) => {
  const { t } = useTranslation()
  const money = useMoney()
  const copy = usePanelCopy()
  const benefitRow = useBenefitRow()
  const { payment, passUse, status, paidInSourceMinor } = booking
  const benefit = status === 'cancelled' || status === 'expired' ? null : booking.benefit
  const lines = shownLines(booking)
  const imported = booking.origin === 'imported_history'
  const covered = benefit?.cardsUsed === null ? 0 : (benefit?.coveredMinor ?? 0)
  const paid = payment.settledMinor - covered - (passUse?.coveredMinor ?? 0)
  const caption = copy.moneyCaption(booking)
  const lineLabel = (line: BookingLineDto) => {
    if (imported || line.kind === 'imported') return t('receptionBooking.panel.line.imported')
    if (line.kind === 'court_time') return t('receptionBooking.panel.line.court', { count: line.quantity })
    if (line.kind === 'cancellation_fee') return t('receptionBooking.panel.line.cancellationFee')
    if (line.kind === 'no_show_fee') return t('receptionBooking.panel.line.noShowFee')
    return line.label ?? ''
  }
  if (lines.length === 0 && benefit === null && passUse === null && paidInSourceMinor === null) return null
  return (
    <Tight>
      {lines.map((line) => (
        <MoneyLine key={`${line.kind}|${line.addOnId ?? ''}|${line.startsAt ?? ''}|${line.label ?? ''}`}>
          <span className="muted">{lineLabel(line)}</span>
          <span className="tnum">{money(line.amountMinor)}</span>
        </MoneyLine>
      ))}
      {paidInSourceMinor !== null && (
        <MoneyLine>
          <span className="muted">{t('receptionBooking.panel.paidInSource')}</span>
          <span className="tnum">{money(paidInSourceMinor)}</span>
        </MoneyLine>
      )}
      {benefit && (
        <MoneyLine>
          <span className="muted">{benefitRow(booking, benefit)}</span>
          {status !== 'no_show' && (
            <span className="tnum">
              {t('receptionBooking.panel.benefit.minus', { amount: money(benefit.coveredMinor) })}
            </span>
          )}
        </MoneyLine>
      )}
      {passUse && (
        <PassLine>
          <span className="muted">{t('holdings.panelRow', { uses: t('holdings.uses', { count: passUse.uses }) })}</span>
          {onReturnUses && (
            <Button variant="text" size="small" onClick={onReturnUses}>
              {t('holdings.returnUses.title')}
            </Button>
          )}
        </PassLine>
      )}
      {!imported && (
        <>
          {(paid > 0 || (benefit === null && passUse === null)) && (
            <MoneyLine>
              <span className="muted">{t('receptionBooking.panel.paid')}</span>
              <span className="tnum">{money(paid)}</span>
            </MoneyLine>
          )}
          <Rule />
          <MoneyLine>
            <Typography variant="subtitle1" component="span">
              {t('receptionBooking.panel.outstanding')}
            </Typography>
            <Typography variant="subtitle1" component="span" className="tnum">
              {money(leftToPay(status, benefit, payment.outstandingMinor))}
            </Typography>
          </MoneyLine>
        </>
      )}
      {caption && (
        <Typography variant="caption" component="p">
          {caption}
        </Typography>
      )}
    </Tight>
  )
}
