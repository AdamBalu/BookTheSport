import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'
import { Typography } from '@mui/material'
import { useQueryClient } from '@tanstack/react-query'

import { getBookingRulesGetQueryKey } from 'src/api/endpoints/booking-rules/booking-rules'
import { useKiosksRevoke } from 'src/api/endpoints/check-in/check-in'
import { mockupTokens } from 'src/app/tokens'
import { AppDialog } from 'src/components/AppDialog'
import { errorMessageKey } from 'src/utils/apiError'

import type { KioskDto } from 'src/api/model'

type RevokeKioskDialogProps = { kiosk: KioskDto; paired: string; open: boolean; onClose: () => void }

// G-K20: "Odpojit tablet?". The tablet learns of it at its next scan (a 401) and shows that it is not paired.
export const RevokeKioskDialog = ({ kiosk, paired, open, onClose }: RevokeKioskDialogProps) => {
  const { t } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const queryClient = useQueryClient()
  const revoke = useKiosksRevoke()
  return (
    <AppDialog
      open={open}
      onClose={onClose}
      title={t('bookingRules.checkIn.kiosks.confirm.title')}
      width={mockupTokens.kiosk.revokeDialogWidth}
      danger
      submitLabel={t('bookingRules.checkIn.kiosks.revoke')}
      submitting={revoke.isPending}
      closeDisabled={revoke.isPending}
      onSubmit={(event) => {
        event.preventDefault()
        revoke.mutate(
          { kioskId: kiosk.id },
          {
            onSuccess: () => {
              enqueueSnackbar(t('bookingRules.checkIn.kiosks.confirm.done'), { variant: 'success' })
              onClose()
            },
            onError: (error) => {
              enqueueSnackbar(t(errorMessageKey(error)), { variant: 'error' })
            },
            onSettled: () => {
              void queryClient.invalidateQueries({ queryKey: getBookingRulesGetQueryKey() })
            },
          },
        )
      }}
    >
      <Typography component="p">
        {kiosk.createdByName
          ? t('bookingRules.checkIn.kiosks.confirm.bodyBy', { date: paired, name: kiosk.createdByName })
          : t('bookingRules.checkIn.kiosks.confirm.body', { date: paired })}
      </Typography>
    </AppDialog>
  )
}
