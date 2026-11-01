import { useTranslation } from 'react-i18next'

import { useTwoFactorStore } from 'src/auth/twoFactor.store'
import { TwoFactorRequiredView } from 'src/auth/TwoFactorRequiredView'
import { useAuthActions } from 'src/auth/useAuthActions'
import { Button } from 'src/components/Button'
import { ErrorView } from 'src/components/ErrorView'
import { NotFoundView } from 'src/components/NotFoundView'
import { PageLoader } from 'src/components/PageLoader'
import { apiErrorCode, apiErrorStatus } from 'src/utils/apiError'

import { usePlatformMe } from './usePlatformMe'

import type { ReactNode } from 'react'

const NOT_FOUND = 404

// GET /platform/me decides (design §9): no platform role → the api's unknown-route 404, shown as "not found";
// no second factor → re-sign-in. "Not found" offers a sign-out, so a staff account can switch to the platform one.
export const RequirePlatformAdmin = ({ children }: { children: ReactNode }) => {
  const { t } = useTranslation()
  const { signOut } = useAuthActions()
  const me = usePlatformMe()
  const twoFactorRequired = useTwoFactorStore((s) => s.required)
  if (twoFactorRequired) return <TwoFactorRequiredView />
  if (me.isError) {
    if (apiErrorStatus(me.error) === NOT_FOUND)
      return <NotFoundView action={<Button onClick={() => void signOut()}>{t('nav.signOut')}</Button>} />
    if (apiErrorCode(me.error) === 'TWO_FACTOR_REQUIRED') return <TwoFactorRequiredView />
    return <ErrorView />
  }
  if (!me.isSuccess) return <PageLoader />
  return <>{children}</>
}
