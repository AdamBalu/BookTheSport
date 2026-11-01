import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'

import { Button } from 'src/components/Button'
import { DownloadIcon } from 'src/components/icons/icons'

import { useFileSave } from '../payment/useFileSave'

type VoucherPrintButtonProps = { voucherId: string; last4: string | null; className?: string }

// "Vytisknout poukaz": the signed-in download of the voucher's PDF, under the file name the api gives it.
export const VoucherPrintButton = ({ voucherId, last4, className }: VoucherPrintButtonProps) => {
  const { t } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const { saving, save } = useFileSave(() => {
    enqueueSnackbar(t('productSale.printFailed'), { variant: 'error' })
  })
  return (
    <Button
      variant="text"
      size="small"
      className={className}
      startIcon={<DownloadIcon />}
      loading={saving}
      onClick={() => void save(`/reception/vouchers/${voucherId}/pdf`, `poukaz-${last4 ?? voucherId}.pdf`)}
    >
      {t('productSale.print')}
    </Button>
  )
}
