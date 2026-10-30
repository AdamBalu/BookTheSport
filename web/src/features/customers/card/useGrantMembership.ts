import { useSnackbar } from 'notistack'

import { useCustomerMembershipsGrant } from 'src/api/endpoints/customer-desk/customer-desk'
import { errorMessageKey } from 'src/utils/apiError'

import { useCardCopy } from './useCardCopy'
import { useCardRefresh } from './useCardRefresh'

import type { GrantMembershipDto } from 'src/api/model'

// A grant from the card (GrantDialog, VerifyDialog): a new membership or the renewal of the current one (§2.4), said
// by the toast; the card is read again either way.
export const useGrantMembership = (customerId: string) => {
  const { t, date } = useCardCopy()
  const { enqueueSnackbar } = useSnackbar()
  const refresh = useCardRefresh(customerId)
  const grant = useCustomerMembershipsGrant()
  return {
    pending: grant.isPending,
    grant: (data: GrantMembershipDto, onDone: () => void) => {
      grant.mutate(
        { customerId, data },
        {
          onSuccess: (membership) => {
            const until = membership.validUntil
            const key = membership.renewed ? 'customerCard.toast.renewed' : 'customerCard.toast.granted'
            const message = until
              ? t(`${key}Until`, { name: membership.groupName, date: date(until) })
              : t(key, { name: membership.groupName })
            enqueueSnackbar(message, { variant: 'success' })
            onDone()
          },
          onError: (error) => {
            enqueueSnackbar(t(errorMessageKey(error)), { variant: 'error' })
          },
          onSettled: refresh,
        },
      )
    },
  }
}
