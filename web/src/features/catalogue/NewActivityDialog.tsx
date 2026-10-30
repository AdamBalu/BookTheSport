import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'
import { zodResolver } from '@hookform/resolvers/zod'
import { Typography } from '@mui/material'

import { useActivitiesCreate, useActivitiesUpdate } from 'src/api/endpoints/catalogue/catalogue'
import { mockupTokens } from 'src/app/tokens'
import { AppDialog } from 'src/components/AppDialog'
import { FormSelectField } from 'src/components/form/FormSelectField'
import { FormTextField } from 'src/components/form/FormTextField'
import { apiErrorCode, errorMessageKey } from 'src/utils/apiError'

import { newActivitySchema, type NewActivityValues, slotValue } from './activitySettings.schema'
import { SLOT_MINUTES } from './catalogue.format'
import { useCatalogueRefresh } from './useCatalogueRefresh'

import type { ActivityDto } from 'src/api/model'

type NewActivityDialogProps = {
  open: boolean
  renaming?: ActivityDto
  onClose: () => void
  onCreated?: (activity: ActivityDto) => void
}

const DEFAULTS: NewActivityValues = { name: '', slotMinutes: '30' }

// G2 "Nový sport": a name and the slot; the rest takes the create defaults (§2.1). With `renaming` the same dialog
// renames a sport (the ⋯ menu's Přejmenovat), the name only.
export const NewActivityDialog = ({ open, renaming, onClose, onCreated }: NewActivityDialogProps) => {
  const { t } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const refresh = useCatalogueRefresh()
  const create = useActivitiesCreate()
  const update = useActivitiesUpdate()
  const { control, handleSubmit, reset, setError } = useForm<NewActivityValues>({
    resolver: zodResolver(newActivitySchema),
    values: renaming ? { name: renaming.name, slotMinutes: DEFAULTS.slotMinutes } : DEFAULTS,
  })

  const close = () => {
    reset()
    onClose()
  }
  const onError = (error: unknown) => {
    if (apiErrorCode(error) === 'ACTIVITY_NAME_TAKEN') setError('name', { message: 'errors.ACTIVITY_NAME_TAKEN' })
    enqueueSnackbar(t(errorMessageKey(error)), { variant: 'error' })
  }
  const onSubmit = handleSubmit((values) => {
    const name = values.name.trim()
    if (renaming) {
      update.mutate(
        { activityId: renaming.id, data: { name } },
        {
          onSuccess: (saved) => {
            enqueueSnackbar(t('catalogue.activity.renamed', { name: saved.name }), { variant: 'success' })
            close()
          },
          onError,
          onSettled: () => {
            refresh({ activityIds: [renaming.id] })
          },
        },
      )
      return
    }
    create.mutate(
      { data: { name, slotMinutes: slotValue(values.slotMinutes) } },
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
      title={t(renaming ? 'catalogue.activity.renameTitle' : 'catalogue.newActivity')}
      onSubmit={(event) => void onSubmit(event)}
      submitLabel={t(renaming ? 'common.action.save' : 'catalogue.activity.create')}
      submitting={create.isPending || update.isPending}
      width={mockupTokens.catalogue.newActivityDialogWidth}
    >
      <FormTextField control={control} name="name" label={t('catalogue.activity.name')} autoComplete="off" onSurface />
      {!renaming && (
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
