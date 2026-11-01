import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from 'src/components/Button'
import { AlertIcon } from 'src/components/icons/icons'
import { StateView } from 'src/components/StateView'

import { useAuthActions } from './useAuthActions'

const COPY = {
  failed: { title: 'auth.signInFailed.title', body: 'auth.signInFailed.body', action: 'auth.signInFailed.action' },
  sessionEnded: { title: 'auth.sessionEnded.title', body: 'auth.sessionEnded.body', action: 'auth.signIn' },
} as const

// The sign-in did not complete (a rejected or expired callback, or the sign-in page could not be reached), or the
// session ended again right after the automatic return to sign-in.
export const SignInFailedView = ({ returnTo, reason = 'failed' }: { returnTo: string; reason?: keyof typeof COPY }) => {
  const { t } = useTranslation()
  const { signIn } = useAuthActions()
  const [failed, setFailed] = useState(false)
  const copy = COPY[reason]
  return (
    <StateView
      tone="warning"
      icon={<AlertIcon />}
      title={t(copy.title)}
      message={t(failed ? 'common.error.retryLater' : copy.body)}
      action={
        <Button
          onClick={() => {
            signIn(returnTo).catch(() => {
              setFailed(true)
            })
          }}
        >
          {t(copy.action)}
        </Button>
      }
    />
  )
}
