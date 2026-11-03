import { useForm, useWatch } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'
import { zodResolver } from '@hookform/resolvers/zod'
import { Typography } from '@mui/material'

import {
  useResourcesArchive,
  useResourcesCreate,
  useResourcesRestore,
  useResourcesUpdate,
} from 'src/api/endpoints/catalogue/catalogue'
import { mockupTokens } from 'src/app/tokens'
import { AppDialog } from 'src/components/AppDialog'
import { FormDayMonthField } from 'src/components/form/FormDayMonthField'
import { FormMultiSelectField } from 'src/components/form/FormMultiSelectField'
import { FormSegmentField } from 'src/components/form/FormSegmentField'
import { FormSelectField } from 'src/components/form/FormSelectField'
import { FormSwitchRow } from 'src/components/form/FormSwitchRow'
import { FormTextField } from 'src/components/form/FormTextField'
import { Grid2 } from 'src/components/Grid2'
import { IndoorIcon, SunIcon } from 'src/components/icons/icons'
import { SportIcon } from 'src/components/icons/SportIcon'
import { SURFACE_ICON } from 'src/components/icons/surfaceIcon'
import { ListSurface } from 'src/components/ListSurface.styles'
import { apiErrorCode, archiveRefusalValues, errorMessageKey } from 'src/utils/apiError'
import { capitalize } from 'src/utils/capitalize'
import { resourceLabel } from 'src/utils/resourceLabel'

import { ArchiveButton } from './ArchiveButton'
import {
  NO_SURFACE,
  resourceBody,
  resourceSchema,
  type ResourceValues,
  SURFACE_CHOICES,
  toResourceValues,
} from './resource.schema'
import { SeasonFields } from './ResourcesView.styles'
import { useCatalogueRefresh } from './useCatalogueRefresh'

import type { ActivityDto, ResourceDto } from 'src/api/model'

type ResourceDialogProps = {
  open: boolean
  resource: ResourceDto | null
  activity: ActivityDto
  activities: readonly ActivityDto[]
  onClose: () => void
}

// G3 "Přidat / Upravit kurt": name, the sports it serves (a court may serve several, RES-1), surface, outdoor or
// indoor and floodlights (RES-8), the season as d. m. (RES-3); Archivovat or Obnovit on an existing court.
export const ResourceDialog = ({ open, resource, activity, activities, onClose }: ResourceDialogProps) => {
  const { t, i18n } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const refresh = useCatalogueRefresh()
  const create = useResourcesCreate()
  const update = useResourcesUpdate()
  const archive = useResourcesArchive()
  const restore = useResourcesRestore()
  const { control, handleSubmit, reset, setError, setValue, clearErrors } = useForm<ResourceValues>({
    resolver: zodResolver(resourceSchema),
    values: toResourceValues(resource, activity.id),
  })
  const seasonal = useWatch({ control, name: 'seasonal' })
  const surface = useWatch({ control, name: 'surface' })
  const archived = resource !== null && resource.archivedAt !== null
  const served = activities.filter(
    (candidate) =>
      (candidate.archivedAt === null && candidate.bookable) || (resource?.activityIds.includes(candidate.id) ?? false),
  )

  const close = () => {
    reset()
    onClose()
  }
  const touched = (saved: ResourceDto) => ({
    activityIds: [...new Set([...saved.activityIds, ...(resource?.activityIds ?? [])])],
    resourceId: saved.id,
  })
  const feedback = (key: string) => ({
    onSuccess: (saved: ResourceDto) => {
      enqueueSnackbar(t(key, { name: resourceLabel(saved, activities) }), { variant: 'success' })
      close()
    },
    onError: (error: unknown) => {
      const code = apiErrorCode(error)
      if (code === 'RESOURCE_NAME_TAKEN') setError('name', { message: 'errors.RESOURCE_NAME_TAKEN' })
      if (code === 'INVALID_SEASON') setError('seasonStart', { message: 'errors.INVALID_SEASON' })
      if (code === 'SURFACE_NAME_NOT_OTHER') setError('surfaceName', { message: 'errors.SURFACE_NAME_NOT_OTHER' })
      enqueueSnackbar(t(errorMessageKey(error), archiveRefusalValues(error)), { variant: 'error' })
    },
    onSettled: (saved: ResourceDto | undefined) => {
      if (saved) refresh(touched(saved))
    },
  })
  const onSubmit = handleSubmit((values) => {
    const data = resourceBody(values)
    if (resource) update.mutate({ resourceId: resource.id, data }, feedback('catalogue.resource.saved'))
    else create.mutate({ data }, feedback('catalogue.resource.created'))
  })
  const toggleArchive = () => {
    if (!resource) return
    const mutation = archived ? restore : archive
    mutation.mutate(
      { resourceId: resource.id },
      feedback(archived ? 'catalogue.resource.restored' : 'catalogue.resource.archived'),
    )
  }

  return (
    <AppDialog
      open={open}
      onClose={close}
      title={resource ? t('catalogue.resource.editTitle', { name: resource.name }) : t('catalogue.resource.addTitle')}
      onSubmit={(event) => void onSubmit(event)}
      submitLabel={t('common.action.save')}
      submitting={create.isPending || update.isPending}
      width={mockupTokens.catalogue.resourceDialogWidth}
      extraAction={
        resource && (
          <ArchiveButton archived={archived} pending={archive.isPending || restore.isPending} onClick={toggleArchive} />
        )
      }
    >
      <FormTextField control={control} name="name" label={t('catalogue.resource.name')} autoComplete="off" onSurface />
      <Grid2 stackOnPhone>
        <FormMultiSelectField
          control={control}
          name="activityIds"
          label={t('catalogue.resource.activities')}
          heading={t('catalogue.resource.activitiesHeading')}
          options={served.map((candidate) => ({
            value: candidate.id,
            label: candidate.name,
            icon: <SportIcon preset={candidate.sportPreset} />,
          }))}
          onSurface
        />
        <FormSelectField
          control={control}
          name="surface"
          label={t('catalogue.resource.surface')}
          options={SURFACE_CHOICES.map((choice) =>
            choice === NO_SURFACE
              ? { value: choice, label: t('catalogue.resource.surfaceNone') }
              : {
                  value: choice,
                  label: capitalize(t(`catalogue.surface.${choice}`), i18n.language),
                  icon: SURFACE_ICON[choice],
                },
          )}
          icon={surface === NO_SURFACE ? undefined : SURFACE_ICON[surface]}
          uncapped
          onChange={(choice) => {
            if (choice === 'other') return
            setValue('surfaceName', '')
            clearErrors('surfaceName')
          }}
          onSurface
        />
      </Grid2>
      {surface === 'other' && (
        <FormTextField
          control={control}
          name="surfaceName"
          label={t('catalogue.resource.surfaceName')}
          hint={t('catalogue.resource.surfaceNameHint')}
          autoComplete="off"
          onSurface
        />
      )}
      <FormSegmentField
        control={control}
        name="placement"
        label={t('catalogue.resource.placement')}
        options={[
          { value: 'outdoor', label: t('catalogue.courts.outdoor'), icon: <SunIcon /> },
          { value: 'indoor', label: t('catalogue.courts.indoor'), icon: <IndoorIcon /> },
        ]}
        onSurface
        fit
      />
      <ListSurface>
        <FormSwitchRow
          control={control}
          name="floodlights"
          title={t('catalogue.resource.floodlights')}
          caption={t('catalogue.resource.floodlightsCaption')}
        />
        <FormSwitchRow
          control={control}
          name="seasonal"
          title={t('catalogue.resource.seasonal')}
          caption={t('catalogue.resource.seasonalCaption')}
        />
      </ListSurface>
      {seasonal && (
        <SeasonFields>
          <Grid2>
            <FormDayMonthField
              control={control}
              name="seasonStart"
              label={t('catalogue.resource.seasonFrom')}
              onSurface
            />
            <FormDayMonthField control={control} name="seasonEnd" label={t('catalogue.resource.seasonTo')} onSurface />
          </Grid2>
          <Typography variant="caption" component="p">
            {t('catalogue.resource.seasonHint')}
          </Typography>
        </SeasonFields>
      )}
    </AppDialog>
  )
}
