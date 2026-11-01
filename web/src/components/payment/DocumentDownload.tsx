import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'
import { Typography } from '@mui/material'

import { DownloadIcon } from 'src/components/icons/icons'
import { downloadFile } from 'src/utils/downloadFile'

import { DocumentLink } from './TakePayment.styles'

import type { BillingDocumentDto } from 'src/api/model'

// A series pattern may hold a "/", which a file name may not.
const fileNameOf = (number: string) => `${number.replace(/[^\w.-]+/g, '-')}.pdf`

// A document at the desk: its number as a link once the PDF is rendered, after the commit; until then one line.
export const DocumentDownload = ({ document: { id, number, ready } }: { document: BillingDocumentDto }) => {
  const { t } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  if (!ready)
    return (
      <Typography variant="caption" component="p">
        {t('takePayment.saved.preparing')}
      </Typography>
    )
  return (
    <DocumentLink
      onClick={() => {
        downloadFile(`/reception/billing-documents/${id}/pdf`, fileNameOf(number)).catch(() => {
          enqueueSnackbar(t('takePayment.saved.downloadFailed'), { variant: 'error' })
        })
      }}
    >
      <DownloadIcon fontSize="small" />
      {number}
    </DocumentLink>
  )
}
