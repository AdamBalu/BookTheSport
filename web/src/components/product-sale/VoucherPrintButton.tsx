import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'
import { Button } from '@mui/material'

import { DownloadIcon } from 'src/components/icons/icons'
import { downloadFile } from 'src/utils/downloadFile'

type VoucherPrintButtonProps = { voucherId: string; last4: string | null; className?: string }

// "Vytisknout poukaz": the signed-in download of the voucher's PDF, under the file name the api gives it. A voucher
// brought from an old system has no PDF; the refusal comes back as this toast.
export const VoucherPrintButton = ({ voucherId, last4, className }: VoucherPrintButtonProps) => {
  const { t } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  return (
    <Button
      variant="text"
      size="small"
      className={className}
      startIcon={<DownloadIcon />}
      onClick={() => {
        downloadFile(`/reception/vouchers/${voucherId}/pdf`, `poukaz-${last4 ?? voucherId}.pdf`).catch(() => {
          enqueueSnackbar(t('productSale.printFailed'), { variant: 'error' })
        })
      }}
    >
      {t('productSale.print')}
    </Button>
  )
}
