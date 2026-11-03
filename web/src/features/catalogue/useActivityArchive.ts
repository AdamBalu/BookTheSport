import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'

import { useActivitiesArchive, useActivitiesRestore } from 'src/api/endpoints/catalogue/catalogue'
import { archiveRefusalValues, errorMessageKey } from 'src/utils/apiError'

import { useCatalogueRefresh } from './useCatalogueRefresh'

import type { ActivityDto } from 'src/api/model'

// Archives an active sport or restores an archived one (the ⋯ menu), with its toast and the catalogue re-read.
export const useActivityArchive = () => {
  const { t } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const refresh = useCatalogueRefresh()
  const archive = useActivitiesArchive()
  const restore = useActivitiesRestore()
  return (activity: ActivityDto) => {
    const archived = activity.archivedAt !== null
    const mutation = archived ? restore : archive
    mutation.mutate(
      { activityId: activity.id },
      {
        onSuccess: (saved) => {
          const key = archived ? 'catalogue.activity.restored' : 'catalogue.activity.archived'
          enqueueSnackbar(t(key, { name: saved.name }), { variant: 'success' })
        },
        onError: (error) =>
          enqueueSnackbar(t(errorMessageKey(error), archiveRefusalValues(error)), { variant: 'error' }),
        onSettled: () => {
          refresh({ activityIds: [activity.id] })
        },
      },
    )
  }
}
