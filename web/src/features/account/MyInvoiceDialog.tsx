import { useQueryClient } from '@tanstack/react-query'

import { getMyPaymentsGetAllQueryKey, useMyPaymentsIssueInvoice } from 'src/api/endpoints/payments/payments'
import { InvoiceDialog } from 'src/components/payment/InvoiceDialog'
import { MyDocumentLink } from 'src/components/payment/MyDocumentLink'

import type { MyPaymentDto } from 'src/api/model'

type MyInvoiceDialogProps = { payment: MyPaymentDto; open: boolean; onClose: () => void }

// G-P6: `payment` follows the list, so a refusal INVOICE_EXISTS re-reads it and links the invoice already there.
export const MyInvoiceDialog = ({ payment, open, onClose }: MyInvoiceDialogProps) => {
  const queryClient = useQueryClient()
  const issue = useMyPaymentsIssueInvoice()
  return (
    <InvoiceDialog
      payment={payment}
      open={open}
      onClose={onClose}
      issue={issue}
      reread={() => {
        void queryClient.invalidateQueries({ queryKey: getMyPaymentsGetAllQueryKey() })
      }}
      documentLink={(document) => <MyDocumentLink document={document} />}
    />
  )
}
