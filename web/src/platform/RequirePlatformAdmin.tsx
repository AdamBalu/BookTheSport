import { useTwoFactorStore } from 'src/auth/twoFactor.store'
import { TwoFactorRequiredView } from 'src/auth/TwoFactorRequiredView'
import { ErrorView } from 'src/components/ErrorView'
import { FullPageSpinner } from 'src/components/FullPageSpinner'
import { NotFoundView } from 'src/components/NotFoundView'
import { apiErrorCode, apiErrorStatus } from 'src/utils/apiError'

import { usePlatformMe } from './usePlatformMe'

import type { ReactNode } from 'react'

const NOT_FOUND = 404

// GET /platform/me decides (design §9): no platform role → the api's unknown-route 404, shown as "not found";
// no second factor → re-sign-in.
export const RequirePlatformAdmin = ({ children }: { children: ReactNode }) => {
  const me = usePlatformMe()
  const twoFactorRequired = useTwoFactorStore((s) => s.required)
  if (twoFactorRequired) return <TwoFactorRequiredView />
  if (me.isError) {
    if (apiErrorStatus(me.error) === NOT_FOUND) return <NotFoundView />
    if (apiErrorCode(me.error) === 'TWO_FACTOR_REQUIRED') return <TwoFactorRequiredView />
    return <ErrorView />
  }
  if (!me.isSuccess) return <FullPageSpinner />
  return <>{children}</>
}
