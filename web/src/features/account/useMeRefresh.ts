import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'
import { useQueryClient } from '@tanstack/react-query'

import { getMeGetQueryKey } from 'src/api/endpoints/me/me'
import { errorMessageKey } from 'src/utils/apiError'

// The callbacks of an immediate profile change: re-read /me on success, the api error copy as a toast on failure.
export const useMeRefresh = () => {
  const { t } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const queryClient = useQueryClient()
  return {
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: getMeGetQueryKey() })
    },
    onError: (error: unknown) => {
      enqueueSnackbar(t(errorMessageKey(error)), { variant: 'error' })
    },
  }
}
