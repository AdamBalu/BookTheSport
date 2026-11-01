import { useQueryClient } from '@tanstack/react-query'

import {
  getDailyPaymentsGetQueryKey,
  getDeskPaymentsGetQueryKey,
  useDeskPaymentsIssueInvoice,
} from 'src/api/endpoints/payments/payments'

import { DocumentDownload } from './DocumentDownload'
import { InvoiceDialog } from './InvoiceDialog'

import type { DeskPaymentDto } from 'src/api/model'

type DeskInvoiceDialogProps = {
  payment: Pick<DeskPaymentDto, 'id' | 'amountMinor' | 'documents'>
  open: boolean
  onClose: () => void
  // Whatever else lists this payment.
  onIssued?: () => void
}

// The invoice at the desk: reception issues it for the customer, and the day's panel reads the payment again.
export const DeskInvoiceDialog = ({ payment, open, onClose, onIssued }: DeskInvoiceDialogProps) => {
  const queryClient = useQueryClient()
  const issue = useDeskPaymentsIssueInvoice()
  return (
    <InvoiceDialog
      payment={payment}
      open={open}
      onClose={onClose}
      issue={issue}
      reread={() => {
        void queryClient.invalidateQueries({ queryKey: getDeskPaymentsGetQueryKey(payment.id) })
        void queryClient.invalidateQueries({ queryKey: getDailyPaymentsGetQueryKey() })
        onIssued?.()
      }}
      documentLink={(document) => <DocumentDownload document={document} />}
    />
  )
}
