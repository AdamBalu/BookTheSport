import { useQueryClient } from '@tanstack/react-query'

import { getCustomerCreditGetEntriesQueryKey, getCustomerCreditGetQueryKey } from 'src/api/endpoints/credit/credit'
import { getCustomerErasurePreviewQueryKey } from 'src/api/endpoints/customer-data/customer-data'
import {
  getCustomerCardGetQueryKey,
  getCustomerListGetAllQueryKey,
  getCustomerSearchFindQueryKey,
} from 'src/api/endpoints/customer-desk/customer-desk'
import {
  getCustomerPaymentsGetAllQueryKey,
  getDailyPaymentsGetQueryKey,
  getDeskPaymentsGetDueQueryKey,
  getRefundsQueueGetAllQueryKey,
} from 'src/api/endpoints/payments/payments'

// Credit moved at the desk: the account and its rows, the card, what anonymising would leave, the rows that show the
// figure, what the dialog of a payment offers, and the day's money and refunds.
export const useCreditRefresh = (customerId: string) => {
  const queryClient = useQueryClient()
  return () => {
    for (const queryKey of [
      getCustomerCreditGetQueryKey(customerId),
      getCustomerCreditGetEntriesQueryKey(customerId),
      getCustomerPaymentsGetAllQueryKey(customerId),
      getCustomerCardGetQueryKey(customerId),
      getCustomerErasurePreviewQueryKey(customerId),
      getCustomerSearchFindQueryKey().slice(0, 2),
      getCustomerListGetAllQueryKey().slice(0, 2),
      getDeskPaymentsGetDueQueryKey(),
      getDailyPaymentsGetQueryKey(),
      getRefundsQueueGetAllQueryKey(),
    ]) {
      void queryClient.invalidateQueries({ queryKey })
    }
  }
}
