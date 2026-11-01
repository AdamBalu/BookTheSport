import { useTranslation } from 'react-i18next'

import { useMoney } from 'src/centre/useMoney'
import { InfoIcon } from 'src/components/icons/icons'
import { Notice } from 'src/components/Notice'

type CheckoutNotesProps = {
  attemptsUsed: boolean
  atDesk: boolean
  creditChanged: boolean
  tendersChanged: boolean
  // Nothing can take what is left online (G-V8, Sever).
  noWay: boolean
  // Only a pass on offer can finish online, and none is chosen: the button sleeps until one is.
  passWaits: boolean
  tendered: boolean
  restMinor: number
  voucherAccepted: boolean
}

// What happened to the figures or the methods, above "Platba": the attempts used up (G-P1), a figure that moved (G-KC3,
// G-V8), and where only a voucher can finish online (G-V8).
export const CheckoutNotes = ({
  attemptsUsed,
  atDesk,
  creditChanged,
  tendersChanged,
  noWay,
  passWaits,
  tendered,
  restMinor,
  voucherAccepted,
}: CheckoutNotesProps) => {
  const { t } = useTranslation()
  const money = useMoney()
  const notes = [
    ...(attemptsUsed ? [t(atDesk ? 'checkout.attemptsUsedDesk' : 'checkout.attemptsUsed')] : []),
    ...(creditChanged ? [t('errors.CREDIT_CHANGED')] : []),
    ...(tendersChanged ? [t('errors.TENDERS_CHANGED')] : []),
    ...(passWaits ? [t(voucherAccepted ? 'checkout.tender.onlyPassOrVoucher' : 'checkout.tender.onlyPass')] : []),
    ...(noWay
      ? [
          tendered
            ? t('checkout.tender.restRefused', { price: money(restMinor) })
            : t(voucherAccepted ? 'checkout.tender.onlyVoucher' : 'checkout.prepay'),
        ]
      : []),
  ]
  return notes.map((note) => (
    <Notice key={note} tone="caution" role="status">
      <InfoIcon />
      <span>{note}</span>
    </Notice>
  ))
}
