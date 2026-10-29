import { Navigate } from 'react-router'

import { useMe } from 'src/auth/useMe'
import { ErrorView } from 'src/components/ErrorView'
import { FullPageSpinner } from 'src/components/FullPageSpinner'

import { ADMIN_STAFF_ROUTE, PROFILE_ROUTE } from './routes'

// Staff of this centre start in administration, everyone else on their profile.
export const IndexRedirect = () => {
  const me = useMe()
  if (me.isError) return <ErrorView />
  if (!me.isSuccess) return <FullPageSpinner />
  return <Navigate to={me.data.staff ? ADMIN_STAFF_ROUTE : PROFILE_ROUTE} replace />
}
