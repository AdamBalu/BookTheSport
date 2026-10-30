import { Navigate, useSearchParams } from 'react-router'

import { PROFILE_ROUTE, START_ROUTE } from 'src/app/routes'
import { safeReturnTo } from 'src/auth/returnTo'
import { useMe } from 'src/auth/useMe'
import { ErrorView } from 'src/components/ErrorView'
import { FullPageSpinner } from 'src/components/FullPageSpinner'

import { ProfileCompleteForm } from './ProfileCompleteForm'

// `returnTo` brings the customer back to where onboarding was asked for (the picker's selection, G12). Without one,
// or with one that is not a path of this site (`//host`, `https://host`), it opens the profile.
export const ProfileCompleteView = () => {
  const me = useMe()
  const [params] = useSearchParams()
  const asked = params.get('returnTo')
  const safe = asked === null ? START_ROUTE : safeReturnTo({ returnTo: asked })
  const returnTo = safe === START_ROUTE ? PROFILE_ROUTE : safe
  if (me.isError) return <ErrorView />
  if (!me.isSuccess) return <FullPageSpinner />
  if (me.data.profile !== null) return <Navigate to={returnTo} replace />
  return <ProfileCompleteForm me={me.data} returnTo={returnTo} />
}
