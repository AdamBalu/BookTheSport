import { DocumentFile } from './DocumentFile'

import type { BillingDocumentDto } from 'src/api/model'

// A document at the desk.
export const DocumentDownload = ({ document }: { document: BillingDocumentDto }) => (
  <DocumentFile
    document={document}
    path={`/reception/billing-documents/${document.id}/pdf`}
    failedKey={() => 'takePayment.saved.downloadFailed'}
  />
)
