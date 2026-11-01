import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { useMoney } from 'src/centre/useMoney'
import { ChoiceText } from 'src/components/form/ChoiceCards.styles'
import { Card, Check, HiddenInput } from 'src/components/form/SelectableCard.styles'
import { CheckIcon, WalletIcon } from 'src/components/icons/icons'

type ProductCreditTileProps = {
  balanceMinor: number
  drawMinor: number
  on: boolean
  // With no other way to pay, the tile stays on: taking it off would leave nothing to finish with.
  locked: boolean
  onChange: (on: boolean) => void
}

// Credit's tile at a product's checkout (G-V6): the balance and what the server says it will draw.
export const ProductCreditTile = ({ balanceMinor, drawMinor, on, locked, onChange }: ProductCreditTileProps) => {
  const { t } = useTranslation()
  const money = useMoney()
  return (
    <Card>
      <HiddenInput
        type="checkbox"
        checked={on}
        onChange={(event) => {
          if (!locked) onChange(event.target.checked)
        }}
      />
      <WalletIcon />
      <ChoiceText>
        <Typography variant="subtitle1" component="span">
          {t('passes.checkout.creditBalance', { price: money(balanceMinor) })}
        </Typography>
        <Typography variant="caption" className="tnum">
          {t('passes.checkout.creditDraws', { price: money(drawMinor) })}
        </Typography>
      </ChoiceText>
      <Check round aria-hidden>
        <CheckIcon />
      </Check>
    </Card>
  )
}
