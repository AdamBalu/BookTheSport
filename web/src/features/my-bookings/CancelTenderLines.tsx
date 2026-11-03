import { useTranslation } from 'react-i18next'

import { TenderLines } from './CancelSheet.styles'
import { useBookingCopy } from './useBookingCopy'

import type { CancellationPreviewDto, MyBookingDto } from 'src/api/model'

// G-V11, the customer's cancel: what happens to the uses, said before confirming, and where the money goes when it goes
// more than one way: a voucher paid part of it, or the old system did and something else paid the rest. The figures are
// the preview's, so the lines are what the api refunds; everything but voucher money goes to credit where the centre
// refunds to credit (passes design §5). Money paid in the old system says why it goes to credit (G-M6).
export const CancelTenderLines = ({ booking, preview }: { booking: MyBookingDto; preview: CancellationPreviewDto }) => {
  const { t } = useTranslation()
  const { money } = useBookingCopy()
  const { refundMinor, refundSplit, refundTarget, passUsesReturned, passUsesKept } = preview
  const { gatewayMinor, cashMinor, terminalMinor, voucherMinor, creditMinor, importedMinor } = refundSplit
  const toOriginal = refundTarget === 'original_method'
  const partlyImported = importedMinor > 0 && importedMinor < refundMinor
  const lines =
    (booking.voucherMinor > 0 || partlyImported) && refundMinor > 0
      ? [
          { minor: toOriginal ? gatewayMinor : 0, key: 'refundFields.toGateway' },
          { minor: toOriginal ? cashMinor : 0, key: 'refundFields.toCash' },
          { minor: toOriginal ? terminalMinor : 0, key: 'refundFields.toTerminal' },
          { minor: voucherMinor, key: 'refundFields.toVoucher' },
          {
            minor: creditMinor + (toOriginal ? 0 : gatewayMinor + cashMinor + terminalMinor),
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
  const imported = importedMinor > 0 ? [t('refundFields.fromOldSystem', { amount: money(importedMinor) })] : []
  const all = [...lines, ...imported, ...uses]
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
