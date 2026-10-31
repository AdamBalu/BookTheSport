import { useWatch } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { StaffRefundReason } from 'src/api/model'
import { useMoney } from 'src/centre/useMoney'
import { MoneyLine, Tight } from 'src/components/booking-fees/FeeDialogParts.styles'
import { FormSegmentField } from 'src/components/form/FormSegmentField'
import { FormSelectField } from 'src/components/form/FormSelectField'
import { FormTextField } from 'src/components/form/FormTextField'

import { RefundCard } from './TakePayment.styles'

import type { RefundChoice } from './useRefundChoice'
import type { RefundSplitDto } from 'src/api/model'

type RefundFieldsProps = {
  amountMinor: number
  // Null when the preview's split is not this amount (a waived fee returns more than it asked about).
  split: RefundSplitDto | null
  creditAllowed: boolean
  choice: RefundChoice
}

// G-P3: what goes back and where, in the cancel, no-show and move dialogs; every figure is the preview's.
export const RefundFields = ({ amountMinor, split, creditAllowed, choice }: RefundFieldsProps) => {
  const { t } = useTranslation()
  const money = useMoney()
  const { control } = choice
  const target = useWatch({ control, name: 'target' })
  const reason = useWatch({ control, name: 'reason' })
  const lines =
    target === 'credit'
      ? [t('refundFields.toCredit', { amount: money(amountMinor) })]
      : split === null
        ? []
        : [
            { minor: split.gatewayMinor, key: 'refundFields.toGateway' },
            { minor: split.cashMinor, key: 'refundFields.toCash' },
            { minor: split.terminalMinor, key: 'refundFields.toTerminal' },
          ]
            .filter(({ minor }) => minor > 0)
            .map(({ minor, key }) => t(key, { amount: money(minor) }))
  return (
    <RefundCard>
      <MoneyLine>
        <Typography variant="subtitle1" component="span">
          {t('refundFields.title')}
        </Typography>
        <Typography variant="h2" component="span" className="tnum">
          {money(amountMinor)}
        </Typography>
      </MoneyLine>
      {lines.length > 0 && (
        <Tight>
          {lines.map((line) => (
            <span key={line} className="muted tnum">
              {line}
            </span>
          ))}
        </Tight>
      )}
      {creditAllowed && (
        <FormSegmentField
          control={control}
          name="target"
          label={t('refundFields.target')}
          options={[
            { value: 'credit', label: t('refundFields.targetCredit') },
            { value: 'original_method', label: t('refundFields.targetOriginal') },
          ]}
        />
      )}
      <FormSelectField
        control={control}
        name="reason"
        label={t('refundFields.reason')}
        options={Object.values(StaffRefundReason).map((value) => ({
          value,
          label: t(`refundFields.reasons.${value}`),
        }))}
      />
      {reason === 'other' && <FormTextField control={control} name="note" label={t('refundFields.note')} />}
    </RefundCard>
  )
}
