import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'

import { DownloadIcon } from 'src/components/icons/icons'
import { errorMessageKey } from 'src/utils/apiError'
import { documentFileName, myDocumentPath } from 'src/utils/billingDocument'
import { downloadFile } from 'src/utils/downloadFile'

import { DocumentLink } from './TakePayment.styles'

import type { BillingDocumentDto } from 'src/api/model'

// One document as a link to its PDF (mockup .py-dl).
export const MyDocumentLink = ({ document }: { document: BillingDocumentDto }) => {
  const { t } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  return (
    <DocumentLink
      onClick={() => {
        downloadFile(myDocumentPath(document.id), documentFileName(document.number)).catch((error: unknown) => {
          enqueueSnackbar(t(errorMessageKey(error, 'common.error.retryLater')), { variant: 'error' })
        })
      }}
    >
      <DownloadIcon fontSize="small" />
      {document.number}
    </DocumentLink>
  )
}
