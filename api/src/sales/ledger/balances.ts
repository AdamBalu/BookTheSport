import { Prisma } from '../../../generated/prisma'
import type { OutstandingRow, TenantTx } from '../settlement/settlement.port'

/*
 * The balances of payments design §2.2, always a query over the entries: static SQL with parameters, the centre stated
 * as well as RLS. Everything is bigint in SQL and converted here with a safe-integer assert. An order with no account
 * reads settled 0 and owed 0.
 */

/** What settles an order. A reversal is the same kind with opposite signs, so the sum is always right. */
const IS_SETTLEMENT = Prisma.sql`t.kind IN (
  'payment', 'refund', 'benefit_settlement', 'credit_spend', 'voucher_redeem', 'pass_settlement', 'imported_settlement'
)`

/** The entries on order accounts. */
const ORDER_ENTRIES = Prisma.sql`ledger_entry e
  JOIN ledger_account a ON a.centre_id = e.centre_id AND a.id = e.account_id AND a.kind = 'order'`

const OF_THE_CENTRE = Prisma.sql`e.centre_id = app_current_centre_id()`

const WITH_TRANSACTION = Prisma.sql`JOIN ledger_transaction t ON t.centre_id = e.centre_id AND t.id = e.transaction_id`

const WITH_ORDER = Prisma.sql`JOIN sales_order o ON o.centre_id = a.centre_id AND o.id = a.order_id`

/** One entry group's sum: bigint in SQL, a safe integer here. */
function minorOf(sum: bigint | null): number {
  const minor = Number(sum ?? 0n)
  if (!Number.isSafeInteger(minor)) throw new Error('A ledger balance is out of the safe integer range.')
  return minor
}

/** Minus, without a `-0` for an empty balance. */
const negate = (minor: number): number => 0 - minor

/** Every id is a key, 0 without entries. */
const keyedMap = (
  ids: readonly string[],
  rows: readonly { id: string; sum: bigint | null }[],
  value: (minor: number) => number,
): Map<string, number> => {
  const map = new Map<string, number>(ids.map((id) => [id, 0]))
  for (const row of rows) map.set(row.id, value(minorOf(row.sum)))
  return map
}

/** −Σ the settling entries per order. */
export async function settledByOrder(tx: TenantTx, orderIds: readonly string[]): Promise<Map<string, number>> {
  if (orderIds.length === 0) return new Map()
  const rows = await tx.$queryRaw<{ id: string; sum: bigint | null }[]>`
    SELECT a.order_id AS id, SUM(e.amount_minor)::bigint AS sum
    FROM ${ORDER_ENTRIES} ${WITH_TRANSACTION}
    WHERE ${OF_THE_CENTRE} AND a.order_id = ANY(${[...orderIds]}::uuid[]) AND ${IS_SETTLEMENT}
    GROUP BY a.order_id`
  return keyedMap(orderIds, rows, negate)
}

/** −Σ the settling entries per booking, as allocated at posting. */
export async function settledByBooking(tx: TenantTx, bookingIds: readonly string[]): Promise<Map<string, number>> {
  if (bookingIds.length === 0) return new Map()
  const rows = await tx.$queryRaw<{ id: string; sum: bigint | null }[]>`
    SELECT e.booking_id AS id, SUM(e.amount_minor)::bigint AS sum
    FROM ${ORDER_ENTRIES} ${WITH_TRANSACTION}
    WHERE ${OF_THE_CENTRE} AND e.booking_id = ANY(${[...bookingIds]}::uuid[]) AND ${IS_SETTLEMENT}
    GROUP BY e.booking_id`
  return keyedMap(bookingIds, rows, negate)
}

/** max(0, Σ all the booking's entries): exact after write-downs. */
export async function outstandingByBooking(tx: TenantTx, bookingIds: readonly string[]): Promise<Map<string, number>> {
  if (bookingIds.length === 0) return new Map()
  const rows = await tx.$queryRaw<{ id: string; sum: bigint | null }[]>`
    SELECT e.booking_id AS id, SUM(e.amount_minor)::bigint AS sum
    FROM ${ORDER_ENTRIES}
    WHERE ${OF_THE_CENTRE} AND e.booking_id = ANY(${[...bookingIds]}::uuid[])
    GROUP BY e.booking_id`
  return keyedMap(bookingIds, rows, (minor) => Math.max(0, minor))
}

/** The charge of a booking with an unconfirmed card use is the desk's to resolve; a fee on it is still owed. */
const NOT_AWAITING_CARDS = Prisma.sql`NOT (p.purpose = 'charge' AND EXISTS (
  SELECT 1 FROM benefit_card_use u
  WHERE u.centre_id = e.centre_id AND u.booking_id = e.booking_id AND u.covered_minor IS NULL
    AND u.deleted_at IS NULL
))`

/** A past-due group of entries with something owed, and the profile that owes it. */
export interface OwedRow extends OutstandingRow {
  profileId: string
}

/**
 * One statement (payments design §2.2): the order entries grouped by (profile, due part, booking), of parts past due,
 * with Σ > 0, so overpaying one part never covers another. The charge of a booking with an unconfirmed card use is the
 * desk's to resolve, not the customer's debt (benefit-cards design §7.1); a fee on it is still owed.
 */
export async function owedRows(tx: TenantTx, profileIds: readonly string[], now: Date): Promise<OwedRow[]> {
  if (profileIds.length === 0) return []
  const rows = await tx.$queryRaw<(Omit<OwedRow, 'outstandingMinor'> & { sum: bigint })[]>`
    SELECT o.customer_profile_id AS "profileId", o.id AS "orderId", e.order_due_part_id AS "duePartId",
      e.booking_id AS "bookingId", SUM(e.amount_minor)::bigint AS sum
    FROM ${ORDER_ENTRIES} ${WITH_ORDER}
      JOIN sales_order_due_part p ON p.centre_id = e.centre_id AND p.id = e.order_due_part_id
    WHERE ${OF_THE_CENTRE}
      AND o.customer_profile_id = ANY(${[...profileIds]}::uuid[])
      AND p.due_at <= ${now}::timestamptz
      AND ${NOT_AWAITING_CARDS}
    GROUP BY o.customer_profile_id, o.id, e.order_due_part_id, e.booking_id
    HAVING SUM(e.amount_minor) > 0`
  return rows.map(({ sum, ...row }) => ({ ...row, outstandingMinor: minorOf(sum) }))
}

/** A past-due share of any customer of the centre, with its due time. */
export interface OpenItemRow extends OwedRow {
  dueAt: Date
}

/** Every past-due share of the centre, oldest first, one page and the total (payments design §2.11, "Nezaplaceno"). */
export async function openItems(
  tx: TenantTx,
  now: Date,
  page: { take: number; skip: number },
): Promise<{ rows: OpenItemRow[]; total: number }> {
  const rows = await tx.$queryRaw<(Omit<OpenItemRow, 'outstandingMinor'> & { sum: bigint; total: bigint })[]>`
    SELECT o.customer_profile_id AS "profileId", o.id AS "orderId", e.order_due_part_id AS "duePartId",
      e.booking_id AS "bookingId", p.due_at AS "dueAt", SUM(e.amount_minor)::bigint AS sum,
      COUNT(*) OVER ()::bigint AS total
    FROM ${ORDER_ENTRIES} ${WITH_ORDER}
      JOIN sales_order_due_part p ON p.centre_id = e.centre_id AND p.id = e.order_due_part_id
    WHERE ${OF_THE_CENTRE} AND p.due_at <= ${now}::timestamptz AND ${NOT_AWAITING_CARDS}
    GROUP BY o.customer_profile_id, o.id, e.order_due_part_id, e.booking_id, p.due_at
    HAVING SUM(e.amount_minor) > 0
    ORDER BY p.due_at, o.id, e.order_due_part_id, e.booking_id
    LIMIT ${page.take} OFFSET ${page.skip}`
  return {
    rows: rows.map(({ sum, total: _total, ...row }) => ({ ...row, outstandingMinor: minorOf(sum) })),
    total: rows[0] === undefined ? 0 : minorOf(rows[0].total),
  }
}

/** What was written off a booking's charge: credited to the order as `fee_waiver`, owed no more but never settled. */
export async function chargeWrittenOffByBooking(
  tx: TenantTx,
  bookingIds: readonly string[],
): Promise<Map<string, number>> {
  if (bookingIds.length === 0) return new Map()
  const rows = await tx.$queryRaw<{ id: string; sum: bigint | null }[]>`
    SELECT e.booking_id AS id, SUM(e.amount_minor)::bigint AS sum
    FROM ${ORDER_ENTRIES} ${WITH_TRANSACTION}
      JOIN sales_order_due_part p ON p.centre_id = e.centre_id AND p.id = e.order_due_part_id
    WHERE ${OF_THE_CENTRE} AND e.booking_id = ANY(${[...bookingIds]}::uuid[])
      AND t.kind = 'fee_waiver' AND p.purpose = 'charge'
    GROUP BY e.booking_id`
  return keyedMap(bookingIds, rows, negate)
}

/** What is outstanding per (order, due part, booking), due or not. */
export async function outstandingRows(
  tx: TenantTx,
  scope: { orderIds: readonly string[] } | { profileId: string },
): Promise<OutstandingRow[]> {
  const of =
    'orderIds' in scope
      ? Prisma.sql`o.id = ANY(${[...scope.orderIds]}::uuid[])`
      : Prisma.sql`o.customer_profile_id = ${scope.profileId}::uuid`
  const rows = await tx.$queryRaw<(Omit<OutstandingRow, 'outstandingMinor'> & { sum: bigint })[]>`
    SELECT o.id AS "orderId", e.order_due_part_id AS "duePartId", e.booking_id AS "bookingId",
      SUM(e.amount_minor)::bigint AS sum
    FROM ${ORDER_ENTRIES} ${WITH_ORDER}
    WHERE ${OF_THE_CENTRE} AND ${of} AND e.order_due_part_id IS NOT NULL
    GROUP BY o.id, e.order_due_part_id, e.booking_id
    HAVING SUM(e.amount_minor) > 0
    ORDER BY o.id, e.order_due_part_id, e.booking_id`
  return rows.map(({ sum, ...row }) => ({ ...row, outstandingMinor: minorOf(sum) }))
}

/** −Σ the customer's credit account (BKG-7, BKG-13); 0 without one. */
export async function creditBalance(tx: TenantTx, profileId: string): Promise<number> {
  const [row] = await tx.$queryRaw<{ sum: bigint | null }[]>`
    SELECT SUM(e.amount_minor)::bigint AS sum
    FROM ledger_entry e
      JOIN ledger_account a ON a.centre_id = e.centre_id AND a.id = e.account_id AND a.kind = 'customer_credit'
    WHERE ${OF_THE_CENTRE} AND a.customer_profile_id = ${profileId}::uuid`
  return negate(minorOf(row?.sum ?? null))
}

/** The entries of customers' own credit accounts, for the balance reads. */
const CREDIT_ENTRIES = Prisma.sql`ledger_entry e
  JOIN ledger_account a ON a.centre_id = e.centre_id AND a.id = e.account_id AND a.kind = 'customer_credit'`

/**
 * The balances of many profiles in one read (list rows, panels; credit design §2.2); every id is a key, 0 without an
 * account.
 */
export async function creditBalancesOf(tx: TenantTx, profileIds: readonly string[]): Promise<Map<string, number>> {
  if (profileIds.length === 0) return new Map()
  const rows = await tx.$queryRaw<{ id: string; sum: bigint | null }[]>`
    SELECT a.customer_profile_id AS id, SUM(e.amount_minor)::bigint AS sum
    FROM ${CREDIT_ENTRIES}
    WHERE ${OF_THE_CENTRE} AND a.customer_profile_id = ANY(${[...profileIds]}::uuid[])
    GROUP BY a.customer_profile_id`
  return keyedMap(profileIds, rows, negate)
}

/**
 * How long a gateway payment still counts as live (credit design §2.4): reconcile's window, so a stuck payment cannot pin
 * credit forever.
 */
const RESERVATION_WINDOW_MS = 8 * 24 * 60 * 60 * 1000

/**
 * The balance less what live gateway payments of the profile and its merged duplicates reserve (credit design §2.2, §8.4);
 * never below 0. A reservation has no release path because it needs none: a payment that stops being live stops counting.
 * One statement, so a reader sees one snapshot; `created_at` is a UTC `timestamp`, hence the `AT TIME ZONE`.
 */
export async function creditAvailable(tx: TenantTx, profileId: string, now: Date): Promise<number> {
  const liveSince = new Date(now.getTime() - RESERVATION_WINDOW_MS)
  const [row] = await tx.$queryRaw<{ balance: bigint | null; reserved: bigint | null }[]>`
    SELECT
      (SELECT SUM(e.amount_minor)::bigint
       FROM ${CREDIT_ENTRIES}
       WHERE ${OF_THE_CENTRE} AND a.customer_profile_id = ${profileId}::uuid) AS balance,
      (SELECT SUM(p.credit_reserved_minor)::bigint
       FROM payment p
       WHERE p.centre_id = app_current_centre_id()
         AND p.customer_profile_id IN (
           SELECT c.id FROM customer_profile c
           WHERE c.centre_id = app_current_centre_id()
             AND (c.id = ${profileId}::uuid OR c.merged_into_id = ${profileId}::uuid)
         )
         AND p.credit_reserved_minor > 0
         AND p.status IN ('created', 'pending')
         AND p.created_at > (${liveSince}::timestamptz AT TIME ZONE 'UTC')) AS reserved`
  return Math.max(0, negate(minorOf(row?.balance ?? null)) - minorOf(row?.reserved ?? null))
}
