import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { documentFileName } from 'src/utils/billingDocument'

import { DownloadLink } from './DownloadLink'

import type { BillingDocumentDto } from 'src/api/model'

type DocumentFileProps = {
  document: BillingDocumentDto
  path: string
  failedKey: (error: unknown) => string
}

// One document as a link to its PDF (mockup .py-dl): the api renders it on the first click if nothing has yet. Past its
// retention the number stays and the file does not.
export const DocumentFile = ({ document: { number, ready }, path, failedKey }: DocumentFileProps) => {
  const { t } = useTranslation()
  if (!ready)
    return (
      <Typography variant="caption" component="p">
        {t('takePayment.saved.documentGone', { number })}
      </Typography>
    )
  return (
    <DownloadLink path={path} filename={documentFileName(number)} failedKey={failedKey}>
      {number}
    </DownloadLink>
  )
}
