import { useCustomerCreditGet } from 'src/api/endpoints/credit/credit'
import { SellProductDialog } from 'src/components/product-sale/SellProductDialog'

import type { CustomerCardDto } from 'src/api/model'

type CardSaleProps = { card: CustomerCardDto; open: boolean; onClose: () => void }

// The sale dialog on the card, from the row's "Prodat produkt" (D4).
export const CardSale = ({ card, open, onClose }: CardSaleProps) => {
  const { data: credit } = useCustomerCreditGet(card.id)
  return (
    <SellProductDialog
      open={open}
      customerId={card.id}
      customerName={`${card.firstName} ${card.lastName}`}
      creditMinor={credit?.availableMinor ?? null}
      onClose={onClose}
    />
  )
}
