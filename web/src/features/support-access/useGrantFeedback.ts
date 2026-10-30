import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'

import { useCentre } from 'src/centre/useCentre'
import { useInstantText } from 'src/common/useInstantText'
import { errorMessageKey } from 'src/utils/apiError'

import { useSupportGrantsRefresh } from './useSupportGrantsRefresh'

// What every answer to a grant shares: times on the centre's clock, the list read again, and the toast; a refusal
// (another admin answered first, the request lapsed) re-reads the list too, so the screen shows where it stands now.
export const useGrantFeedback = () => {
  const { t } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const { timezone } = useCentre()
  const when = useInstantText(timezone)
  const refresh = useSupportGrantsRefresh()
  return {
    t,
    when,
    succeeded: (message: string) => {
      void refresh()
      enqueueSnackbar(message, { variant: 'success' })
    },
    failed: (error: unknown) => {
      void refresh()
      enqueueSnackbar(t(errorMessageKey(error)), { variant: 'error' })
    },
  }
}
