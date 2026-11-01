import { useDeskPaymentsGet } from 'src/api/endpoints/payments/payments'

import { DocumentDownload } from './DocumentDownload'

import type { BillingDocumentDto } from 'src/api/model'

const RENDER_POLL_MS = 5000

type ReceiptLineProps = { paymentId: string; receipt: BillingDocumentDto }

// The receipt as a link once its PDF is rendered, after the commit; until then one line that the link replaces (G-P3).
export const ReceiptLine = ({ paymentId, receipt }: ReceiptLineProps) => {
  const reading = useDeskPaymentsGet(paymentId, {
    query: {
      enabled: !receipt.ready,
      refetchInterval: ({ state }) =>
        state.data?.documents.find((document) => document.id === receipt.id)?.ready ? false : RENDER_POLL_MS,
    },
  })
  return <DocumentDownload document={reading.data?.documents.find(({ id }) => id === receipt.id) ?? receipt} />
}
