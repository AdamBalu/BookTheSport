import { CentrePreliveView } from 'src/centre/CentrePreliveView'
import { useCentre } from 'src/centre/useCentre'
import { ErrorView } from 'src/components/ErrorView'
import { apiErrorStatus } from 'src/utils/apiError'

const SERVICE_UNAVAILABLE = 503

// `/me` failed: before opening, a 503 is the api turning away anyone who isn't this centre's staff (P19).
export const MeErrorView = ({ error }: { error: unknown }) => {
  const { prelive } = useCentre()
  return prelive && apiErrorStatus(error) === SERVICE_UNAVAILABLE ? <CentrePreliveView turnedAway /> : <ErrorView />
}
