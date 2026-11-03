import { ActorKind, LedgerTransactionKind } from '../../../generated/prisma'
import type { TenantTx } from '../settlement/settlement.port'
import { AccountRef, adjustmentEntries, chargeEntries, EntryDraft, LedgerPosting, postLedger } from './posting'

/*
 * Data migration design §7.2, plan P7: what is open at the cutover enters the ledger, and nothing earlier. Pure builders of
 * the same entries the native paths write, with the import as the actor: `LedgerSettlement.actor()` reads a request's
 * context, which a CLI hasn't got. The money paid in the old system lands on `migration_equity`, so every transaction still
 * sums to zero and Σ `migration_equity` stays the identity `verify` asserts.
 */

const IMPORT_ACTOR = { kind: ActorKind.import, staffId: null }

/** One booking's share of an order's charge part. */
export interface OpeningShare {
  bookingId: string
  amountMinor: number
}

/** `bookingConfirmed`'s entries for the future lines of one order: Dr order, Cr revenue, per booking. */
export const importedChargePosting = (
  orderId: string,
  chargeDuePartId: string,
  shares: readonly OpeningShare[],
  occurredAt: Date,
): LedgerPosting => ({
  kind: LedgerTransactionKind.order_charge,
  actor: IMPORT_ACTOR,
  occurredAt,
  entries: chargeEntries(
    orderId,
    chargeDuePartId,
    shares.map(({ bookingId, amountMinor }) => ({ bookingId, totalMinor: amountMinor })),
  ),
})

const settlementEntries = (orderId: string, chargeDuePartId: string, shares: readonly OpeningShare[]): EntryDraft[] =>
  shares.flatMap(({ bookingId, amountMinor }): EntryDraft[] => [
    { account: { kind: 'system', system: 'migration_equity' }, amountMinor },
    { account: { kind: 'order', orderId }, amountMinor: 0 - amountMinor, orderDuePartId: chargeDuePartId, bookingId },
  ])

/**
 * Money paid in the old system: Dr `migration_equity`, Cr the order **per part and booking**, or `settledByBooking` reads 0
 * and a paid booking shows unpaid (plan review focus 8). Negative takes it back.
 */
export const importedSettlementPosting = (
  orderId: string,
  chargeDuePartId: string,
  shares: readonly OpeningShare[],
  occurredAt: Date,
): LedgerPosting => ({
  kind: LedgerTransactionKind.imported_settlement,
  actor: IMPORT_ACTOR,
  occurredAt,
  entries: settlementEntries(orderId, chargeDuePartId, shares),
})

/**
 * Design §5.3: a re-run posts the difference of a changed booking, `order_adjustment` on the charge share and
 * `imported_settlement` with the opposite signs on the order. Nothing is overwritten: the sums stay the source's figures.
 */
export const deltaPosting = (
  orderId: string,
  chargeDuePartId: string,
  delta: { bookingId: string; chargeMinor: number; settledMinor: number },
  occurredAt: Date,
): LedgerPosting[] => {
  const { bookingId, chargeMinor, settledMinor } = delta
  return [
    {
      kind: LedgerTransactionKind.order_adjustment,
      actor: IMPORT_ACTOR,
      occurredAt,
      entries: adjustmentEntries(orderId, { orderDuePartId: chargeDuePartId, bookingId }, chargeMinor),
    },
    importedSettlementPosting(orderId, chargeDuePartId, [{ bookingId, amountMinor: settledMinor }], occurredAt),
  ]
}

/**
 * Design §7.2: credit the customer held at the cutover, Dr `migration_equity`, Cr `customer_credit`. Negative is a delta down,
 * and it reaches only an account holding nothing but opening entries (§5.3), so the "never below 0" guard can't fire.
 */
export const openingCreditPosting = (profileId: string, amountMinor: number, occurredAt: Date): LedgerPosting => ({
  kind: LedgerTransactionKind.opening_balance,
  actor: IMPORT_ACTOR,
  occurredAt,
  entries: [
    { account: { kind: 'system', system: 'migration_equity' }, amountMinor },
    { account: { kind: 'customer_credit', profileId }, amountMinor: 0 - amountMinor },
  ],
})

/** Design §7.2: a debt at the cutover, Dr the order on its due part, Cr `migration_equity`. Negative is a delta down. */
export const openingDebtPosting = (
  debt: { orderId: string; duePartId: string; bookingId: string | null },
  amountMinor: number,
  occurredAt: Date,
): LedgerPosting => ({
  kind: LedgerTransactionKind.opening_balance,
  actor: IMPORT_ACTOR,
  occurredAt,
  entries: [
    {
      account: { kind: 'order', orderId: debt.orderId },
      amountMinor,
      orderDuePartId: debt.duePartId,
      ...(debt.bookingId === null ? {} : { bookingId: debt.bookingId }),
    },
    { account: { kind: 'system', system: 'migration_equity' }, amountMinor: 0 - amountMinor },
  ],
})

/**
 * Design §7.2, passes design §9.5: what a voucher or a pass with value still holds at the cutover, Dr `migration_equity`, Cr the
 * holding's own account, so a later use behaves exactly as a sold one's. Negative is a delta down, and it reaches only an account
 * holding nothing but opening entries (§5.3), so the "never past zero" guard can't fire.
 */
export const openingHoldingPosting = (
  holding: Extract<AccountRef, { kind: 'pass' | 'gift_voucher' }>,
  amountMinor: number,
  occurredAt: Date,
): LedgerPosting => ({
  kind: LedgerTransactionKind.opening_balance,
  actor: IMPORT_ACTOR,
  occurredAt,
  entries: [
    { account: { kind: 'system', system: 'migration_equity' }, amountMinor },
    { account: holding, amountMinor: 0 - amountMinor },
  ],
})

/** `LedgerService.post` is this same function: a step is plain data and injects nothing (design §7.7). */
export const postOpening = (tx: TenantTx, posting: LedgerPosting): Promise<unknown> => postLedger(tx, posting)
