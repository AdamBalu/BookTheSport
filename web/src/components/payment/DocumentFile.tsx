import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'
import { CircularProgress, Typography } from '@mui/material'

import { mockupTokens } from 'src/app/tokens'
import { DownloadIcon } from 'src/components/icons/icons'
import { documentFileName } from 'src/utils/billingDocument'
import { downloadFile } from 'src/utils/downloadFile'

import { DocumentLink } from './TakePayment.styles'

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
  const { enqueueSnackbar } = useSnackbar()
  const [saving, setSaving] = useState(false)
  if (!ready)
    return (
      <Typography variant="caption" component="p">
        {t('takePayment.saved.documentGone', { number })}
      </Typography>
    )
  const save = async () => {
    setSaving(true)
    try {
      await downloadFile(path, documentFileName(number))
    } catch (error) {
      enqueueSnackbar(t(failedKey(error)), { variant: 'error' })
    } finally {
      setSaving(false)
    }
  }
  return (
    <DocumentLink disabled={saving} aria-busy={saving} onClick={() => void save()}>
      {saving ? <CircularProgress size={mockupTokens.space.icon} color="inherit" /> : <DownloadIcon fontSize="small" />}
      {number}
    </DocumentLink>
  )
}
