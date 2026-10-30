import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'

import { apiErrorCode, errorMessageKey } from 'src/utils/apiError'

import type { ErrorCode } from 'src/api/model'

// What a dialog's writes tell the user: a failure as the api's copy in a toast, after `markField` puts it on the
// field it belongs to; a success as a toast that closes the dialog.
export const useDialogFeedback = (close: () => void, markField: (code: ErrorCode | null) => void) => {
  const { t } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  return {
    onError: (error: unknown) => {
      markField(apiErrorCode(error))
      enqueueSnackbar(t(errorMessageKey(error)), { variant: 'error' })
    },
    done: (message: string) => () => {
      enqueueSnackbar(t(message), { variant: 'success' })
      close()
    },
  }
}
