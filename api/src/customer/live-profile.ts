import { Prisma } from '../../generated/prisma'

/**
 * A live profile is one not merged into another (customers design §2.1; GDPR adds "not anonymised" here). Every profile
 * lookup by e-mail, phone or account spreads it into its `where`, so a merged duplicate is never claimed, matched or
 * counted as an e-mail holder.
 */
export const LIVE_PROFILE = { mergedIntoId: null } as const satisfies Prisma.CustomerProfileWhereInput
