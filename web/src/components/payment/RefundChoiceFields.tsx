import { useWatch } from 'react-hook-form'
import { useTranslation } from 'react-i18next'

import { StaffRefundReason } from 'src/api/model'
import { FormSegmentField } from 'src/components/form/FormSegmentField'
import { FormSelectField } from 'src/components/form/FormSelectField'
import { FormTextField } from 'src/components/form/FormTextField'

import type { RefundChoice } from './useRefundChoice'

// `onSurface`: directly on the dialog's paper, where the refund section's flat card is not behind them.
type FieldsProps = { choice: RefundChoice; onSurface?: boolean }
type ReasonFieldsProps = FieldsProps & { reasonOnly?: boolean }

// "Kam vrátit": the choice between credit and the original payment.
export const RefundTargetField = ({ choice: { control }, onSurface = false }: FieldsProps) => {
  const { t } = useTranslation()
  return (
    <FormSegmentField
      control={control}
      name="target"
      label={t('refundFields.target')}
      onSurface={onSurface}
      options={[
        { value: 'credit', label: t('refundFields.targetCredit') },
        { value: 'original_method', label: t('refundFields.targetOriginal') },
      ]}
    />
  )
}

// "Důvod", and a note with "Jiný důvod".
export const RefundReasonFields = ({
  choice: { control },
  onSurface = false,
  reasonOnly = false,
}: ReasonFieldsProps) => {
  const { t } = useTranslation()
  const reason = useWatch({ control, name: 'reason' })
  return (
    <>
      <FormSelectField
        control={control}
        name="reason"
        label={t('refundFields.reason')}
        onSurface={onSurface}
        options={Object.values(StaffRefundReason).map((value) => ({
          value,
          label: t(`refundFields.reasons.${value}`),
        }))}
      />
      {reason === 'other' && !reasonOnly && (
        <FormTextField control={control} name="note" label={t('refundFields.note')} onSurface={onSurface} />
      )}
    </>
  )
}
