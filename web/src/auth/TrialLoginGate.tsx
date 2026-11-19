import { type ReactNode, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAuth } from 'react-oidc-context'
import { useSnackbar } from 'notistack'

import { START_ROUTE } from 'src/app/routes'
import { useCentre } from 'src/centre/useCentre'
import { PageLoader } from 'src/components/PageLoader'

import { useAuthActions } from './useAuthActions'

type TrialLoginGateProps = { username: string | null; children: ReactNode }

const sameAccount = (username: string, profile: { preferred_username?: string; email?: string } | undefined) =>
  [profile?.preferred_username, profile?.email].some((name) => name?.toLowerCase() === username.toLowerCase())

// A visitor arriving from the trial site goes straight to the sign-in page with the trial's username filled in, and lands
// on the staff start page. Already signed in as that account, the app simply opens. The app waits meanwhile, so no
// other guard starts a sign-in of its own. Only a trial centre acts on it: on a real centre the fragment (already taken
// off the address) is ignored, so a crafted link never starts a sign-in there.
export const TrialLoginGate = ({ username: fragmentUsername, children }: TrialLoginGateProps) => {
  const { t } = useTranslation()
  const username = useCentre().trial === null ? null : fragmentUsername
  const auth = useAuth()
  const { signInAs } = useAuthActions()
  const { enqueueSnackbar } = useSnackbar()
  const started = useRef(false)
  const [failed, setFailed] = useState(false)
  const pending = username !== null && !failed && !(auth.isAuthenticated && sameAccount(username, auth.user?.profile))

  useEffect(() => {
    if (username === null || !pending || auth.isLoading || started.current) return
    started.current = true
    signInAs(username, START_ROUTE).catch(() => {
      setFailed(true)
      enqueueSnackbar(t('auth.signInUnavailable'), { variant: 'error' })
    })
  }, [pending, auth.isLoading, username, signInAs, enqueueSnackbar, t])

  return pending ? <PageLoader /> : <>{children}</>
}
