import { Navigate } from 'react-router'

import { hasStaffRole } from 'src/auth/staffRole'
import { useMe } from 'src/auth/useMe'
import { ErrorView } from 'src/components/ErrorView'
import { FullPageSpinner } from 'src/components/FullPageSpinner'

import { ADMIN_STAFF_ROUTE, PROFILE_ROUTE, STAFF_HOME_ROUTE } from './routes'

// Staff start in the staff shell (centre admins on the staff list), everyone else on their profile. Staff never
// need a customer profile.
export const IndexRedirect = () => {
  const me = useMe()
  if (me.isError) return <ErrorView />
  if (!me.isSuccess) return <FullPageSpinner />
  const { staff } = me.data
  if (staff === null) return <Navigate to={PROFILE_ROUTE} replace />
  return <Navigate to={hasStaffRole(staff.role, 'centre_admin') ? ADMIN_STAFF_ROUTE : STAFF_HOME_ROUTE} replace />
}
