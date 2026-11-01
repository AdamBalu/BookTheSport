import { useTranslation } from 'react-i18next'

import { TenderLines } from './CancelSheet.styles'
import { useBookingCopy } from './useBookingCopy'

import type { CancellationPreviewDto, MyBookingDto } from 'src/api/model'

// G-V11, the customer's cancel: what happens to the uses, said before confirming, and where the money goes when a voucher
// paid part of it. The figures are the preview's; the split has no credit bucket, so what it leaves goes to credit, as does
// everything but voucher money where the centre refunds to credit (passes design §5).
export const CancelTenderLines = ({ booking, preview }: { booking: MyBookingDto; preview: CancellationPreviewDto }) => {
  const { t } = useTranslation()
  const { money } = useBookingCopy()
  const { refundMinor, refundSplit, refundTarget, passUsesReturned, passUsesKept } = preview
  const { gatewayMinor, cashMinor, terminalMinor, voucherMinor } = refundSplit
  const toOriginal = refundTarget === 'original_method'
  const lines =
    booking.voucherMinor > 0 && refundMinor > 0
      ? [
          { minor: toOriginal ? gatewayMinor : 0, key: 'refundFields.toGateway' },
          { minor: toOriginal ? cashMinor : 0, key: 'refundFields.toCash' },
          { minor: toOriginal ? terminalMinor : 0, key: 'refundFields.toTerminal' },
          { minor: voucherMinor, key: 'refundFields.toVoucher' },
          {
            minor: refundMinor - voucherMinor - (toOriginal ? gatewayMinor + cashMinor + terminalMinor : 0),
            key: 'myBookings.cancel.toCredit',
          },
        ]
          .filter(({ minor }) => minor > 0)
          .map(({ minor, key }) => t(key, { amount: money(minor) }))
      : []
  const uses = [
    ...(passUsesReturned > 0 ? [t('myBookings.cancel.usesBack', { count: passUsesReturned })] : []),
    ...(passUsesKept > 0 ? [t('myBookings.cancel.usesKept', { count: passUsesKept })] : []),
  ]
  const all = [...lines, ...uses]
  if (all.length === 0) return null
  return (
    <TenderLines>
      {all.map((line) => (
        <span key={line} className="tnum">
          {line}
        </span>
      ))}
    </TenderLines>
  )
}
