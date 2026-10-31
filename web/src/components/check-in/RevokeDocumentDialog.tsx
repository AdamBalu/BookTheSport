import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'
import { Typography } from '@mui/material'

import { useCustomerMembershipsRevoke } from 'src/api/endpoints/customer-desk/customer-desk'
import { mockupTokens } from 'src/app/tokens'
import { AppDialog } from 'src/components/AppDialog'
import { errorMessageKey } from 'src/utils/apiError'

type RevokeDocumentDialogProps = {
  customer: { id: string; name: string }
  membership: { id: number; groupName: string } | null
  onDone: () => void
  onClose: () => void
}

// G-K5's confirm (customers' revoke path, D7): the reason names its membership, which the card may no longer list.
export const RevokeDocumentDialog = ({ customer, membership, onDone, onClose }: RevokeDocumentDialogProps) => {
  const { t } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const revoke = useCustomerMembershipsRevoke()
  return (
    <AppDialog
      open={membership !== null}
      onClose={onClose}
      title={t('checkIn.revoke.title')}
      onSubmit={(event) => {
        event.preventDefault()
        if (!membership) return
        revoke.mutate(
          { customerId: customer.id, membershipId: membership.id },
          {
            onSuccess: () => {
              onClose()
              onDone()
            },
            onError: (error) => {
              enqueueSnackbar(t(errorMessageKey(error)), { variant: 'error' })
            },
          },
        )
      }}
      submitLabel={t('checkIn.revoke.confirm')}
      submitting={revoke.isPending}
      closeDisabled={revoke.isPending}
      width={mockupTokens.customerCard.confirmDialogWidth}
      danger
    >
      <Typography variant="body1">
        {t('customerCard.groups.revokeBody', { customer: customer.name, name: membership?.groupName })}
      </Typography>
    </AppDialog>
  )
}
