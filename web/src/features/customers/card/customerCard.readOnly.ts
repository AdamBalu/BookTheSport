import type { CustomerCardDto } from 'src/api/model'

// G-C13, G-D3: nothing on the card can be changed by platform support, or by anyone once the profile is anonymised.
export const isReadOnlyCard = (card: CustomerCardDto) => card.viewer.support || card.anonymisedAt !== null
