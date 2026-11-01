import { NotificationKind, OutboxStatus } from '../../../generated/prisma'
import { LocalDate, localPartsOf, todayIn } from '../../catalogue/availability/local-time'
import type { TenantTx } from '../settlement/settlement.port'
import { expiresOn, lapsesOn } from './credit-rules'

const WARNING_KIND = NotificationKind.credit_expiry_warning

/** What the date of a balance runs by, in the centre's settings. */
export interface ExpiryRule {
  months: number | null
  timezone: string
  /** When an admin last changed `months`: the date may have stood elsewhere since a warning went out. */
  changedAt: Date | null
}

/** What the warnings of a profile prove for one date, and the ids a new warning for that date would be written under. */
export interface WarningState {
  warning: { sentOn: LocalDate | null } | null
  dedupeIds: string[]
}

/**
 * What an expiry date runs from (credit design §2.8), for many profiles in one statement: the latest of a booking of the
 * profile or a merged duplicate that took or takes place (future ones included), a check-in of a person of theirs, and any
 * entry on the credit account but an expiry itself. A restore is the same kind with opposite signs and does move it, so
 * restored money cannot lapse again the next night. Every id is a key, null with none of these.
 */
export async function creditAnchors(tx: TenantTx, profileIds: readonly string[]): Promise<Map<string, Date | null>> {
  const anchors = new Map<string, Date | null>(profileIds.map((id) => [id, null]))
  if (profileIds.length === 0) return anchors
  const ids = [...profileIds]
  const rows = await tx.$queryRaw<{ id: string; anchor: Date | null }[]>`
    WITH wanted AS (
      SELECT p.id AS root, p.id AS profile_id
      FROM customer_profile p
      WHERE p.centre_id = app_current_centre_id() AND p.id = ANY(${ids}::uuid[])
      UNION ALL
      SELECT p.merged_into_id, p.id
      FROM customer_profile p
      WHERE p.centre_id = app_current_centre_id() AND p.merged_into_id = ANY(${ids}::uuid[])
    )
    SELECT source.root AS id, MAX(source.at) AS anchor
    FROM (
      SELECT w.root, MAX(b.ends_at) AS at
      FROM wanted w
        JOIN booking b ON b.centre_id = app_current_centre_id() AND b.booker_profile_id = w.profile_id
      WHERE b.deleted_at IS NULL AND b.status IN ('confirmed_unpaid', 'confirmed_paid', 'checked_in', 'completed')
      GROUP BY w.root
      UNION ALL
      SELECT w.root, MAX(c.checked_in_at)
      FROM wanted w
        JOIN customer_person person
          ON person.centre_id = app_current_centre_id() AND person.customer_profile_id = w.profile_id
        JOIN checkin_attendance c ON c.centre_id = person.centre_id AND c.person_id = person.id
      WHERE c.deleted_at IS NULL
      GROUP BY w.root
      UNION ALL
      SELECT a.customer_profile_id, MAX(t.occurred_at)
      FROM ledger_account a
        JOIN ledger_entry e ON e.centre_id = a.centre_id AND e.account_id = a.id
        JOIN ledger_transaction t ON t.centre_id = e.centre_id AND t.id = e.transaction_id
      WHERE a.centre_id = app_current_centre_id() AND a.kind = 'customer_credit'
        AND a.customer_profile_id = ANY(${ids}::uuid[])
        AND NOT (t.kind = 'credit_expiry' AND e.amount_minor > 0)
      GROUP BY a.customer_profile_id
    ) source
    GROUP BY source.root`
  for (const row of rows) anchors.set(row.id, row.anchor)
  return anchors
}

/** The one expiry date of a profile's balance (credit design §2.8); null with no rule or nothing to run from. */
export async function expiryDateOf(
  tx: TenantTx,
  profileId: string,
  { months, timezone }: Pick<ExpiryRule, 'months' | 'timezone'>,
): Promise<LocalDate | null> {
  if (months === null) return null
  const anchor = (await creditAnchors(tx, [profileId])).get(profileId) ?? null
  return anchor === null ? null : expiresOn(localPartsOf(anchor, timezone).date, months)
}

/**
 * The newest moment a booking or a check-in of the profile or a merged duplicate changed, for many profiles in one
 * statement. These are the anchor's two sources that can fall back: a cancelled booking, a no-show or an undone check-in
 * gives the date back, where an entry on the account stays. So any such change after a warning means the date may have
 * stood elsewhere since. A hold that never confirmed moved nothing, so it does not count.
 */
async function dateMovesOf(tx: TenantTx, profileIds: readonly string[]): Promise<Map<string, Date>> {
  if (profileIds.length === 0) return new Map()
  const ids = [...profileIds]
  const rows = await tx.$queryRaw<{ id: string; moved: Date | null }[]>`
    WITH wanted AS (
      SELECT p.id AS root, p.id AS profile_id
      FROM customer_profile p
      WHERE p.centre_id = app_current_centre_id() AND p.id = ANY(${ids}::uuid[])
      UNION ALL
      SELECT p.merged_into_id, p.id
      FROM customer_profile p
      WHERE p.centre_id = app_current_centre_id() AND p.merged_into_id = ANY(${ids}::uuid[])
    )
    SELECT source.root AS id, MAX(source.at) AS moved
    FROM (
      SELECT w.root, MAX(b.updated_at) AS at
      FROM wanted w
        JOIN booking b ON b.centre_id = app_current_centre_id() AND b.booker_profile_id = w.profile_id
      WHERE b.status NOT IN ('held', 'expired')
      GROUP BY w.root
      UNION ALL
      SELECT w.root, MAX(c.updated_at)
      FROM wanted w
        JOIN customer_person person
          ON person.centre_id = app_current_centre_id() AND person.customer_profile_id = w.profile_id
        JOIN checkin_attendance c ON c.centre_id = person.centre_id AND c.person_id = person.id
      GROUP BY w.root
    ) source
    GROUP BY source.root`
  return new Map(rows.flatMap(({ id, moved }) => (moved === null ? [] : [[id, moved]])))
}

/**
 * What each profile's warnings prove for its date (credit design §2.8: a moved date means "the old warning no longer proves
 * anything"). Only the newest row counts. A row sent or ended before the date last moved is as if never written, so a date
 * that fell back gets a fresh warning and a fresh 30 days, under a key of its own, because the old row keeps the first. A
 * pending row stands: the sender reads the date again, so if it goes out, it is true from then on. The key's last part comes
 * from the move, so two runs write one row.
 */
export async function warningStatesOf(
  tx: TenantTx,
  dated: readonly { profileId: string; lastDay: LocalDate }[],
  { timezone, changedAt }: Pick<ExpiryRule, 'timezone' | 'changedAt'>,
): Promise<Map<string, WarningState>> {
  const profileIds = dated.map(({ profileId }) => profileId)
  const moves = await dateMovesOf(tx, profileIds)
  const rows = await tx.notificationOutbox.findMany({
    where: { kind: WARNING_KIND, recipientProfileId: { in: profileIds } },
    select: { recipientProfileId: true, dedupeKey: true, status: true, sentAt: true, createdAt: true },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  })
  return new Map(
    dated.map(({ profileId, lastDay }): [string, WarningState] => {
      const key = [WARNING_KIND, profileId, lastDay].join(':')
      const newest = rows.find(
        (row) => row.recipientProfileId === profileId && (row.dedupeKey === key || row.dedupeKey.startsWith(`${key}:`)),
      )
      const firstIds = [profileId, lastDay]
      if (newest === undefined) return [profileId, { warning: null, dedupeIds: firstIds }]
      const moved = Math.max(moves.get(profileId)?.getTime() ?? 0, changedAt?.getTime() ?? 0)
      const provedAt = newest.sentAt ?? newest.createdAt
      if (newest.status !== OutboxStatus.pending && provedAt.getTime() < moved)
        return [profileId, { warning: null, dedupeIds: [...firstIds, String(moved)] }]
      const sentOn =
        newest.status === OutboxStatus.sent && newest.sentAt ? localPartsOf(newest.sentAt, timezone).date : null
      return [profileId, { warning: { sentOn }, dedupeIds: firstIds }]
    }),
  )
}

/**
 * The date to show anyone: the day the money really lapses (`lapsesOn`). The expiry walk leaves out a profile with no
 * e-mail, because lapsing needs a warning that was sent, so that balance has no date (credit design §2.8).
 */
export async function shownExpiryDateOf(
  tx: TenantTx,
  profileId: string,
  rule: ExpiryRule,
  now: Date = new Date(),
): Promise<LocalDate | null> {
  const profile = await tx.customerProfile.findUnique({
    where: { id: profileId },
    select: { emailNormalized: true },
  })
  if (profile?.emailNormalized == null) return null
  const lastDay = await expiryDateOf(tx, profileId, rule)
  if (lastDay === null) return null
  const state = (await warningStatesOf(tx, [{ profileId, lastDay }], rule)).get(profileId)
  return lapsesOn(lastDay, state?.warning?.sentOn ?? null, todayIn(rule.timezone, now))
}
