import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'
import { Button, Typography } from '@mui/material'

import { DownloadIcon } from 'src/components/icons/icons'
import { errorMessageKey } from 'src/utils/apiError'
import { documentFileName, myDocumentPath } from 'src/utils/billingDocument'
import { downloadFile } from 'src/utils/downloadFile'

import type { MyPaymentDto } from 'src/api/model'

// The receipt as a link once it is rendered (G-P2; a test account's number is TEST-…), until then where it will be.
export const PaymentDocument = ({ payment }: { payment: MyPaymentDto }) => {
  const { t } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const [saving, setSaving] = useState(false)
  const receipt = payment.documents.find(({ kind }) => kind === 'receipt')
  if (!receipt?.ready)
    return (
      <Typography variant="caption" component="p" align="center">
        {t('paymentReturn.paid.documentLater')}
      </Typography>
    )
  const save = async () => {
    setSaving(true)
    try {
      await downloadFile(myDocumentPath(receipt.id), documentFileName(receipt.number))
    } catch (error) {
      enqueueSnackbar(t(errorMessageKey(error, 'common.error.retryLater')), { variant: 'error' })
    } finally {
      setSaving(false)
    }
  }
  return (
    <Button variant="text" startIcon={<DownloadIcon />} loading={saving} onClick={() => void save()}>
      {t('paymentReturn.paid.document', { number: receipt.number })}
    </Button>
  )
}
