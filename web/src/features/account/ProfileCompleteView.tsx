import { Navigate } from 'react-router'

import { PROFILE_ROUTE } from 'src/app/routes'
import { useMe } from 'src/auth/useMe'
import { ErrorView } from 'src/components/ErrorView'
import { FullPageSpinner } from 'src/components/FullPageSpinner'

import { ProfileCompleteForm } from './ProfileCompleteForm'

export const ProfileCompleteView = () => {
  const me = useMe()
  if (me.isError) return <ErrorView />
  if (!me.isSuccess) return <FullPageSpinner />
  if (me.data.profile !== null) return <Navigate to={PROFILE_ROUTE} replace />
  return <ProfileCompleteForm me={me.data} />
}
