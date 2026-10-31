import { useState } from 'react'
import { useNavigate } from 'react-router'

import { useMeErasureDeleteAccount, useMeErasureDeleteProfile } from 'src/api/endpoints/customer-data/customer-data'
import { HOME_ROUTE } from 'src/app/routes'
import { useAuthActions } from 'src/auth/useAuthActions'
import { useConfirmBeat } from 'src/components/useConfirmBeat'
import { apiErrorCode } from 'src/utils/apiError'

import { deleteDialogPath, type DeleteScope } from './deleteAccount'
import { rememberErasureToast } from './erasureToast'

import type { ErasureResultDto } from 'src/api/model'

type DeleteFailure = 'nothingChanged' | 'unknown' | 'blocked'

// A retry after an answer that never arrived: the profile went with the first press and the login stayed.
const ALREADY_DELETED: ErasureResultDto = { loginRemoved: false, loginOutcome: 'kept_other_profiles', pending: false }

// "Smazat": a refusal keeps the dialog open and signs nobody out, and the blockers come from a fresh preview. Only a
// deletion the api accepted signs out. `pending` means the identity service is failing, so that sign-out stays local:
// the redirect would land on its error page instead of the centre's home.
export const useDeleteAccount = (scope: DeleteScope, refreshPreview: () => void) => {
  const { reauthenticate, signOut, signOutHere } = useAuthActions()
  const navigate = useNavigate()
  const beat = useConfirmBeat()
  const deleteProfile = useMeErasureDeleteProfile()
  const deleteAccount = useMeErasureDeleteAccount()
  const [failure, setFailure] = useState<DeleteFailure | null>(null)
  const [reauthRequired, setReauthRequired] = useState(false)
  const deletion = scope === 'centre' ? deleteProfile : deleteAccount

  const finish = (result: ErasureResultDto) => {
    rememberErasureToast(result)
    beat.play(() => {
      void (result.pending ? signOutHere(() => navigate(HOME_ROUTE, { replace: true })) : signOut())
    })
  }

  const onError = (error: unknown) => {
    const code = apiErrorCode(error)
    if (code === 'REAUTH_REQUIRED') setReauthRequired(true)
    else if (code === 'ERASURE_BLOCKED') {
      setFailure('blocked')
      refreshPreview()
    } else if (code === 'PROFILE_NOT_FOUND' && scope === 'centre') finish(ALREADY_DELETED)
    else setFailure(code === 'IDENTITY_UNAVAILABLE' ? 'nothingChanged' : 'unknown')
  }

  const submit = () => {
    setFailure(null)
    deletion.mutate(undefined, { onSuccess: finish, onError })
  }

  const signInAgain = () => {
    setFailure(null)
    reauthenticate(deleteDialogPath(scope)).catch(() => {
      setFailure('unknown')
    })
  }

  return { submit, signInAgain, pending: deletion.isPending, done: beat.done, failure, reauthRequired }
}
