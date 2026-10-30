import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'

import { errorMessageKey } from 'src/utils/apiError'

import { useCardRefresh } from './useCardRefresh'

// A card write's mutation callbacks: the success toast (then `onDone`, e.g. closing its dialog), the api's refusal as
// an error toast, and a fresh card either way.
export const useCardFeedback = (customerId: string) => {
  const { t } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const refresh = useCardRefresh(customerId)
  return (message: string, onDone?: () => void) => ({
    onSuccess: () => {
      enqueueSnackbar(message, { variant: 'success' })
      onDone?.()
    },
    onError: (error: unknown) => {
      enqueueSnackbar(t(errorMessageKey(error)), { variant: 'error' })
    },
    onSettled: refresh,
  })
}
