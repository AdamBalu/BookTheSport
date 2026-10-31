import type { MyPaymentDto } from 'src/api/model'

// The one order with bookings a payment is about: its held order, or the only order a later payment settled. A debt
// over several orders, a top-up or a product has none.
export const paymentOrderId = ({ heldOrderId, orderIds, bookingIds }: MyPaymentDto) => {
  if (heldOrderId !== null) return heldOrderId
  const [only] = orderIds
  return orderIds.length === 1 && only !== undefined && bookingIds.length > 0 ? only : null
}
