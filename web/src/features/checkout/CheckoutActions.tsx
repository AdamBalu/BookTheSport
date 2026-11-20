import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { Typography } from '@mui/material'

import { usePaymentsTestMode } from 'src/centre/useCentre'
import { useMoney } from 'src/centre/useMoney'
import { Button } from 'src/components/Button'
import { InfoIcon, LockIcon } from 'src/components/icons/icons'
import { Notice } from 'src/components/Notice'
import { Actions, GatewayNote } from 'src/components/payment/Checkout.styles'

import type { BookingBenefitPriceDto } from 'src/api/model'

type CheckoutActionsProps = {
  benefit: BookingBenefitPriceDto | null
  payMinor: number | null
  // What credit draws, and whether that is all of it (G-KC3).
  credit: { drawMinor: number; restMinor: number; whole: boolean } | null
  // Nothing goes to the desk: nothing is left (G-V8), or nothing can take it online.
  quiet: boolean
  prepayRefused: boolean
  newSelection: { to: string; onLeave: () => void } | null
  loading: boolean
  disabled: boolean
}

// "Potvrdit rezervaci", "Zaplatit 370 Kč" when the chosen way is the gateway, or "Zaplatit kreditem 370 Kč" when credit
// pays all of it (G-KC3), with what follows from it. G-B4: a
// customer who must prepay cannot leave a remainder; once every card is used, what is left is an add-on, so another
// card would not help. G-P1: with the attempts used up and no desk, the way out is a new selection.
export const CheckoutActions = ({
  benefit,
  payMinor,
  credit,
  quiet,
  prepayRefused,
  newSelection,
  loading,
  disabled,
}: CheckoutActionsProps) => {
  const { t } = useTranslation()
  const money = useMoney()
  const testMode = usePaymentsTestMode()
  const atMaximum = benefit?.cards === benefit?.maxCards
  const price = money(credit ? credit.restMinor : (benefit?.remainderMinor ?? 0))
  const note = () => {
    if (quiet) return null
    if (credit?.whole) return benefit ? t('checkout.benefit.nothingLeft') : null
    if (credit) return benefit ? t('checkout.benefit.remainderAtDesk', { price }) : t('checkout.credit.restAtDesk')
    if (!benefit) return t('checkout.payAtDeskNote')
    if (benefit.remainderMinor === 0) return t('checkout.benefit.nothingLeft')
    return atMaximum ? t('checkout.benefit.addOnLeft') : t('checkout.benefit.remainderAtDesk', { price })
  }
  const label = () => {
    if (credit?.whole) return t('checkout.credit.pay', { price: money(credit.drawMinor) })
    return payMinor === null
      ? t('checkout.confirm')
      : t(testMode ? 'payOnline.simulate' : 'checkout.pay', { price: money(payMinor) })
  }
  const text = note()
  if (newSelection)
    return (
      <Actions>
        <Button component={Link} to={newSelection.to} fullWidth onClick={newSelection.onLeave}>
          {t('checkout.chooseTimeAgain')}
        </Button>
      </Actions>
    )
  return (
    <>
      {prepayRefused && (
        <Notice tone="caution" role="status">
          <InfoIcon />
          <span>{t(atMaximum ? 'checkout.benefit.removeAddOn' : 'checkout.benefit.addCard', { price })}</span>
        </Notice>
      )}
      <Actions>
        <Button type="submit" fullWidth loading={loading} disabled={disabled || prepayRefused}>
          {label()}
        </Button>
        {!prepayRefused &&
          (payMinor === null ? (
            text !== null && (
              <Typography variant="caption" component="p">
                {text}
              </Typography>
            )
          ) : (
            <GatewayNote variant="caption" component="p">
              <LockIcon />
              {t(testMode ? 'payOnline.simulateNote' : 'checkout.payNote')}
            </GatewayNote>
          ))}
      </Actions>
    </>
  )
}
