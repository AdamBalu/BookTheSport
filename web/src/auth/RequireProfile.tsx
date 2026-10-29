import { Navigate } from 'react-router'

import { PROFILE_COMPLETE_ROUTE } from 'src/app/routes'
import { ErrorView } from 'src/components/ErrorView'
import { FullPageSpinner } from 'src/components/FullPageSpinner'

import { useMe } from './useMe'

import type { ReactNode } from 'react'

export const RequireProfile = ({ children }: { children: ReactNode }) => {
  const me = useMe()
  if (me.isError) return <ErrorView />
  if (!me.isSuccess) return <FullPageSpinner />
  if (me.data.profile === null) return <Navigate to={PROFILE_COMPLETE_ROUTE} replace />
  return <>{children}</>
}
