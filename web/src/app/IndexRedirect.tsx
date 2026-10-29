import { Navigate } from 'react-router'

import { hasStaffRole } from 'src/auth/staffRole'
import { useMe } from 'src/auth/useMe'
import { ErrorView } from 'src/components/ErrorView'
import { FullPageSpinner } from 'src/components/FullPageSpinner'

import { ADMIN_STAFF_ROUTE, PROFILE_ROUTE } from './routes'

// Centre admins start in administration; reception and customers on their profile until a reception screen exists.
export const IndexRedirect = () => {
  const me = useMe()
  if (me.isError) return <ErrorView />
  if (!me.isSuccess) return <FullPageSpinner />
  const { staff } = me.data
  const admin = staff !== null && hasStaffRole(staff.role, 'centre_admin')
  return <Navigate to={admin ? ADMIN_STAFF_ROUTE : PROFILE_ROUTE} replace />
}
