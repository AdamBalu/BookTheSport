import { useForm, useWatch } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { zodResolver } from '@hookform/resolvers/zod'
import { Typography } from '@mui/material'

import {
  useResourceClosuresCreate,
  useResourceClosuresDelete,
  useResourceClosuresUpdate,
} from 'src/api/endpoints/resource-closures/resource-closures'
import { useCentre } from 'src/centre/useCentre'
import { AdminNote } from 'src/components/AdminNote'
import { AppDialog } from 'src/components/AppDialog'
import { DangerTextButton } from 'src/components/DangerTextButton'
import { FormChipField } from 'src/components/form/FormChipField'
import { FormSelectField } from 'src/components/form/FormSelectField'
import { FormTextField } from 'src/components/form/FormTextField'
import { AlertIcon } from 'src/components/icons/icons'

import { closureBody, closureSchema, type ClosureValues, closureWindow, toClosureValues } from './closure.schema'
import { ClosureMomentField } from './ClosureMomentField'
import { useClosureImpact } from './useClosureImpact'
import { useDialogFeedback } from './useDialogFeedback'
import { useHoursRefresh } from './useHoursRefresh'

import type { ClosureReasonKind, ResourceClosureDto } from 'src/api/model'
import type { AppSelectOption } from 'src/components/select/selectOption'

type ClosureDialogProps = {
  open: boolean
  closure: ResourceClosureDto | null
  resourceChoices: readonly AppSelectOption[]
  today: string
  onClose: () => void
}

const REASON_KINDS = ['repair', 'tournament', 'other'] as const satisfies ClosureReasonKind[]

// Where the api's answer belongs on the form; every error is also a toast.
const FIELD_ERRORS = { RESOURCE_CLOSURE_OVERLAP: 'startsAt', INVALID_TIME_WINDOW: 'endsAt' } as const

// screen-admin-opening-hours second state "Uzavřít kurt", and G9 "Uzavření kurtu" (edit, "Odstranit uzavření"):
// the court, Od and Do as a centre-local day (the range picker, from the centre's today) and a time, the reason; the
// banner only when bookings are affected.
export const ClosureDialog = ({ open, closure, resourceChoices, today, onClose }: ClosureDialogProps) => {
  const { t } = useTranslation()
  const { timezone } = useCentre()
  const refresh = useHoursRefresh()
  const { control, handleSubmit, reset, setError, setValue, trigger, formState } = useForm<ClosureValues>({
    resolver: zodResolver(closureSchema),
    values: toClosureValues(closure, resourceChoices[0]?.value ?? '', today),
  })
  const [resourceId, startsOn, startsAt, endsOn, endsAt] = useWatch({
    control,
    name: ['resourceId', 'startsOn', 'startsAt', 'endsOn', 'endsAt'],
  })
  const affected = useClosureImpact(
    open ? closureWindow({ resourceId, startsOn, startsAt, endsOn, endsAt }, closure?.id) : null,
  )
  const create = useResourceClosuresCreate()
  const update = useResourceClosuresUpdate()
  const remove = useResourceClosuresDelete()

  const close = () => {
    reset()
    onClose()
  }
  const { onError, done } = useDialogFeedback(close, (code) => {
    if (code === 'RESOURCE_CLOSURE_OVERLAP' || code === 'INVALID_TIME_WINDOW') {
      setError(FIELD_ERRORS[code], { message: `errors.${code}` })
    }
  })
  const changeDates = (start: string, end: string) => {
    setValue('startsOn', start, { shouldDirty: true })
    setValue('endsOn', end, { shouldDirty: true })
    if (formState.isSubmitted) void trigger(['startsAt', 'endsAt'])
  }
  const onSubmit = handleSubmit((values) => {
    const data = closureBody(values)
    if (closure) {
      update.mutate(
        { closureId: closure.id, data },
        { onSuccess: done('openingHours.closure.saved'), onError, onSettled: refresh.closures },
      )
    } else {
      create.mutate({ data }, { onSuccess: done('openingHours.closure.created'), onError, onSettled: refresh.closures })
    }
  })

  return (
    <AppDialog
      open={open}
      onClose={close}
      title={t(closure ? 'openingHours.closure.editTitle' : 'openingHours.closure.createTitle')}
      onSubmit={(event) => void onSubmit(event)}
      submitLabel={t(closure ? 'common.action.save' : 'openingHours.closure.create')}
      submitting={create.isPending || update.isPending}
      extraAction={
        closure && (
          <DangerTextButton
            variant="text"
            size="small"
            loading={remove.isPending}
            onClick={() => {
              remove.mutate(
                { closureId: closure.id },
                { onSuccess: done('openingHours.closure.deleted'), onError, onSettled: refresh.closures },
              )
            }}
          >
            {t('openingHours.closure.delete')}
          </DangerTextButton>
        )
      }
    >
      <FormSelectField
        control={control}
        name="resourceId"
        label={t('openingHours.closure.resource')}
        options={resourceChoices}
        onSurface
      />
      {(['start', 'end'] as const).map((edge) => (
        <ClosureMomentField
          key={edge}
          control={control}
          edge={edge}
          start={startsOn}
          end={endsOn}
          onDates={changeDates}
          today={today}
          timezone={timezone}
        />
      ))}
      <FormChipField
        control={control}
        name="reasonKind"
        label={t('openingHours.closure.reason')}
        options={REASON_KINDS.map((value) => ({ value, label: t(`openingHours.closure.kinds.${value}`) }))}
      >
        <FormTextField
          control={control}
          name="reason"
          label={t('openingHours.closure.reasonText')}
          hiddenLabel
          autoComplete="off"
          onSurface
        />
      </FormChipField>
      {affected > 0 && (
        <AdminNote tone="warning" role="status">
          <AlertIcon />
          <Typography variant="inherit" component="p">
            {t('openingHours.closure.affected', { count: affected })}
          </Typography>
        </AdminNote>
      )}
    </AppDialog>
  )
}
