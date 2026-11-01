import { useCustomerCreditGet } from 'src/api/endpoints/credit/credit'
import { SellProductDialog } from 'src/components/product-sale/SellProductDialog'
import { useLastNonNull } from 'src/components/useLastNonNull'

import type { CustomerCardDto } from 'src/api/model'

type CardSaleProps = { card: CustomerCardDto; selling: { preset: 'gift_voucher' | null } | null; onClose: () => void }

// The sale dialog on the card, from the row's "Prodat permanentku" and the menu's "Prodat poukaz" (D4).
export const CardSale = ({ card, selling, onClose }: CardSaleProps) => {
  const { data: credit } = useCustomerCreditGet(card.id)
  const shown = useLastNonNull(selling)
  return (
    <SellProductDialog
      open={selling !== null}
      customerId={card.id}
      customerName={`${card.firstName} ${card.lastName}`}
      creditMinor={credit?.availableMinor ?? null}
      presetKind={shown?.preset ?? null}
      onClose={onClose}
    />
  )
}
