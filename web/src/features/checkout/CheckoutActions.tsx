import { useTranslation } from 'react-i18next'
import { Button, Typography } from '@mui/material'

import { useMoney } from 'src/centre/useMoney'
import { InfoIcon } from 'src/components/icons/icons'
import { Notice } from 'src/components/Notice'

import { Actions } from './CheckoutView.styles'

import type { BookingBenefitPriceDto } from 'src/api/model'

type CheckoutActionsProps = {
  benefit: BookingBenefitPriceDto | null
  prepayRefused: boolean
  loading: boolean
  disabled: boolean
}

// "Potvrdit rezervaci" with what follows from it. G-B4: a customer who must prepay cannot leave a remainder; once every
// card is used, what is left is an add-on, so another card would not help.
export const CheckoutActions = ({ benefit, prepayRefused, loading, disabled }: CheckoutActionsProps) => {
  const { t } = useTranslation()
  const money = useMoney()
  const atMaximum = benefit?.cards === benefit?.maxCards
  const price = money(benefit?.remainderMinor ?? 0)
  const note = () => {
    if (!benefit) return t('checkout.payAtDeskNote')
    if (benefit.remainderMinor === 0) return t('checkout.benefit.nothingLeft')
    return atMaximum ? t('checkout.benefit.addOnLeft') : t('checkout.benefit.remainderAtDesk', { price })
  }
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
          {t('checkout.confirm')}
        </Button>
        {!prepayRefused && (
          <Typography variant="caption" component="p">
            {note()}
          </Typography>
        )}
      </Actions>
    </>
  )
}
