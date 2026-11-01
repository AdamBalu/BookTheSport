import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'
import { Typography } from '@mui/material'

import { DownloadIcon } from 'src/components/icons/icons'
import { DocumentLink } from 'src/components/payment/TakePayment.styles'
import { errorMessageKey } from 'src/utils/apiError'
import { documentFileName, myDocumentPath } from 'src/utils/billingDocument'
import { downloadFile } from 'src/utils/downloadFile'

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

// A document's PDF is rendered after its commit: until then it has no link, only this one line for them all (G-P6).
export const MyPaymentDocuments = ({ documents }: { documents: BillingDocumentDto[] }) => {
  const { t } = useTranslation()
  return (
    <>
      {documents
        .filter(({ ready }) => ready)
        .map((document) => (
          <MyDocumentLink key={document.id} document={document} />
        ))}
      {documents.some(({ ready }) => !ready) && (
        <Typography variant="caption" component="span">
          {t('account.payments.documentPreparing')}
        </Typography>
      )}
    </>
  )
}
