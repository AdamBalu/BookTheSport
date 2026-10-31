import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'
import { useSnackbar } from 'notistack'
import { Typography } from '@mui/material'

import { useKiosksCreate } from 'src/api/endpoints/check-in/check-in'
import { SELF_CHECK_IN_ROUTE } from 'src/app/routes'
import { mockupTokens } from 'src/app/tokens'
import { useAuthActions } from 'src/auth/useAuthActions'
import { AppDialog } from 'src/components/AppDialog'
import { CaptionError } from 'src/components/CaptionError'
import { AlertIcon, ScanIcon } from 'src/components/icons/icons'
import { apiErrorCode, errorMessageKey } from 'src/utils/apiError'
import { saveKioskToken } from 'src/utils/kioskToken'

type StartKioskDialogProps = { open: boolean; onClose: () => void }

// G-K12: pairs this device (§2.7), then signs the staff member out to the kiosk screen, so the tablet holds a kiosk
// token and no staff session. The action stays busy until the browser leaves for the sign-out.
export const StartKioskDialog = ({ open, onClose }: StartKioskDialogProps) => {
  const { t } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const { signOut } = useAuthActions()
  const navigate = useNavigate()
  const [limitReached, setLimitReached] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const pair = useKiosksCreate()
  const start = () => {
    pair.mutate(
      {},
      {
        onSuccess: ({ token }) => {
          if (!saveKioskToken(token)) {
            enqueueSnackbar(t('selfCheckIn.start.storageFailed'), { variant: 'error' })
            return
          }
          setLeaving(true)
          signOut(SELF_CHECK_IN_ROUTE).catch(() => {
            void navigate(SELF_CHECK_IN_ROUTE)
          })
        },
        onError: (error) => {
          if (apiErrorCode(error) === 'KIOSK_LIMIT_REACHED') setLimitReached(true)
          else enqueueSnackbar(t(errorMessageKey(error)), { variant: 'error' })
        },
      },
    )
  }
  const busy = pair.isPending || leaving
  return (
    <AppDialog
      open={open}
      onClose={onClose}
      title={t('selfCheckIn.start.title')}
      titleIcon={<ScanIcon />}
      width={mockupTokens.kiosk.startDialogWidth}
      onSubmit={(event) => {
        event.preventDefault()
        start()
      }}
      submitLabel={t('selfCheckIn.start.action')}
      submitting={busy}
      submitDisabled={limitReached}
      closeDisabled={busy}
    >
      <Typography component="p">{t('selfCheckIn.start.body')}</Typography>
      <Typography variant="caption" component="p">
        {t('selfCheckIn.start.note')}
      </Typography>
      {limitReached && (
        <CaptionError role="alert">
          <AlertIcon />
          {t('errors.KIOSK_LIMIT_REACHED')}
        </CaptionError>
      )}
    </AppDialog>
  )
}
