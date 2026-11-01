import { useQueryClient } from '@tanstack/react-query'

import {
  getDailyPaymentsGetQueryKey,
  getDeskPaymentsGetQueryKey,
  useDeskPaymentsIssueInvoice,
} from 'src/api/endpoints/payments/payments'
import { DocumentDownload } from 'src/components/payment/DocumentDownload'
import { InvoiceDialog } from 'src/components/payment/InvoiceDialog'

import type { DeskPaymentDto } from 'src/api/model'

type DeskInvoiceDialogProps = { payment: DeskPaymentDto; open: boolean; onClose: () => void }

// The invoice at the desk: reception issues it for the customer, and the day's panel reads the payment again.
export const DeskInvoiceDialog = ({ payment, open, onClose }: DeskInvoiceDialogProps) => {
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
      }}
      documentLink={(document) => <DocumentDownload document={document} />}
    />
  )
}
