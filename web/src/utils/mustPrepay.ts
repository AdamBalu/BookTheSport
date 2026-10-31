import type { BookingCheckoutDto } from 'src/api/model'

// A customer with no way to settle a remainder and no card to bring cannot finish online (benefit-cards design §2.4).
export const mustPrepay = (checkout: BookingCheckoutDto | null | undefined) =>
  checkout?.remainderMethods.length === 0 && checkout.benefitOffers.length === 0
