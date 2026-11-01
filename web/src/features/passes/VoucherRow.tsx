import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'
import { Typography } from '@mui/material'

import { useMoney } from 'src/centre/useMoney'
import { DownloadIcon, GiftIcon } from 'src/components/icons/icons'
import { DocumentLink } from 'src/components/payment/TakePayment.styles'
import { StatusBadge } from 'src/components/StatusBadge'
import { errorMessageKey } from 'src/utils/apiError'
import { downloadFile } from 'src/utils/downloadFile'

import { voucherLine } from './passes.format'
import { HoldingRow, RowDocument, RowFigure, RowText } from './PassesView.styles'

import type { HoldingVoucherDto } from 'src/api/model'

const voucherPdfPath = (id: string) => `/me/vouchers/${id}/pdf`

// "Moje poukazy" (G-V5): last 4, what is left, validity and its PDF; one with no PDF (seeded, or brought from an old
// system) has no such action. "Připravuje se" until its code exists.
export const VoucherRow = ({ voucher }: { voucher: HoldingVoucherDto }) => {
  const { t, i18n } = useTranslation()
  const money = useMoney()
  const { enqueueSnackbar } = useSnackbar()
  const line = voucherLine(voucher, i18n.language, t)
  const preparing = voucher.state === 'preparing'
  return (
    <HoldingRow>
      <GiftIcon />
      <RowText>
        <Typography variant="subtitle1" component="p">
          {voucher.name}
        </Typography>
        {line !== null && (
          <Typography variant="caption" component="p" className="tnum">
            {line}
          </Typography>
        )}
      </RowText>
      {preparing ? (
        <StatusBadge tone="neutral">{t('passes.voucher.preparing')}</StatusBadge>
      ) : (
        <RowFigure>{t('passes.voucher.left', { amount: money(voucher.remainingMinor) })}</RowFigure>
      )}
      {!preparing && voucher.hasPdf && (
        <RowDocument>
          <DocumentLink
            onClick={() => {
              downloadFile(voucherPdfPath(voucher.id), `poukaz-${voucher.last4 ?? ''}.pdf`).catch((error: unknown) => {
                enqueueSnackbar(t(errorMessageKey(error, 'common.error.retryLater')), { variant: 'error' })
              })
            }}
          >
            <DownloadIcon fontSize="small" />
            {t('passes.voucher.download')}
          </DocumentLink>
        </RowDocument>
      )}
    </HoldingRow>
  )
}
