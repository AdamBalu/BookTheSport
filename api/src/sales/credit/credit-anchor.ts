import { LocalDate, localPartsOf } from '../../catalogue/availability/local-time'
import type { TenantTx } from '../settlement/settlement.port'
import { expiresOn } from './credit-rules'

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
  { months, timezone }: { months: number | null; timezone: string },
): Promise<LocalDate | null> {
  if (months === null) return null
  const anchor = (await creditAnchors(tx, [profileId])).get(profileId) ?? null
  return anchor === null ? null : expiresOn(localPartsOf(anchor, timezone).date, months)
}

/**
 * The date to show anyone: the expiry walk leaves out a profile with no e-mail, because lapsing needs a warning that was
 * sent, so that balance has no date (credit design §2.8).
 */
export async function shownExpiryDateOf(
  tx: TenantTx,
  profileId: string,
  rule: { months: number | null; timezone: string },
): Promise<LocalDate | null> {
  const profile = await tx.customerProfile.findUnique({
    where: { id: profileId },
    select: { emailNormalized: true },
  })
  return profile?.emailNormalized == null ? null : expiryDateOf(tx, profileId, rule)
}
