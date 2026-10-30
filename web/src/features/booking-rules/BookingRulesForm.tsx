import { useId } from 'react'
import { Controller, useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'
import { zodResolver } from '@hookform/resolvers/zod'
import { Button, Typography } from '@mui/material'

import { AdminNote } from 'src/components/AdminNote'
import { ChoiceGroup } from 'src/components/form/ChoiceGroup'
import { ErrorText } from 'src/components/form/FormTextField.styles'
import { LockIcon } from 'src/components/icons/icons'
import { PageHeader, TitleBlock } from 'src/components/PageHeader.styles'
import { SectionCard } from 'src/components/SectionCard'
import { SectionColumn } from 'src/components/SectionColumn'
import { StatusBadge } from 'src/components/StatusBadge'
import { useLoaderVisibility } from 'src/components/useLoaderVisibility'

import { bookingRulesSchema, type BookingRulesValues, toRulesValues } from './bookingRules.schema'
import { RuleRow, RulesForm, SaveLabels } from './BookingRulesView.styles'
import { LateCancelCard } from './LateCancelCard'
import { PayLaterCard } from './PayLaterCard'
import { RuleCell } from './RuleCell'
import { TierRows } from './TierRows'
import { useRulesFormat } from './useRulesFormat'
import { useSaveRules } from './useSaveRules'

import type { BookingRulesDto } from 'src/api/model'
import type { AppSelectOption } from 'src/components/select/selectOption'

type BookingRulesFormProps = {
  rules: BookingRulesDto
  activityOptions: readonly AppSelectOption[]
  groupOptions: readonly AppSelectOption[]
}

const REFUND_TARGETS = ['credit', 'original_method'] as const

// screen-admin-booking-rules (BKG-4–7, BKG-13, XC-12): the whole rules form, saved at once by "Uložit změny"; clean →
// disabled, dirty → "Neuložené změny", saving → "Ukládám…" after the loader delay, then the toast (G31).
export const BookingRulesForm = ({ rules, activityOptions, groupOptions }: BookingRulesFormProps) => {
  const { t } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const format = useRulesFormat()
  const formId = useId()
  const holdErrorId = useId()
  const { control, handleSubmit, reset, setError, getValues, clearErrors, formState } = useForm<BookingRulesValues>({
    resolver: zodResolver(bookingRulesSchema(format)),
    // Set once: a background refetch never overwrites what the admin is typing; a save and "Načíst znovu" reset.
    defaultValues: toRulesValues(rules, format),
  })
  const save = useSaveRules(
    setError,
    format,
    (saved) => {
      reset(toRulesValues(saved, format))
    },
    rules.courtLimit,
  )
  const saving = useLoaderVisibility(save.isPending).showLoader
  const { errors, isDirty } = formState

  const onSubmit = handleSubmit((form) => {
    save.mutate(form, {
      onSuccess: (saved) => {
        reset(toRulesValues(saved, format))
        enqueueSnackbar(t('bookingRules.toast.saved'), { variant: 'success' })
      },
    })
  })
  const holdError = errors.holdMinutes?.message

  return (
    <>
      <PageHeader>
        <TitleBlock>
          <Typography variant="h1">{t('bookingRules.title')}</Typography>
          <Typography variant="caption" component="p">
            {t('bookingRules.caption')}
          </Typography>
        </TitleBlock>
        {isDirty && !save.isPending && <StatusBadge tone="pending">{t('bookingRules.dirty')}</StatusBadge>}
        <Button
          size="small"
          type="submit"
          form={formId}
          disabled={!isDirty || save.isPending}
          aria-busy={save.isPending || undefined}
        >
          <SaveLabels>
            <span aria-hidden={saving}>{t('bookingRules.save')}</span>
            <span aria-hidden={!saving}>{t('bookingRules.saving')}</span>
          </SaveLabels>
        </Button>
      </PageHeader>
      <RulesForm id={formId} noValidate onSubmit={(event) => void onSubmit(event)}>
        <SectionColumn>
          <SectionCard title={t('bookingRules.hold.title')}>
            <RuleRow columns="wide">
              <div>
                <Typography variant="subtitle1">{t('bookingRules.hold.label')}</Typography>
                <Typography variant="caption" component="p">
                  {t('bookingRules.hold.caption')}
                </Typography>
              </div>
              <RuleCell
                control={control}
                name="holdMinutes"
                label={t('bookingRules.hold.cellLabel')}
                codec={format.minutes}
                errorId={holdErrorId}
              />
            </RuleRow>
            {holdError && <ErrorText id={holdErrorId}>{t(holdError)}</ErrorText>}
          </SectionCard>
          <PayLaterCard
            control={control}
            activityOptions={activityOptions}
            groupOptions={groupOptions}
            trustedProfileCount={rules.payLater.trustedProfileCount}
          />
          <SectionCard title={t('bookingRules.refund.title')}>
            <Controller
              control={control}
              name="refundTarget"
              render={({ field }) => (
                <ChoiceGroup
                  name={field.name}
                  label={t('bookingRules.refund.title')}
                  srOnlyLabel
                  stacked
                  value={field.value}
                  onChange={field.onChange}
                  onBlur={field.onBlur}
                  options={REFUND_TARGETS.map((target) => {
                    const available = rules.cancellation.refundTargets.includes(target)
                    return {
                      value: target,
                      title: t(`bookingRules.refund.${target}.title`),
                      caption: t(`bookingRules.refund.${target}.${available ? 'caption' : 'unavailable'}`),
                      disabled: !available,
                    }
                  })}
                />
              )}
            />
          </SectionCard>
        </SectionColumn>
        <SectionColumn>
          <TierRows control={control} errors={errors} getValues={getValues} clearErrors={clearErrors} />
          <LateCancelCard control={control} errors={errors} />
          <AdminNote tone="accent">
            <LockIcon />
            <Typography variant="inherit" component="p">
              {t('bookingRules.debtNote')}
            </Typography>
          </AdminNote>
        </SectionColumn>
      </RulesForm>
    </>
  )
}
