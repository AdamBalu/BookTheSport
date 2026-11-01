import { errorMessageKey } from 'src/utils/apiError'
import { myDocumentPath } from 'src/utils/billingDocument'

import { DocumentFile } from './DocumentFile'

import type { BillingDocumentDto } from 'src/api/model'

// A customer's own document.
export const MyDocumentLink = ({ document }: { document: BillingDocumentDto }) => (
  <DocumentFile
    document={document}
    path={myDocumentPath(document.id)}
    failedKey={(error) => errorMessageKey(error, 'common.error.retryLater')}
  />
)
