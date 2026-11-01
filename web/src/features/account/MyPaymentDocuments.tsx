import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { MyDocumentLink } from 'src/components/payment/MyDocumentLink'

import type { BillingDocumentDto } from 'src/api/model'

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
