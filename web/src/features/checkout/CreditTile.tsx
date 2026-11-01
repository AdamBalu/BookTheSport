import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { useMoney } from 'src/centre/useMoney'
import { ChoiceText } from 'src/components/form/ChoiceCards.styles'
import { Card, Check, HiddenInput } from 'src/components/form/SelectableCard.styles'
import { CheckIcon, WalletIcon } from 'src/components/icons/icons'

import type { BookingCheckoutCreditDto } from 'src/api/model'

type CreditTileProps = {
  credit: BookingCheckoutCreditDto
  on: boolean
  // With no other way to pay, the tile stays on: taking it off would leave nothing to finish with.
  locked: boolean
  onChange: (on: boolean) => void
}

// G-KC3: every figure is the quote's. With the limit on it says what can be spent and that the deposit stays; a balance
// at the deposit has nothing to spend, so the tile is there to read and cannot be chosen. While a live payment holds part
// of the balance, the tile names what can be spent, and a disabled one says why.
export const CreditTile = ({ credit, on, locked, onChange }: CreditTileProps) => {
  const { t } = useTranslation()
  const money = useMoney()
  const { balanceMinor, spendableMinor, depositMinor, drawMinor } = credit
  const nothingToSpend = spendableMinor === 0
  const heldMinor = balanceMinor - spendableMinor - (depositMinor ?? 0)
  const draws = t('checkout.credit.draws', { price: money(drawMinor) })
  const keeps = depositMinor === null ? null : t('checkout.credit.keeps', { deposit: money(depositMinor) })
  const caption = () => {
    if (nothingToSpend) return keeps ?? t('checkout.credit.resume', { price: money(heldMinor) })
    if (!on) return null
    return keeps === null ? draws : `${draws} · ${keeps}`
  }
  const text = caption()
  return (
    <Card>
      <HiddenInput
        type="checkbox"
        checked={on && !nothingToSpend}
        disabled={nothingToSpend}
        onChange={(event) => {
          if (!locked) onChange(event.target.checked)
        }}
      />
      <WalletIcon />
      <ChoiceText>
        <Typography variant="subtitle1" component="span">
          {depositMinor === null && heldMinor <= 0
            ? t('checkout.credit.balance', { price: money(balanceMinor) })
            : t('checkout.credit.spendable', { price: money(spendableMinor) })}
        </Typography>
        {text !== null && (
          <Typography variant="caption" className="tnum">
            {text}
          </Typography>
        )}
      </ChoiceText>
      <Check round aria-hidden>
        <CheckIcon />
      </Check>
    </Card>
  )
}
