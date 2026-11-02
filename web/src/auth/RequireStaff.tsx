import { ForbiddenView } from 'src/components/ForbiddenView'
import { NotFoundView } from 'src/components/NotFoundView'
import { PageLoader } from 'src/components/PageLoader'

import { MeErrorView } from './MeErrorView'
import { hasStaffRole } from './staffRole'
import { useTwoFactorStore } from './twoFactor.store'
import { TwoFactorRequiredView } from './TwoFactorRequiredView'
import { useMe } from './useMe'

import type { ReactNode } from 'react'
import type { StaffRole } from 'src/api/model'

// Not staff here → the same "not found" a foreign centre gets (XC-3); no second factor → re-sign-in; role too low → forbidden.
export const RequireStaff = ({ minRole, children }: { minRole: StaffRole; children: ReactNode }) => {
  const me = useMe()
  const twoFactorRequired = useTwoFactorStore((s) => s.required)
  if (me.isError) return <MeErrorView error={me.error} />
  if (!me.isSuccess) return <PageLoader />
  const { staff, twoFactor } = me.data
  if (staff === null) return <NotFoundView />
  if (!twoFactor || twoFactorRequired) return <TwoFactorRequiredView />
  if (!hasStaffRole(staff.role, minRole)) return <ForbiddenView />
  return <>{children}</>
}
