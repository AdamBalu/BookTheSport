import type { LedgerTransactionKind } from '../../../generated/prisma'
import type { AccountRef, EntryDraft } from './posting'

/*
 * The postings of passes design §3, pure: each builds the entries `LedgerService.post` writes, debit positive and summing
 * to zero. A `pass` or `gift_voucher` account's natural balance is negative, what the centre owes, and the guard
 * `ledger_credit_not_negative` keeps it from going past zero.
 */

const REVENUE: AccountRef = { kind: 'system', system: 'revenue' }

/** What a sale is of. A membership has no account of its own: it earns on sale, and its free-time pass holds no value. */
type SoldHolding =
  { kind: 'pass'; passId: string } | { kind: 'gift_voucher'; voucherId: string } | { kind: 'membership' }

const accountOf = (holding: SoldHolding): AccountRef => (holding.kind === 'membership' ? REVENUE : holding)

interface HoldingAmount {
  orderId: string
  orderDuePartId: string
  holding: SoldHolding
  amountMinor: number
}

/** A product's line on an order, no booking: Dr order, Cr the holding. A voucher's kind is its own. */
export function saleEntries(sale: HoldingAmount): { kind: LedgerTransactionKind; entries: EntryDraft[] } {
  const { orderId, orderDuePartId, holding, amountMinor } = sale
  return {
    kind: holding.kind === 'gift_voucher' ? 'voucher_issue' : 'order_charge',
    entries: [
      { account: { kind: 'order', orderId }, amountMinor, orderDuePartId },
      { account: accountOf(holding), amountMinor: 0 - amountMinor },
    ],
  }
}

/**
 * A pass covers a booking, one `pass_settlement` per booking: Dr `pass` the uses' value `v`, Cr the order the covered `c`,
 * and revenue takes the difference, either way, so what the booking earned is `v` and the order reads settled in full. A
 * free-time pass has `v` 0: its account never opens, because `postLedger` drops a zero before resolving accounts.
 */
export function passSettlementEntries(input: {
  orderId: string
  duePart: { orderDuePartId: string; bookingId: string }
  passId: string
  coveredMinor: number
  valueMinor: number
}): EntryDraft[] {
  const { orderId, duePart, passId, coveredMinor, valueMinor } = input
  return [
    { account: { kind: 'pass', passId }, amountMinor: valueMinor },
    { account: REVENUE, amountMinor: coveredMinor - valueMinor },
    { account: { kind: 'order', orderId }, amountMinor: 0 - coveredMinor, ...duePart },
  ]
}

/** A voucher pays: Dr `gift_voucher` the sum, Cr each order per part and booking, as `paymentEntries` allocates them. */
export function voucherRedeemEntries(
  voucherId: string,
  parts: readonly { orderId: string; orderDuePartId: string; bookingId: string | null; amountMinor: number }[],
): EntryDraft[] {
  return [
    {
      account: { kind: 'gift_voucher', voucherId },
      amountMinor: parts.reduce((sum, part) => sum + part.amountMinor, 0),
    },
    ...parts.map((part): EntryDraft => ({
      account: { kind: 'order', orderId: part.orderId },
      amountMinor: 0 - part.amountMinor,
      orderDuePartId: part.orderDuePartId,
      ...(part.bookingId === null ? {} : { bookingId: part.bookingId }),
    })),
  ]
}

/** A use with no booking, or the admin's `adjust`: Dr `pass`, Cr revenue, the value only. Negative gives value back. */
export function deskDrawEntries(passId: string, valueMinor: number): EntryDraft[] {
  return [
    { account: { kind: 'pass', passId }, amountMinor: valueMinor },
    { account: REVENUE, amountMinor: 0 - valueMinor },
  ]
}

/** A void, as `order_adjustment`: Dr the holding, or revenue for a membership, Cr the order. A `refund` follows it. */
export function voidEntries(input: HoldingAmount): EntryDraft[] {
  const { orderId, orderDuePartId, holding, amountMinor } = input
  return [
    { account: accountOf(holding), amountMinor },
    { account: { kind: 'order', orderId }, amountMinor: 0 - amountMinor, orderDuePartId },
  ]
}

/**
 * An imported holding voided (passes design §8.4): what it still holds goes back against its opening, Dr the holding, Cr
 * `migration_equity`. No order and no revenue, since nothing was paid here. Under `order_adjustment`, as every void, never
 * `opening_balance`: Σ those is the figure a repeat load compares, so a void written as one would read as a delta to post back.
 */
export function importedVoidEntries(
  holding: Extract<AccountRef, { kind: 'pass' | 'gift_voucher' }>,
  amountMinor: number,
) {
  const entries: EntryDraft[] = [
    { account: holding, amountMinor },
    { account: { kind: 'system', system: 'migration_equity' }, amountMinor: 0 - amountMinor },
  ]
  return entries
}

/** The opposite signs of entries read back with `tenderEntriesOf`, never recomputed. */
export function reversalEntries(entries: readonly EntryDraft[]): EntryDraft[] {
  return entries.map((entry) => ({ ...entry, amountMinor: 0 - entry.amountMinor }))
}
