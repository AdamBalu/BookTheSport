import { Navigate } from 'react-router'

import { MeErrorView } from 'src/auth/MeErrorView'
import { hasStaffRole } from 'src/auth/staffRole'
import { useMe } from 'src/auth/useMe'
import { useCentre } from 'src/centre/useCentre'
import { PageLoader } from 'src/components/PageLoader'

import { ADMIN_STAFF_ROUTE, CUSTOMERS_ROUTE, PROFILE_ROUTE, STAFF_HOME_ROUTE } from './routes'

// Staff start in the staff shell (centre admins on the staff list), platform support with a grant here on the
// customers (G-S3), everyone else on their profile. Neither staff nor support need a customer profile. A trial has no staff
// list, so its admin starts on the desk.
export const IndexRedirect = () => {
  const me = useMe()
  const { trial } = useCentre()
  if (me.isError) return <MeErrorView error={me.error} />
  if (!me.isSuccess) return <PageLoader />
  const { staff, support } = me.data
  if (staff === null) return <Navigate to={support === null ? PROFILE_ROUTE : CUSTOMERS_ROUTE} replace />
  return (
    <Navigate
      to={hasStaffRole(staff.role, 'centre_admin') && trial === null ? ADMIN_STAFF_ROUTE : STAFF_HOME_ROUTE}
      replace
    />
  )
}
