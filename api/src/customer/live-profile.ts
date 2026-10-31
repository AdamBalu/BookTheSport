import { Prisma } from '../../generated/prisma'

/**
 * A live profile is one neither merged into another (customers design §2.1) nor anonymised (customer-data-gdpr design
 * §2.2). Every profile lookup by e-mail, phone or account spreads it into its `where`, so such a row is never claimed,
 * matched or counted as an e-mail holder.
 */
export const LIVE_PROFILE = {
  mergedIntoId: null,
  anonymisedAt: null,
} as const satisfies Prisma.CustomerProfileWhereInput
