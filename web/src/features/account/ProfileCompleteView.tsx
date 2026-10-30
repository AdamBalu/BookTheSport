import { Navigate, useSearchParams } from 'react-router'

import { PROFILE_ROUTE } from 'src/app/routes'
import { safeReturnTo } from 'src/auth/returnTo'
import { useMe } from 'src/auth/useMe'
import { ErrorView } from 'src/components/ErrorView'
import { FullPageSpinner } from 'src/components/FullPageSpinner'

import { ProfileCompleteForm } from './ProfileCompleteForm'

// `returnTo` brings the customer back to where onboarding was asked for (the picker's selection, G12); a path that is
// not this site's own opens the profile.
export const ProfileCompleteView = () => {
  const me = useMe()
  const [params] = useSearchParams()
  const asked = params.get('returnTo')
  const returnTo = asked === null ? PROFILE_ROUTE : safeReturnTo({ returnTo: asked })
  if (me.isError) return <ErrorView />
  if (!me.isSuccess) return <FullPageSpinner />
  if (me.data.profile !== null) return <Navigate to={returnTo} replace />
  return <ProfileCompleteForm me={me.data} returnTo={returnTo} />
}
