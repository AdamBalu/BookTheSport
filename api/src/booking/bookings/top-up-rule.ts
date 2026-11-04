import { BookingOrigin, BookingSource, BookingStatus, Prisma, TopUpRuleMode } from '../../../generated/prisma'
import { Settlement, TenantTx } from '../../sales/settlement/settlement.port'
import { CentreModuleEnum, CentreModuleSet } from '../../tenancy/centre-modules'

/** The centre's top-up rule as it applies now (centre booking rules plan §1); null when it asks for nothing. */
export interface TopUpRule {
  mode: Exclude<TopUpRuleMode, 'off'>
  amountMinor: number
  /** When `first_booking` was last turned on. */
  since: Date | null
}

/** Where a profile stands against the rule: what it asks for, what the profile has, and whether that is enough. */
export interface TopUpStanding {
  rule: TopUpRule
  /** `first_booking`: topped up in total; `every_booking`: the available credit. */
  currentMinor: number
  /** Short of the amount, 0 when met. */
  missingMinor: number
}

/** A booking that goes or went ahead: what makes a customer one who has had a booking. */
const WENT_AHEAD: BookingStatus[] = [
  BookingStatus.confirmed_unpaid,
  BookingStatus.confirmed_paid,
  BookingStatus.checked_in,
  BookingStatus.completed,
]

/** Off never writes a setting (centre modules §2): with Kredit off a stored rule asks for nothing. */
export async function topUpRuleOf(tx: TenantTx, centreId: string, modules: CentreModuleSet): Promise<TopUpRule | null> {
  if (!modules[CentreModuleEnum.CREDIT]) return null
  const settings = await tx.centreSettings.findUniqueOrThrow({
    where: { centreId },
    select: { topUpRuleMode: true, topUpRuleMinor: true, topUpRuleSince: true },
  })
  if (settings.topUpRuleMode === TopUpRuleMode.off) return null
  return { mode: settings.topUpRuleMode, amountMinor: settings.topUpRuleMinor, since: settings.topUpRuleSince }
}

/**
 * `first_booking` asks only a customer who has not had a booking yet: one that goes or went ahead made before the rule
 * was turned on (an existing customer), one made online (they met the rule then, so it never asks again), or an
 * imported one. A desk booking made since does not count: staff decide at the desk, the rule still stands online.
 */
async function hadBooking(tx: TenantTx, profileId: string, since: Date | null): Promise<boolean> {
  const before: Prisma.BookingWhereInput[] = since === null ? [] : [{ createdAt: { lt: since } }]
  const booking = await tx.booking.findFirst({
    where: {
      bookerProfileId: profileId,
      deletedAt: null,
      OR: [
        { origin: { in: [BookingOrigin.imported, BookingOrigin.imported_history] } },
        {
          status: { in: WENT_AHEAD },
          OR: [...before, { source: BookingSource.online }],
        },
      ],
    },
    select: { id: true },
  })
  return booking !== null
}

/** The profile against the rule at `now`, or null when the rule doesn't ask this profile anything. Reads only. */
export async function topUpStandingOf(
  tx: TenantTx,
  settlement: Settlement,
  rule: TopUpRule,
  profileId: string,
  now: Date,
): Promise<TopUpStanding | null> {
  if (rule.mode === TopUpRuleMode.first_booking && (await hadBooking(tx, profileId, rule.since))) return null
  const currentMinor =
    rule.mode === TopUpRuleMode.first_booking
      ? await settlement.creditToppedUp(tx, profileId)
      : await settlement.creditAvailable(tx, profileId, now)
  return { rule, currentMinor, missingMinor: Math.max(0, rule.amountMinor - currentMinor) }
}
