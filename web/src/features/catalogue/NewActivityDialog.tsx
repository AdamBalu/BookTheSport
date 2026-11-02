import { useRef } from 'react'
import { useForm, useWatch } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'
import { zodResolver } from '@hookform/resolvers/zod'
import { Typography } from '@mui/material'

import { useActivitiesCreate, useActivitiesUpdate } from 'src/api/endpoints/catalogue/catalogue'
import { mockupTokens } from 'src/app/tokens'
import { useCentre, useCentreModules } from 'src/centre/useCentre'
import { AppDialog } from 'src/components/AppDialog'
import { FormSelectField } from 'src/components/form/FormSelectField'
import { FormSwitchRow } from 'src/components/form/FormSwitchRow'
import { FormTextField } from 'src/components/form/FormTextField'
import { SportIcon } from 'src/components/icons/SportIcon'
import { ListSurface } from 'src/components/ListSurface.styles'
import { apiErrorCode, errorMessageKey } from 'src/utils/apiError'

import {
  activityChanges,
  NEW_ACTIVITY_DEFAULTS,
  newActivityBody,
  newActivitySchema,
  type NewActivityValues,
  toEditValues,
} from './activitySettings.schema'
import { SLOT_MINUTES } from './catalogue.format'
import { CUSTOM_SPORT, nextName, presetDefaultName, presetOf, type SportChoice, sportOptions } from './sportChoice'
import { useCatalogueRefresh } from './useCatalogueRefresh'

import type { ActivityDto } from 'src/api/model'

type NewActivityDialogProps = {
  open: boolean
  editing?: ActivityDto
  onClose: () => void
  onCreated?: (activity: ActivityDto) => void
}

// G-SP1 "Nový sport": the sport, its name and the slot; the rest takes the create defaults (§2.1). With `editing` the
// same dialog is G-SP4 "Upravit sport" (the ⋯ menu's Upravit), with no slot.
export const NewActivityDialog = ({ open, editing, onClose, onCreated }: NewActivityDialogProps) => {
  const { t, i18n } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const { defaultLanguage } = useCentre()
  const { reservations } = useCentreModules()
  const refresh = useCatalogueRefresh()
  const create = useActivitiesCreate()
  const update = useActivitiesUpdate()
  const nameInput = useRef<HTMLInputElement>(null)
  const { control, handleSubmit, reset, setError, clearErrors, getValues, setValue } = useForm<NewActivityValues>({
    resolver: zodResolver(newActivitySchema),
    values: editing ? toEditValues(editing) : NEW_ACTIVITY_DEFAULTS,
  })
  const sport = useWatch({ control, name: 'sport' })

  const defaultName = (choice: SportChoice | null) => {
    const preset = presetOf(choice)
    return preset ? presetDefaultName(preset, defaultLanguage) : ''
  }
  const pickSport = (next: SportChoice) => {
    const name = nextName({
      current: getValues('name'),
      previousDefault: defaultName(sport),
      nextDefault: defaultName(next),
    })
    setValue('name', name)
    if (name) clearErrors('name')
    // Later than this pick: the closing dropdown first hands the focus back to its trigger.
    if (next === CUSTOM_SPORT && !name) setTimeout(() => nameInput.current?.focus())
  }

  const close = () => {
    reset()
    onClose()
  }
  const onError = (error: unknown) => {
    if (apiErrorCode(error) === 'ACTIVITY_NAME_TAKEN') setError('name', { message: 'errors.ACTIVITY_NAME_TAKEN' })
    enqueueSnackbar(t(errorMessageKey(error)), { variant: 'error' })
  }
  const onSubmit = handleSubmit((values) => {
    if (editing) {
      const changes = activityChanges(editing, values)
      if (Object.keys(changes).length === 0) {
        close()
        return
      }
      update.mutate(
        { activityId: editing.id, data: changes },
        {
          onSuccess: (saved) => {
            enqueueSnackbar(t('catalogue.saved', { name: saved.name }), { variant: 'success' })
            close()
          },
          onError,
          onSettled: () => {
            refresh({ activityIds: [editing.id] })
          },
        },
      )
      return
    }
    create.mutate(
      { data: newActivityBody(values) },
      {
        onSuccess: (created) => {
          enqueueSnackbar(t('catalogue.activity.created', { name: created.name }), { variant: 'success' })
          close()
          onCreated?.(created)
        },
        onError,
        onSettled: (created) => {
          refresh({ activityIds: created ? [created.id] : [] })
        },
      },
    )
  })

  return (
    <AppDialog
      open={open}
      onClose={close}
      title={t(editing ? 'catalogue.activity.editTitle' : 'catalogue.newActivity')}
      onSubmit={(event) => void onSubmit(event)}
      submitLabel={t(editing ? 'common.action.save' : 'catalogue.activity.create')}
      submitting={create.isPending || update.isPending}
      width={mockupTokens.catalogue.newActivityDialogWidth}
    >
      <FormSelectField
        control={control}
        name="sport"
        label={t('catalogue.activity.sport')}
        placeholder={t('catalogue.activity.sportPlaceholder')}
        options={sportOptions(t, i18n.language)}
        icon={sport && <SportIcon preset={presetOf(sport)} />}
        onChange={pickSport}
        onSurface
      />
      <FormTextField
        control={control}
        name="name"
        label={t('catalogue.activity.name')}
        autoComplete="off"
        inputRef={nameInput}
        onSurface
      />
      {reservations && sport === CUSTOM_SPORT && (
        <ListSurface>
          <FormSwitchRow
            control={control}
            name="racket"
            title={t('catalogue.activity.racket')}
            caption={t('catalogue.activity.racketCaption')}
          />
        </ListSurface>
      )}
      {reservations && !editing && (
        <>
          <FormSelectField
            control={control}
            name="slotMinutes"
            label={t('catalogue.activity.slotLength')}
            options={SLOT_MINUTES.map((slot) => ({
              value: slot,
              label: t('catalogue.minutes', { count: Number(slot) }),
            }))}
            hint={t('catalogue.activity.slotHint')}
            onSurface
          />
          <Typography variant="caption" component="p">
            {t('catalogue.activity.defaultsNote')}
          </Typography>
        </>
      )}
    </AppDialog>
  )
}
