import { Controller, useForm, useWatch } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { zodResolver } from '@hookform/resolvers/zod'

import {
  useOpeningExceptionsCreate,
  useOpeningExceptionsDelete,
  useOpeningExceptionsUpdate,
} from 'src/api/endpoints/opening-hours/opening-hours'
import { mockupTokens } from 'src/app/tokens'
import { useCentre, useCentreModules } from 'src/centre/useCentre'
import { AppDialog } from 'src/components/AppDialog'
import { DangerTextButton } from 'src/components/DangerTextButton'
import { DatePickerField } from 'src/components/date/DatePickerField'
import { FormChipField } from 'src/components/form/FormChipField'
import { FormSelectField } from 'src/components/form/FormSelectField'
import { FormTextField } from 'src/components/form/FormTextField'
import { Grid2 } from 'src/components/Grid2'

import { exceptionBody, exceptionSchema, type ExceptionValues, toExceptionValues } from './exception.schema'
import { HoursRow } from './HoursRow'
import { CENTRE_SCOPE, scopeOptions } from './openingHours.format'
import { useDialogFeedback } from './useDialogFeedback'
import { useHoursRefresh } from './useHoursRefresh'

import type { OpeningExceptionDto, OpeningExceptionKind } from 'src/api/model'
import type { AppSelectOption } from 'src/components/select/selectOption'

type ExceptionDialogProps = {
  open: boolean
  exception: OpeningExceptionDto | null
  resourceChoices: readonly AppSelectOption[]
  today: string
  onClose: () => void
}

const KINDS = ['public_holiday', 'closed_day', 'changed_hours'] as const satisfies OpeningExceptionKind[]

// G8 "Přidat / Upravit výjimku": the days, whom it applies to, its type (a holiday is the whole centre's and may
// keep hours, changed hours always have them) and its name; Smazat when editing.
export const ExceptionDialog = ({ open, exception, resourceChoices, today, onClose }: ExceptionDialogProps) => {
  const { t } = useTranslation()
  const refresh = useHoursRefresh()
  const { control, handleSubmit, reset, setError, setValue } = useForm<ExceptionValues>({
    resolver: zodResolver(exceptionSchema),
    values: toExceptionValues(exception, today),
  })
  const kind = useWatch({ control, name: 'kind' })
  const { timezone } = useCentre()
  const { reservations } = useCentreModules()
  const create = useOpeningExceptionsCreate()
  const update = useOpeningExceptionsUpdate()
  const remove = useOpeningExceptionsDelete()

  const close = () => {
    reset()
    onClose()
  }
  const { onError, done } = useDialogFeedback(close, (code) => {
    if (code === 'OPENING_EXCEPTION_OVERLAP') setError('dateFrom', { message: 'errors.OPENING_EXCEPTION_OVERLAP' })
  })
  const onSubmit = handleSubmit((values) => {
    const data = exceptionBody(values)
    const options = { onSuccess: done('openingHours.exception.saved'), onError, onSettled: refresh.exceptions }
    if (exception) update.mutate({ exceptionId: exception.id, data }, options)
    else create.mutate({ data }, options)
  })
  const changeKind = (next: OpeningExceptionKind) => {
    if (next === 'public_holiday') setValue('scope', CENTRE_SCOPE)
    if (next === 'changed_hours') setValue('hours.open', true)
  }

  return (
    <AppDialog
      open={open}
      onClose={close}
      title={t(exception ? 'openingHours.exception.editTitle' : 'openingHours.exception.addTitle')}
      onSubmit={(event) => void onSubmit(event)}
      submitLabel={t('common.action.save')}
      submitting={create.isPending || update.isPending}
      width={mockupTokens.hoursEditor.exceptionDialogWidth}
      extraAction={
        exception && (
          <DangerTextButton
            variant="text"
            size="small"
            loading={remove.isPending}
            onClick={() => {
              remove.mutate(
                { exceptionId: exception.id },
                { onSuccess: done('openingHours.exception.deleted'), onError, onSettled: refresh.exceptions },
              )
            }}
          >
            {t('openingHours.exception.delete')}
          </DangerTextButton>
        )
      }
    >
      <Grid2 stackOnPhone>
        {(['dateFrom', 'dateTo'] as const).map((name) => (
          <Controller
            key={name}
            name={name}
            control={control}
            render={({ field, fieldState }) => (
              <DatePickerField
                label={t(`openingHours.exception.${name}`)}
                value={field.value}
                onChange={field.onChange}
                minDate={name === 'dateTo' ? today : undefined}
                timezone={timezone}
                onSurface
                error={fieldState.error?.message && t(fieldState.error.message)}
              />
            )}
          />
        ))}
      </Grid2>
      {reservations && (
        <FormSelectField
          control={control}
          name="scope"
          label={t('openingHours.exception.scope')}
          options={scopeOptions(resourceChoices, t)}
          onSurface
        />
      )}
      <FormChipField
        control={control}
        name="kind"
        label={t('openingHours.exception.kind')}
        options={KINDS.map((value) => ({ value, label: t(`openingHours.exception.kinds.${value}`) }))}
        onChange={changeKind}
        hint={kind === 'public_holiday' ? t('openingHours.exception.holidayHint') : undefined}
      />
      {kind !== 'closed_day' && (
        <Controller
          name="hours"
          control={control}
          render={({ field, fieldState }) => (
            <HoursRow
              label={t('openingHours.exception.open')}
              value={field.value}
              onChange={field.onChange}
              switchable={kind === 'public_holiday'}
              error={fieldState.error?.message}
            />
          )}
        />
      )}
      <FormTextField control={control} name="reason" label={t('openingHours.exception.name')} onSurface />
    </AppDialog>
  )
}
