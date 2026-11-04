import { LedgerTransactionKind, Prisma } from '../../../generated/prisma'
import type { FeeBalance, OutstandingRow, PaidBy, TenantTx } from '../settlement/settlement.port'
import { AccountColumns, accountRefOf, EntryDraft, keyOf } from './posting'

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

/** What these orders hold beyond what they owe: Σ max(0, −Σ all an order's entries). A void's failed refund leaves this. */
export async function overpaidOf(tx: TenantTx, orderIds: readonly string[]): Promise<number> {
  if (orderIds.length === 0) return 0
  const rows = await tx.$queryRaw<{ sum: bigint | null }[]>`
    SELECT SUM(e.amount_minor)::bigint AS sum
    FROM ${ORDER_ENTRIES}
    WHERE ${OF_THE_CENTRE} AND a.order_id = ANY(${[...orderIds]}::uuid[])
    GROUP BY a.order_id`
  return rows.reduce((total, row) => total + Math.max(0, negate(minorOf(row.sum))), 0)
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
  dueAt: Date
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
      e.booking_id AS "bookingId", p.due_at AS "dueAt", SUM(e.amount_minor)::bigint AS sum
    FROM ${ORDER_ENTRIES} ${WITH_ORDER}
      JOIN sales_order_due_part p ON p.centre_id = e.centre_id AND p.id = e.order_due_part_id
    WHERE ${OF_THE_CENTRE}
      AND o.customer_profile_id = ANY(${[...profileIds]}::uuid[])
      AND p.due_at <= ${now}::timestamptz
      AND ${NOT_AWAITING_CARDS}
    GROUP BY o.customer_profile_id, o.id, e.order_due_part_id, e.booking_id, p.due_at
    HAVING SUM(e.amount_minor) > 0`
  return rows.map(({ sum, ...row }) => ({ ...row, outstandingMinor: minorOf(sum) }))
}

/**
 * `owedRows` by booking: what each booking owes past due, over the very rows `owedPastDue` sums, so what a booking says and
 * the customer's total agree. Every id is a key.
 */
export async function owedByBooking(
  tx: TenantTx,
  bookingIds: readonly string[],
  now: Date,
): Promise<Map<string, number>> {
  if (bookingIds.length === 0) return new Map()
  const rows = await tx.$queryRaw<{ id: string; sum: bigint | null }[]>`
    SELECT owed.id, SUM(owed.sum)::bigint AS sum
    FROM (
      SELECT e.booking_id AS id, SUM(e.amount_minor)::bigint AS sum
      FROM ${ORDER_ENTRIES}
        JOIN sales_order_due_part p ON p.centre_id = e.centre_id AND p.id = e.order_due_part_id
      WHERE ${OF_THE_CENTRE}
        AND e.booking_id = ANY(${[...bookingIds]}::uuid[])
        AND p.due_at <= ${now}::timestamptz
        AND ${NOT_AWAITING_CARDS}
      GROUP BY e.order_due_part_id, e.booking_id
      HAVING SUM(e.amount_minor) > 0
    ) owed
    GROUP BY owed.id`
  return keyedMap(bookingIds, rows, (minor) => minor)
}

/** A past-due share of any customer of the centre, with its due time. */
export type OpenItemRow = OwedRow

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

/**
 * The booking's fee parts as they stand: what is still owed of them, and what `fee_waiver` took off them, so a payment and
 * a write-off each take their own share. Every id is a key, 0 and 0 without a fee part.
 */
export async function feeBalanceByBooking(
  tx: TenantTx,
  bookingIds: readonly string[],
): Promise<Map<string, FeeBalance>> {
  const balances = new Map<string, FeeBalance>(bookingIds.map((id) => [id, { outstandingMinor: 0, waivedMinor: 0 }]))
  if (bookingIds.length === 0) return balances
  const rows = await tx.$queryRaw<{ id: string; sum: bigint | null; waived: bigint | null }[]>`
    SELECT e.booking_id AS id, SUM(e.amount_minor)::bigint AS sum,
      (SUM(e.amount_minor) FILTER (WHERE t.kind = 'fee_waiver'))::bigint AS waived
    FROM ${ORDER_ENTRIES} ${WITH_TRANSACTION}
      JOIN sales_order_due_part p ON p.centre_id = e.centre_id AND p.id = e.order_due_part_id
    WHERE ${OF_THE_CENTRE} AND e.booking_id = ANY(${[...bookingIds]}::uuid[]) AND p.purpose = 'fee'
    GROUP BY e.booking_id`
  for (const row of rows)
    balances.set(row.id, {
      outstandingMinor: Math.max(0, minorOf(row.sum)),
      waivedMinor: negate(minorOf(row.waived)),
    })
  return balances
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

/**
 * What the customer can pay online on one order (BKG-5, payments design §2.12): every share still owed, due or not, less
 * the charge of a booking whose cards the desk has yet to resolve (benefit-cards design §7.1).
 */
export function payableRows(tx: TenantTx, orderId: string): Promise<OutstandingRow[]> {
  return payableRowsOf(tx, [orderId])
}

/** `payableRows` summed per order, in one read (a page of bookings); every id is a key, 0 with nothing to pay. */
export async function payableByOrder(tx: TenantTx, orderIds: readonly string[]): Promise<Map<string, number>> {
  const payable = new Map(orderIds.map((id) => [id, 0]))
  if (orderIds.length === 0) return payable
  for (const { orderId, outstandingMinor } of await payableRowsOf(tx, orderIds))
    payable.set(orderId, (payable.get(orderId) ?? 0) + outstandingMinor)
  return payable
}

async function payableRowsOf(tx: TenantTx, orderIds: readonly string[]): Promise<OutstandingRow[]> {
  const rows = await tx.$queryRaw<(Omit<OutstandingRow, 'outstandingMinor'> & { sum: bigint })[]>`
    SELECT o.id AS "orderId", e.order_due_part_id AS "duePartId", e.booking_id AS "bookingId",
      SUM(e.amount_minor)::bigint AS sum
    FROM ${ORDER_ENTRIES} ${WITH_ORDER}
      JOIN sales_order_due_part p ON p.centre_id = e.centre_id AND p.id = e.order_due_part_id
    WHERE ${OF_THE_CENTRE} AND o.id = ANY(${[...orderIds]}::uuid[]) AND ${NOT_AWAITING_CARDS}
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

/**
 * What the customer has topped up in total (centre booking rules plan §1): every `credit_top_up` posting on their own
 * credit, net of its reversals (a voided test top-up takes itself back). Bonus, refunds and opening balances are not
 * top-ups.
 */
export async function creditToppedUp(tx: TenantTx, profileId: string): Promise<number> {
  const [row] = await tx.$queryRaw<{ sum: bigint | null }[]>`
    SELECT SUM(e.amount_minor)::bigint AS sum
    FROM ledger_entry e
      JOIN ledger_account a ON a.centre_id = e.centre_id AND a.id = e.account_id AND a.kind = 'customer_credit'
      ${WITH_TRANSACTION}
    WHERE ${OF_THE_CENTRE} AND a.customer_profile_id = ${profileId}::uuid AND t.kind = 'credit_top_up'`
  return Math.max(0, negate(minorOf(row?.sum ?? null)))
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
export async function creditAvailable(
  tx: TenantTx,
  profileId: string,
  now: Date,
  reservations: 'all' | 'real_money' = 'all',
): Promise<number> {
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
         AND (${reservations} = 'all' OR p.test_mode = false)
         AND p.status IN ('created', 'pending')
         AND p.created_at > (${liveSince}::timestamptz AT TIME ZONE 'UTC')) AS reserved`
  return Math.max(0, negate(minorOf(row?.balance ?? null)) - minorOf(row?.reserved ?? null))
}

/**
 * When test money was overtaken by real money, or null (payments design §3, §5.3, credit design §2.9): the centre went live,
 * once and for good, on whichever of its account rows, archived or not. Every row since carries the same time. `FOR SHARE`
 * until commit: a switch running now holds the row, and is seen as live here once it commits.
 */
export async function gatewayWentLive(tx: TenantTx): Promise<Date | null> {
  const accounts = await tx.$queryRaw<{ went_live_at: Date | string | null }[]>`
    SELECT went_live_at FROM payment_gateway_account
    WHERE centre_id = app_current_centre_id()
    FOR SHARE`
  // Read here, not in the WHERE: a filter on the column would skip the very row a running switch is writing, and not wait.
  const went = accounts.find(({ went_live_at }) => went_live_at !== null)?.went_live_at
  return went ? new Date(went) : null
}

/** −Σ one holding's accounts per id: what it still holds, 0 without entries. The column is one of two fixed names. */
async function holdingBalances(tx: TenantTx, column: Prisma.Sql, ids: readonly string[]): Promise<Map<string, number>> {
  if (ids.length === 0) return new Map()
  const rows = await tx.$queryRaw<{ id: string; sum: bigint | null }[]>`
    SELECT ${column} AS id, SUM(e.amount_minor)::bigint AS sum
    FROM ledger_entry e JOIN ledger_account a ON a.centre_id = e.centre_id AND a.id = e.account_id
    WHERE ${OF_THE_CENTRE} AND ${column} = ANY(${[...ids]}::uuid[])
    GROUP BY ${column}`
  return keyedMap(ids, rows, negate)
}

/** What each pass account still holds, per pass (passes design §3): positive, a free-time pass reads 0. */
export function passBalances(tx: TenantTx, passIds: readonly string[]): Promise<Map<string, number>> {
  return holdingBalances(tx, Prisma.sql`a.pass_id`, passIds)
}

/**
 * What a desk draw took off a pass, read back from its posting by the instant it was made: not always a use's value, as the
 * last use takes what is left on the account (E18). 0 when it posted nothing, as a use with no value behind it does.
 */
export async function passDrawnAt(tx: TenantTx, passId: string, occurredAt: Date): Promise<number> {
  const entry = await tx.ledgerEntry.findFirst({
    where: {
      account: { passId },
      amountMinor: { gt: 0 },
      transaction: { kind: LedgerTransactionKind.pass_settlement, occurredAt },
    },
    orderBy: { id: 'desc' },
    select: { amountMinor: true },
  })
  return Number(entry?.amountMinor ?? 0)
}

/** What each voucher still holds, per voucher (passes design §3), before any live reservation. */
export function voucherBalances(tx: TenantTx, voucherIds: readonly string[]): Promise<Map<string, number>> {
  return holdingBalances(tx, Prisma.sql`a.gift_voucher_id`, voucherIds)
}

/** What a voucher can spend now (passes design §4.1): its balance less what live gateway payments reserve, never below 0. */
export async function voucherAvailable(tx: TenantTx, voucherId: string, now: Date): Promise<number> {
  const liveSince = new Date(now.getTime() - RESERVATION_WINDOW_MS)
  const [row] = await tx.$queryRaw<{ reserved: bigint | null }[]>`
    SELECT SUM(p.reserved_voucher_minor)::bigint AS reserved
    FROM payment p
    WHERE p.centre_id = app_current_centre_id() AND p.reserved_voucher_id = ${voucherId}::uuid
      AND p.status IN ('created', 'pending')
      AND p.created_at > (${liveSince}::timestamptz AT TIME ZONE 'UTC')`
  const balance = (await voucherBalances(tx, [voucherId])).get(voucherId) ?? 0
  return Math.max(0, balance - minorOf(row?.reserved ?? null))
}

/** The uses live gateway payments reserve, per allowance (passes design §4.1): what a pass has less these is available. */
export async function reservedUsesOf(
  tx: TenantTx,
  allowanceIds: readonly string[],
  now: Date,
): Promise<Map<string, number>> {
  if (allowanceIds.length === 0) return new Map()
  const liveSince = new Date(now.getTime() - RESERVATION_WINDOW_MS)
  const rows = await tx.$queryRaw<{ id: string; sum: bigint | null }[]>`
    SELECT p.reserved_allowance_id AS id, SUM(p.reserved_uses)::bigint AS sum
    FROM payment p
    WHERE p.centre_id = app_current_centre_id() AND p.reserved_allowance_id = ANY(${[...allowanceIds]}::uuid[])
      AND p.status IN ('created', 'pending')
      AND p.created_at > (${liveSince}::timestamptz AT TIME ZONE 'UTC')
    GROUP BY p.reserved_allowance_id`
  return new Map(rows.map((row) => [row.id, minorOf(row.sum)]))
}

/** From the entries on the booking's order account, through the payment behind each: its own, or the one a refund is of. */
export async function paidByOf(tx: TenantTx, bookingId: string): Promise<PaidBy> {
  const rows = await tx.$queryRaw<{ tender: string; sum: bigint | null }[]>`
    SELECT p.tender::text AS tender, SUM(e.amount_minor)::bigint AS sum
    FROM ${ORDER_ENTRIES} ${WITH_TRANSACTION}
      LEFT JOIN payment_refund r ON r.centre_id = e.centre_id
        AND t.id IN (r.ledger_transaction_id, r.reversal_transaction_id)
      JOIN payment p ON p.centre_id = e.centre_id AND (p.ledger_transaction_id = t.id OR p.id = r.payment_id)
    WHERE ${OF_THE_CENTRE} AND e.booking_id = ${bookingId}::uuid AND p.tender IN ('credit', 'gateway')
    GROUP BY p.tender`
  const of = (tender: string) => negate(minorOf(rows.find((row) => row.tender === tender)?.sum ?? null))
  return { creditMinor: of('credit'), gatewayMinor: of('gateway') }
}

/** What a booking's pass and voucher stand at, read back from its entries (passes design §5). */
export interface TenderEntries {
  /** Every `pass_settlement` of the booking, reversals included, oldest first. */
  passTransactionIds: string[]
  /** What the pass settled on the booking's order: the covered amount `c`, not the value of the uses. */
  passMinor: number
  /** What voucher money settled on the booking's order, net of what its refunds took back, wherever they went. */
  voucherMinor: number
  /** The pass settlements as they stand, netted per account, part and booking: `reversalEntries` undoes exactly this. */
  entries: EntryDraft[]
}

/** A voucher's money comes back as a `refund` on its `Payment`, to the voucher or, once it expired, to credit. */
const IS_VOUCHER_MONEY = Prisma.sql`(t.kind = 'voucher_redeem' OR (t.kind = 'refund' AND EXISTS (
  SELECT 1 FROM payment_refund r JOIN payment p ON p.centre_id = r.centre_id AND p.id = r.payment_id
  WHERE r.centre_id = e.centre_id AND p.tender = 'voucher'
    AND t.id IN (r.ledger_transaction_id, r.reversal_transaction_id)
)))`

/** Reversals read this, never a recomputed value: a residual draw or a price edited since cannot make them drift. */
export async function tenderEntriesOf(tx: TenantTx, bookingId: string): Promise<TenderEntries> {
  const rows = await tx.$queryRaw<
    (AccountColumns & {
      transactionId: string
      orderDuePartId: string | null
      bookingId: string | null
      amount: bigint
    })[]
  >`
    SELECT e.transaction_id AS "transactionId", e.order_due_part_id AS "orderDuePartId", e.booking_id AS "bookingId",
      e.amount_minor AS amount, a.kind, a.order_id AS "orderId", a.customer_profile_id AS "customerProfileId",
      a.benefit_provider_id AS "benefitProviderId", a.pass_id AS "passId", a.gift_voucher_id AS "giftVoucherId"
    FROM ledger_entry e
      JOIN ledger_account a ON a.centre_id = e.centre_id AND a.id = e.account_id
      ${WITH_TRANSACTION}
    WHERE ${OF_THE_CENTRE} AND t.kind = 'pass_settlement' AND e.transaction_id IN (
      SELECT o.transaction_id FROM ledger_entry o
      WHERE o.centre_id = e.centre_id AND o.booking_id = ${bookingId}::uuid
    )
    ORDER BY e.id`
  const netted = new Map<string, EntryDraft>()
  let passMinor = 0
  for (const row of rows) {
    const amountMinor = minorOf(row.amount)
    if (row.kind === 'order' && row.bookingId === bookingId) passMinor -= amountMinor
    const key = [keyOf(row), row.orderDuePartId ?? '', row.bookingId ?? ''].join('|')
    netted.set(key, {
      account: accountRefOf(row),
      amountMinor: (netted.get(key)?.amountMinor ?? 0) + amountMinor,
      ...(row.orderDuePartId === null ? {} : { orderDuePartId: row.orderDuePartId }),
      ...(row.bookingId === null ? {} : { bookingId: row.bookingId }),
    })
  }
  const [voucher] = await tx.$queryRaw<{ sum: bigint | null }[]>`
    SELECT SUM(e.amount_minor)::bigint AS sum
    FROM ${ORDER_ENTRIES} ${WITH_TRANSACTION}
    WHERE ${OF_THE_CENTRE} AND e.booking_id = ${bookingId}::uuid AND ${IS_VOUCHER_MONEY}`
  return {
    passTransactionIds: [...new Set(rows.map((row) => row.transactionId))],
    passMinor,
    voucherMinor: negate(minorOf(voucher?.sum ?? null)),
    entries: [...netted.values()].filter((entry) => entry.amountMinor !== 0),
  }
}
