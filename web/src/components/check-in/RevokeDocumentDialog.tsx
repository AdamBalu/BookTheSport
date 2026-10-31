import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'
import { Typography } from '@mui/material'

import { useCustomerCardGet, useCustomerMembershipsRevoke } from 'src/api/endpoints/customer-desk/customer-desk'
import { mockupTokens } from 'src/app/tokens'
import { AppDialog } from 'src/components/AppDialog'
import { errorMessageKey } from 'src/utils/apiError'

type RevokeDocumentDialogProps = {
  customer: { id: string; name: string }
  group: { groupId: string; groupName: string } | null
  onDone: () => void
  onClose: () => void
}

// G-K5's confirm (customers' revoke path, D7): the membership's id comes from the customer's card, read when it opens.
export const RevokeDocumentDialog = ({ customer, group, onDone, onClose }: RevokeDocumentDialogProps) => {
  const { t } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const revoke = useCustomerMembershipsRevoke()
  const card = useCustomerCardGet(customer.id, { query: { enabled: group !== null, refetchOnWindowFocus: false } })
  const membership = card.data?.groups.find((row) => row.groupId === group?.groupId)
  return (
    <AppDialog
      open={group !== null}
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
      submitDisabled={!membership}
      closeDisabled={revoke.isPending}
      width={mockupTokens.customerCard.confirmDialogWidth}
      danger
    >
      <Typography variant="body1">
        {t('customerCard.groups.revokeBody', { customer: customer.name, name: group?.groupName })}
      </Typography>
    </AppDialog>
  )
}
