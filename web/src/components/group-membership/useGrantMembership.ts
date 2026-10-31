import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'

import { useCustomerMembershipsGrant } from 'src/api/endpoints/customer-desk/customer-desk'
import { errorMessageKey } from 'src/utils/apiError'
import { formatLocalDate } from 'src/utils/localTime'

import type { GrantMembershipDto } from 'src/api/model'

// A grant at the desk (GrantDialog, VerifyDocumentDialog): a new membership or the renewal of the current one (§2.4),
// said by the toast; `onSettled` reads again what shows the customer, either way.
export const useGrantMembership = (customerId: string, onSettled: () => void) => {
  const { t, i18n } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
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
              ? t(`${key}Until`, { name: membership.groupName, date: formatLocalDate(until, i18n.language, true) })
              : t(key, { name: membership.groupName })
            enqueueSnackbar(message, { variant: 'success' })
            onDone()
          },
          onError: (error) => {
            enqueueSnackbar(t(errorMessageKey(error)), { variant: 'error' })
          },
          onSettled,
        },
      )
    },
  }
}
