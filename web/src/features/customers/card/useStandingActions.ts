import { useTranslation } from 'react-i18next'

import {
  useCustomerStandingLiftBookingLimit,
  useCustomerStandingSetPayLater,
  useCustomerStandingUnblock,
} from 'src/api/endpoints/customer-desk/customer-desk'

import { useBlockCopy } from './useBlockCopy'
import { useCardFeedback } from './useCardFeedback'

// The card's one-click standing writes (G-C7 to G-C9): unblock, pay later on or off, lift the BKG-7 limit; each ends
// with a toast and a fresh card.
export const useStandingActions = (customerId: string) => {
  const { t } = useTranslation()
  const feedback = useCardFeedback(customerId)
  const blockCopy = useBlockCopy()
  const unblock = useCustomerStandingUnblock()
  const payLater = useCustomerStandingSetPayLater()
  const lift = useCustomerStandingLiftBookingLimit()
  return {
    unblock: () => {
      unblock.mutate({ customerId }, feedback(blockCopy.unblocked))
    },
    setPayLater: (trusted: boolean) => {
      payLater.mutate(
        { customerId, data: { trusted } },
        feedback(t(trusted ? 'customerCard.toast.trusted' : 'customerCard.toast.untrusted')),
      )
    },
    liftLimit: () => {
      lift.mutate({ customerId }, feedback(t('customerCard.toast.lifted')))
    },
    unblocking: unblock.isPending,
    lifting: lift.isPending,
  }
}
