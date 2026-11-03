import { useWatch } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { useMoney } from 'src/centre/useMoney'
import { MoneyLine, Tight } from 'src/components/booking-fees/FeeDialogParts.styles'

import { RefundReasonFields, RefundTargetField } from './RefundChoiceFields'
import { RefundCard } from './TakePayment.styles'

import type { RefundChoice } from './useRefundChoice'
import type { RefundSplitDto } from 'src/api/model'

type RefundFieldsProps = {
  amountMinor: number
  // Null while the preview is on its way.
  split: RefundSplitDto | null
  creditAllowed: boolean
  choice: RefundChoice
  // A void's sentence already says the sum (G-V9): the card has no second figure.
  noTotal?: boolean
  // G-M6: one more line under the split, saying why part of it goes to credit.
  note?: string
  // A void with no refund: only "Důvod", and no note.
  reasonOnly?: boolean
}

// G-P3, G-V11: what goes back and where, in the cancel, no-show and move dialogs; every figure is the preview's. Credit
// money goes back to credit whatever the target (credit design §2.7), and voucher money to its voucher, so with nothing
// else in the split there is nothing to choose: "Kam vrátit" goes, and the route still takes the policy's target.
export const RefundFields = ({
  amountMinor,
  split,
  creditAllowed,
  choice,
  noTotal = false,
  note,
  reasonOnly = false,
}: RefundFieldsProps) => {
  const { t } = useTranslation()
  const money = useMoney()
  const { control } = choice
  const target = useWatch({ control, name: 'target' })
  const outsideMinor = split === null ? null : split.gatewayMinor + split.cashMinor + split.terminalMinor
  const lines =
    split === null
      ? []
      : [
          ...(target === 'credit'
            ? [{ minor: (outsideMinor ?? 0) + split.creditMinor, key: 'refundFields.toCredit' }]
            : [
                { minor: split.gatewayMinor, key: 'refundFields.toGateway' },
                { minor: split.cashMinor, key: 'refundFields.toCash' },
                { minor: split.terminalMinor, key: 'refundFields.toTerminal' },
                { minor: split.creditMinor, key: 'refundFields.toCredit' },
              ]),
          { minor: split.voucherMinor, key: 'refundFields.toVoucher' },
        ]
          .filter(({ minor }) => minor > 0)
          .map(({ minor, key }) => t(key, { amount: money(minor) }))
          .concat(note ?? [])
  return (
    <RefundCard>
      {!noTotal && (
        <MoneyLine>
          <Typography variant="subtitle1" component="span">
            {t('refundFields.title')}
          </Typography>
          <Typography variant="h2" component="span" className="tnum">
            {money(amountMinor)}
          </Typography>
        </MoneyLine>
      )}
      {lines.length > 0 && (
        <Tight>
          {lines.map((line) => (
            <span key={line} className="muted tnum">
              {line}
            </span>
          ))}
        </Tight>
      )}
      {creditAllowed && outsideMinor !== 0 && <RefundTargetField choice={choice} />}
      <RefundReasonFields choice={choice} reasonOnly={reasonOnly} />
    </RefundCard>
  )
}
