import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { Button, Typography } from '@mui/material'

import { useMoney } from 'src/centre/useMoney'
import { InfoIcon, LockIcon } from 'src/components/icons/icons'
import { Notice } from 'src/components/Notice'

import { Actions, GatewayNote } from './CheckoutView.styles'

import type { BookingBenefitPriceDto } from 'src/api/model'

type CheckoutActionsProps = {
  benefit: BookingBenefitPriceDto | null
  payMinor: number | null
  prepayRefused: boolean
  newSelection: { to: string; onLeave: () => void } | null
  loading: boolean
  disabled: boolean
}

// "Potvrdit rezervaci", or "Zaplatit 370 Kč" when the chosen way is the gateway, with what follows from it. G-B4: a
// customer who must prepay cannot leave a remainder; once every card is used, what is left is an add-on, so another
// card would not help. G-P1: with the attempts used up and no desk, the way out is a new selection.
export const CheckoutActions = ({
  benefit,
  payMinor,
  prepayRefused,
  newSelection,
  loading,
  disabled,
}: CheckoutActionsProps) => {
  const { t } = useTranslation()
  const money = useMoney()
  const atMaximum = benefit?.cards === benefit?.maxCards
  const price = money(benefit?.remainderMinor ?? 0)
  const note = () => {
    if (!benefit) return t('checkout.payAtDeskNote')
    if (benefit.remainderMinor === 0) return t('checkout.benefit.nothingLeft')
    return atMaximum ? t('checkout.benefit.addOnLeft') : t('checkout.benefit.remainderAtDesk', { price })
  }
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
          {payMinor === null ? t('checkout.confirm') : t('checkout.pay', { price: money(payMinor) })}
        </Button>
        {!prepayRefused &&
          (payMinor === null ? (
            <Typography variant="caption" component="p">
              {note()}
            </Typography>
          ) : (
            <GatewayNote variant="caption" component="p">
              <LockIcon />
              {t('checkout.payNote')}
            </GatewayNote>
          ))}
      </Actions>
    </>
  )
}
