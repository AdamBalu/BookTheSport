import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'

import { usePlatformCentresReactivate, usePlatformCentresSuspend } from 'src/api/endpoints/platform/platform'
import { Button } from 'src/components/Button'
import { errorMessageKey } from 'src/utils/apiError'

import { useCentresRefresh } from './useCentresRefresh'

import type { PlatformCentreDto } from 'src/api/model'

// The row's main action: suspend a centre (its api answers 503 from then on, PLT-2) or resume a suspended one. A centre
// before opening can only be suspended here: opening it is the import tool's (G-M3).
export const CentreStatusAction = ({ centre }: { centre: PlatformCentreDto }) => {
  const { t } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const refresh = useCentresRefresh()
  // The mutation stays pending until the row is re-read, so the button cannot suspend twice.
  const suspend = usePlatformCentresSuspend({ mutation: { onSettled: refresh } })
  const reactivate = usePlatformCentresReactivate({ mutation: { onSettled: refresh } })
  const suspended = centre.status === 'suspended'
  const mutation = suspended ? reactivate : suspend
  return (
    <Button
      variant="text"
      size="small"
      loading={mutation.isPending}
      onClick={() => {
        mutation.mutate(
          { centreId: centre.id },
          {
            onSuccess: () => {
              const key = suspended ? 'platform.centres.toast.reactivated' : 'platform.centres.toast.suspended'
              enqueueSnackbar(t(key, { name: centre.name }), { variant: 'success' })
            },
            onError: (error) => enqueueSnackbar(t(errorMessageKey(error)), { variant: 'error' }),
          },
        )
      }}
    >
      {t(suspended ? 'platform.centres.action.reactivate' : 'platform.centres.action.suspend')}
    </Button>
  )
}
