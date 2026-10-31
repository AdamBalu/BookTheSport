import type { BookingCheckoutDto } from 'src/api/model'

// A customer with no way to settle a remainder and no card to bring cannot finish online (benefit-cards design §2.4).
// With `gateway` among the methods this now means the centre takes no online payment (payments design §2.12).
export const mustPrepay = (checkout: BookingCheckoutDto | null | undefined) =>
  checkout?.remainderMethods.length === 0 && checkout.benefitOffers.length === 0
