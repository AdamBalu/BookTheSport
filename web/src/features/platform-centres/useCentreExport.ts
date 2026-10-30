import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'
import { useQueryClient } from '@tanstack/react-query'

import { getSnapshotsGetAllQueryKey, useSnapshotsCreate } from 'src/api/endpoints/platform/platform'
import { errorMessageKey } from 'src/utils/apiError'

import type { PlatformCentreDto } from 'src/api/model'

// "Exportovat data": starts the background export (202) and re-reads the centre's backups, where it shows once ready.
export const useCentreExport = () => {
  const { t } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const queryClient = useQueryClient()
  const start = useSnapshotsCreate()
  return (centre: PlatformCentreDto) => {
    start.mutate(
      { centreId: centre.id },
      {
        onSuccess: () => enqueueSnackbar(t('platform.centres.toast.exportStarted'), { variant: 'success' }),
        onError: (error) => enqueueSnackbar(t(errorMessageKey(error)), { variant: 'error' }),
        onSettled: () => void queryClient.invalidateQueries({ queryKey: getSnapshotsGetAllQueryKey(centre.id) }),
      },
    )
  }
}
