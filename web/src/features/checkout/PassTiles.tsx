import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { useMoney } from 'src/centre/useMoney'
import { ChoiceText } from 'src/components/form/ChoiceCards.styles'
import { Card, Check, HiddenInput } from 'src/components/form/SelectableCard.styles'
import { CheckIcon, TicketIcon } from 'src/components/icons/icons'

import type { CheckoutPassDto } from 'src/api/model'

type PassTilesProps = { offers: CheckoutPassDto[]; chosen: string | null; onToggle: (passId: string) => void }

// G-V8: one tile per pass, every figure the quote's. One tap takes it, another leaves it; `doplatek` is what the pass
// leaves of the order, before any voucher or credit.
export const PassTiles = ({ offers, chosen, onToggle }: PassTilesProps) => {
  const { t } = useTranslation()
  const money = useMoney()
  return offers.map(({ passId, name, remaining, usesGranted, usesNeeded, remainderMinor, reservedUses }) => (
    <Card key={passId}>
      <HiddenInput
        type="checkbox"
        checked={chosen === passId}
        onChange={() => {
          onToggle(passId)
        }}
      />
      <TicketIcon />
      <ChoiceText>
        <Typography variant="subtitle1" component="span">
          {t('checkout.pass.title', { name })}
        </Typography>
        <Typography variant="caption" className="tnum">
          {[
            t('checkout.pass.left', { remaining, count: usesGranted }),
            t('checkout.pass.uses', { count: usesNeeded }),
            ...(remainderMinor > 0 ? [t('checkout.pass.rest', { price: money(remainderMinor) })] : []),
          ].join(' · ')}
        </Typography>
        {reservedUses > 0 && <Typography variant="caption">{t('checkout.code.reserved')}</Typography>}
      </ChoiceText>
      <Check round aria-hidden>
        <CheckIcon />
      </Check>
    </Card>
  ))
}
