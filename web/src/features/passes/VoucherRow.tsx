import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { useCentreModules } from 'src/centre/useCentre'
import { useMoney } from 'src/centre/useMoney'
import { GiftIcon } from 'src/components/icons/icons'
import { DownloadLink } from 'src/components/payment/DownloadLink'
import { StatusBadge } from 'src/components/StatusBadge'
import { errorMessageKey } from 'src/utils/apiError'

import { voucherLine } from './passes.format'
import { HoldingRow, RowDocument, RowFigure, RowText } from './PassesView.styles'

import type { HoldingVoucherDto } from 'src/api/model'

const voucherPdfPath = (id: string) => `/me/vouchers/${id}/pdf`

// "Moje poukazy" (G-V5): last 4, what is left, validity and its PDF; one with no PDF (seeded, or brought from an old
// system) has no such action, nor has one with Poukazy off. "Připravuje se" until its code exists.
export const VoucherRow = ({ voucher }: { voucher: HoldingVoucherDto }) => {
  const { t, i18n } = useTranslation()
  const money = useMoney()
  const { vouchers: moduleOn } = useCentreModules()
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
      {moduleOn && !preparing && voucher.hasPdf && (
        <RowDocument>
          <DownloadLink
            path={voucherPdfPath(voucher.id)}
            filename={`poukaz-${voucher.last4 ?? ''}.pdf`}
            failedKey={(error) => errorMessageKey(error, 'common.error.retryLater')}
          >
            {t('passes.voucher.download')}
          </DownloadLink>
        </RowDocument>
      )}
    </HoldingRow>
  )
}
