import { useTranslation } from 'react-i18next'

import { CentrePreliveView } from 'src/centre/CentrePreliveView'
import { useCentre } from 'src/centre/useCentre'
import { ErrorView } from 'src/components/ErrorView'
import { apiErrorCode, apiErrorStatus } from 'src/utils/apiError'

const SERVICE_UNAVAILABLE = 503

// `/me` failed: before opening, a 503 is the api turning away anyone who isn't this centre's staff (P19). A trial's own
// account is turned away everywhere but its trial.
export const MeErrorView = ({ error }: { error: unknown }) => {
  const { t } = useTranslation()
  const { prelive } = useCentre()
  if (prelive && apiErrorStatus(error) === SERVICE_UNAVAILABLE) return <CentrePreliveView turnedAway />
  if (apiErrorCode(error) === 'TRIAL_ACCOUNT_ELSEWHERE')
    return <ErrorView title={t('errors.TRIAL_ACCOUNT_ELSEWHERE')} />
  return <ErrorView />
}
