import { type Control, Controller } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { useCentreModules } from 'src/centre/useCentre'
import { DatePickerField } from 'src/components/date/DatePickerField'
import { FormDayMonthField } from 'src/components/form/FormDayMonthField'
import { FormSelectField } from 'src/components/form/FormSelectField'
import { FormTextField } from 'src/components/form/FormTextField'
import { Grid2 } from 'src/components/Grid2'
import { validityText } from 'src/utils/groupValidity'

import { sameValidity } from './customerGroups.format'
import { FieldStack } from './GroupDialog.styles'

import type { GroupValues } from './group.schema'
import type { ReactNode } from 'react'
import type { CreatableGroupJoinRule, GroupValidityDto, GroupValidityKind } from 'src/api/model'

type ValidityFieldsProps = {
  control: Control<GroupValues>
  joinRule: CreatableGroupJoinRule
  kind: GroupValidityKind
  draft: GroupValidityDto | null
  saved: GroupValidityDto | null
  today: string
  timezone: string
  onRuleChange: () => void
}

const KINDS = ['permanent', 'until_date', 'yearly', 'months'] as const satisfies GroupValidityKind[]

// G9: "Platnost členství ve skupině" and the kind's own input beside it — a date, a day and month, a month count;
// "Do konce platnosti dokladu" only for a group verified at reception, with Studentský status on or on a group that
// already has it. An edited rule says what it was before;
// `onRuleChange` follows every edit of the rule.
export const ValidityFields = ({
  control,
  joinRule,
  kind,
  draft,
  saved,
  today,
  timezone,
  onRuleChange,
}: ValidityFieldsProps) => {
  const { t, i18n } = useTranslation()
  const { studentStatus } = useCentreModules()
  const byDocument = joinRule === 'desk_verified' && (studentStatus || saved?.kind === 'document')
  const kinds = byDocument ? [...KINDS, 'document' as const] : KINDS
  const select = (
    <FormSelectField
      control={control}
      name="kind"
      label={t('customerGroups.dialog.validity')}
      options={kinds.map((value) => ({ value, label: t(`customerGroups.dialog.kind.${value}`) }))}
      onChange={onRuleChange}
      onSurface
    />
  )
  const secondaries: Partial<Record<GroupValidityKind, ReactNode>> = {
    until_date: (
      <Controller
        name="untilDate"
        control={control}
        render={({ field, fieldState }) => (
          <DatePickerField
            label={t('customerGroups.dialog.untilDate')}
            value={field.value}
            onChange={(date) => {
              field.onChange(date)
              onRuleChange()
            }}
            minDate={today}
            timezone={timezone}
            onSurface
            error={fieldState.error?.message && t(fieldState.error.message)}
          />
        )}
      />
    ),
    yearly: (
      <FormDayMonthField
        control={control}
        name="untilMmdd"
        label={t('customerGroups.dialog.dayMonth')}
        onChange={onRuleChange}
        onSurface
      />
    ),
    months: (
      <FormTextField
        control={control}
        name="months"
        label={t('customerGroups.dialog.months')}
        inputMode="numeric"
        unit={t('customerGroups.dialog.monthsUnit')}
        autoComplete="off"
        onChange={onRuleChange}
        onSurface
      />
    ),
  }
  const secondary = secondaries[kind]
  const changed = saved !== null && (draft === null || !sameValidity(draft, saved))

  return (
    <FieldStack>
      {secondary ? (
        <Grid2 stackOnPhone>
          {select}
          {secondary}
        </Grid2>
      ) : (
        select
      )}
      {changed && (
        <Typography variant="caption" component="p">
          {validityText(saved, i18n.language, t, 'previous')}
        </Typography>
      )}
    </FieldStack>
  )
}
