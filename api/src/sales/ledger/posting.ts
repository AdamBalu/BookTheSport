import { HttpStatus } from '@nestjs/common'

import { ActorKind, Currency, LedgerAccountKind, LedgerTransactionKind, Tender } from '../../../generated/prisma'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import type { TenantTx } from '../settlement/settlement.port'

/** The centre's own accounts, one per kind (payments design §2.1): never versioned, never locked. */
type SystemAccountKind = Exclude<
  LedgerAccountKind,
  'order' | 'customer_credit' | 'benefit_provider' | 'gift_voucher' | 'pass'
>

/** The account an entry lands on: resolved, and created on first posting, by `postLedger`. */
export type AccountRef =
  | { kind: 'order'; orderId: string }
  | { kind: 'customer_credit'; profileId: string }
  | { kind: 'benefit_provider'; providerId: string }
  | { kind: 'pass'; passId: string }
  | { kind: 'gift_voucher'; voucherId: string }
  | { kind: 'system'; system: SystemAccountKind }

/** One signed amount, debit positive. An entry on an order names the due part and booking it was allocated to. */
export interface EntryDraft {
  account: AccountRef
  amountMinor: number
  orderDuePartId?: string
  bookingId?: string
}

export interface LedgerActor {
  kind: ActorKind
  staffId: string | null
}

export interface LedgerPosting {
  kind: LedgerTransactionKind
  actor: LedgerActor
  occurredAt: Date
  entries: readonly EntryDraft[]
}

/** An amount on the order's due part and booking, against revenue: Dr order / Cr revenue, or the reverse when negative. */
export function adjustmentEntries(
  orderId: string,
  duePart: { orderDuePartId: string; bookingId: string | null },
  amountMinor: number,
): EntryDraft[] {
  return [
    {
      account: { kind: 'order', orderId },
      amountMinor,
      orderDuePartId: duePart.orderDuePartId,
      ...(duePart.bookingId === null ? {} : { bookingId: duePart.bookingId }),
    },
    { account: { kind: 'system', system: 'revenue' }, amountMinor: -amountMinor },
  ]
}

/** `bookingConfirmed`, per booking: Dr order (its share of the charge part) / Cr revenue (payments design §2.3). */
export function chargeEntries(
  orderId: string,
  chargeDuePartId: string,
  bookings: readonly { bookingId: string | null; totalMinor: number }[],
): EntryDraft[] {
  return bookings.flatMap(({ bookingId, totalMinor }) =>
    adjustmentEntries(orderId, { orderDuePartId: chargeDuePartId, bookingId }, totalMinor),
  )
}

/**
 * A booking ended, by cancellation or no-show (payments design §2.3). `settledMinor` is what its entries settle after
 * any refund (S − R), `refundMinor` the refund (R). The charge share is written down by W = T − (S − R), the part of the
 * fee the money does not cover is D = F − min(F, S): the order then owes D and revenue keeps F, a fixed fee above the
 * total included. W is signed, and negative only if the booking was overpaid.
 */
export function writeDownOf(input: {
  totalMinor: number
  settledMinor: number
  refundMinor: number
  feeMinor: number
}): { writeDownMinor: number; debtMinor: number } {
  const { feeMinor } = input
  return {
    writeDownMinor: input.totalMinor - input.settledMinor,
    debtMinor: feeMinor - Math.min(feeMinor, input.settledMinor + input.refundMinor),
  }
}

/** W on the charge part and D on the fee part, both on the booking. */
export function writeDownEntries(
  orderId: string,
  bookingId: string,
  parts: { chargeDuePartId: string; feeDuePartId: string | null },
  amounts: { writeDownMinor: number; debtMinor: number },
): EntryDraft[] {
  const { writeDownMinor, debtMinor } = amounts
  if (debtMinor > 0 && parts.feeDuePartId === null) throw new Error('A fee left as debt needs its due part.')
  return [
    ...adjustmentEntries(orderId, { orderDuePartId: parts.chargeDuePartId, bookingId }, -writeDownMinor),
    ...(parts.feeDuePartId === null
      ? []
      : adjustmentEntries(orderId, { orderDuePartId: parts.feeDuePartId, bookingId }, debtMinor)),
  ]
}

/** `benefitCardsConfirmed`: Dr benefit_provider / Cr order, against the charge part; the undo passes the opposite sign. */
export function benefitEntries(
  orderId: string,
  duePart: { orderDuePartId: string; bookingId: string },
  providerId: string,
  coveredMinor: number,
): EntryDraft[] {
  return [
    { account: { kind: 'benefit_provider', providerId }, amountMinor: coveredMinor },
    { account: { kind: 'order', orderId }, amountMinor: -coveredMinor, ...duePart },
  ]
}

/**
 * Which account a tender debits and which kind of transaction it writes. Exhaustive: a new tender does not compile.
 * Credit debits the payer's own account (credit design §2.1) and a voucher its own (passes design §3), not the centre's.
 */
export function tenderPosting(tender: Tender): {
  account: SystemAccountKind | typeof LedgerAccountKind.customer_credit | typeof LedgerAccountKind.gift_voucher
  kind: LedgerTransactionKind
} {
  switch (tender) {
    case Tender.gateway:
      return { account: LedgerAccountKind.gateway_clearing, kind: LedgerTransactionKind.payment }
    case Tender.cash:
      return { account: LedgerAccountKind.cash, kind: LedgerTransactionKind.payment }
    case Tender.card_terminal:
      return { account: LedgerAccountKind.card_terminal, kind: LedgerTransactionKind.payment }
    case Tender.credit:
      return { account: LedgerAccountKind.customer_credit, kind: LedgerTransactionKind.credit_spend }
    case Tender.voucher:
      return { account: LedgerAccountKind.gift_voucher, kind: LedgerTransactionKind.voucher_redeem }
  }
}

/** The centre's account behind a tender. Credit and a voucher have none: they are posted to their owner, never to a tender. */
function outsideAccount(tender: Tender): SystemAccountKind {
  const { account } = tenderPosting(tender)
  if (account === LedgerAccountKind.customer_credit) throw new Error('Credit is posted to its payer, not to a tender.')
  if (account === LedgerAccountKind.gift_voucher) throw new Error('A voucher is posted to itself, not to a tender.')
  return account
}

/**
 * Money in (payments design §2.3): Dr the tender, Cr each order per part and booking. `roundingMinor` is signed, the sum
 * taken minus what the orders are credited: rounded down it is Dr `cash_rounding`, rounded up Cr, so the sum stays zero.
 */
export function paymentEntries(
  payment: { tender: Tender; amountMinor: number; roundingMinor: number },
  parts: readonly { orderId: string; orderDuePartId: string; bookingId: string | null; amountMinor: number }[],
): EntryDraft[] {
  return [
    { account: { kind: 'system', system: outsideAccount(payment.tender) }, amountMinor: payment.amountMinor },
    { account: { kind: 'system', system: LedgerAccountKind.cash_rounding }, amountMinor: 0 - payment.roundingMinor },
    ...parts.map((part): EntryDraft => ({
      account: { kind: 'order', orderId: part.orderId },
      amountMinor: 0 - part.amountMinor,
      orderDuePartId: part.orderDuePartId,
      ...(part.bookingId === null ? {} : { bookingId: part.bookingId }),
    })),
  ]
}

/** Money arrived for a top-up (credit design §5): Dr the order on its part / Cr the customer's credit; negative undoes it. */
export function creditTopUpEntries(
  orderId: string,
  orderDuePartId: string,
  profileId: string,
  amountMinor: number,
): EntryDraft[] {
  return [
    { account: { kind: 'order', orderId }, amountMinor, orderDuePartId },
    { account: { kind: 'customer_credit', profileId }, amountMinor: 0 - amountMinor },
  ]
}

/** Credit spent (credit design §5): Dr the customer's credit / Cr each order per part and booking. */
export function creditSpendEntries(
  profileId: string,
  parts: readonly { orderId: string; orderDuePartId: string; bookingId: string | null; amountMinor: number }[],
): EntryDraft[] {
  return [
    {
      account: { kind: 'customer_credit', profileId },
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

/** Credit lapsed (credit design §5): Dr the customer's credit / Cr `credit_breakage`; negative is the restore. */
export function creditExpiryEntries(profileId: string, amountMinor: number): EntryDraft[] {
  return [
    { account: { kind: 'customer_credit', profileId }, amountMinor },
    { account: { kind: 'system', system: LedgerAccountKind.credit_breakage }, amountMinor: 0 - amountMinor },
  ]
}

/** The balance paid out (credit design §2.7): Dr the customer's credit / Cr the payout's order; the `refund` follows. */
export function creditPayoutEntries(
  orderId: string,
  orderDuePartId: string,
  profileId: string,
  amountMinor: number,
): EntryDraft[] {
  return [
    { account: { kind: 'customer_credit', profileId }, amountMinor },
    { account: { kind: 'order', orderId }, amountMinor: 0 - amountMinor, orderDuePartId },
  ]
}

/** A debt written off (payments design §2.11): Dr `write_off`, Cr the order on that part and booking. */
export function writeOffEntries(
  orderId: string,
  shares: readonly { duePartId: string; bookingId: string | null; outstandingMinor: number }[],
): EntryDraft[] {
  return shares.flatMap((share): EntryDraft[] => [
    { account: { kind: 'system', system: LedgerAccountKind.write_off }, amountMinor: share.outstandingMinor },
    {
      account: { kind: 'order', orderId },
      amountMinor: 0 - share.outstandingMinor,
      orderDuePartId: share.duePartId,
      ...(share.bookingId === null ? {} : { bookingId: share.bookingId }),
    },
  ])
}

/** Where a refund lands: the tender's own account, the customer's credit, or the voucher it came from. */
export type RefundDestination = { tender: Tender } | { creditProfileId: string } | { voucherId: string }

const refundAccountOf = (to: RefundDestination): AccountRef => {
  if ('tender' in to) return { kind: 'system', system: outsideAccount(to.tender) }
  if ('voucherId' in to) return { kind: 'gift_voucher', voucherId: to.voucherId }
  return { kind: 'customer_credit', profileId: to.creditProfileId }
}

/**
 * A refund (payments design §2.3, plan P13): Dr the order where it was settled, Cr where it goes. `roundingMinor` is the
 * sum handed back minus the order money, so a cash refund rounded up is Dr `cash_rounding`, and refunding a rounded
 * payment whole nets that account to zero.
 */
export function refundEntries(
  refund: {
    orderId: string
    bookingId: string | null
    amountMinor: number
    shares: readonly { orderDuePartId: string; amountMinor: number }[]
  },
  to: RefundDestination,
  roundingMinor: number,
): EntryDraft[] {
  const account = refundAccountOf(to)
  return [
    ...refund.shares.map((share): EntryDraft => ({
      account: { kind: 'order', orderId: refund.orderId },
      amountMinor: share.amountMinor,
      orderDuePartId: share.orderDuePartId,
      ...(refund.bookingId === null ? {} : { bookingId: refund.bookingId }),
    })),
    { account, amountMinor: 0 - refund.amountMinor - roundingMinor },
    { account: { kind: 'system', system: LedgerAccountKind.cash_rounding }, amountMinor: roundingMinor },
  ]
}

/**
 * Credit a test payment's refund left, voided at the switch to live (credit design §2.9): Dr the customer's credit / Cr the
 * clearing account that test money sits on. The order is not touched: the refund already took the money off it.
 */
export function testRefundVoidEntries(profileId: string, amountMinor: number): EntryDraft[] {
  return [
    { account: { kind: 'customer_credit', profileId }, amountMinor },
    { account: { kind: 'system', system: LedgerAccountKind.gateway_clearing }, amountMinor: 0 - amountMinor },
  ]
}

/** A merge moves a duplicate's credit to the survivor (payments design §7.5): Dr the one, Cr the other. */
export function creditMoveEntries(fromProfileId: string, toProfileId: string, amountMinor: number): EntryDraft[] {
  return [
    { account: { kind: 'customer_credit', profileId: fromProfileId }, amountMinor },
    { account: { kind: 'customer_credit', profileId: toProfileId }, amountMinor: 0 - amountMinor },
  ]
}

/** Versioned accounts (payments design §2.1, ERD Choice 89): only what one customer or order owns. */
const VERSIONED: readonly LedgerAccountKind[] = [
  LedgerAccountKind.order,
  LedgerAccountKind.customer_credit,
  LedgerAccountKind.pass,
  LedgerAccountKind.gift_voucher,
]

/** The columns that identify an account. */
const accountColumns = (ref: AccountRef) => {
  const none = { orderId: null, customerProfileId: null, benefitProviderId: null, passId: null, giftVoucherId: null }
  switch (ref.kind) {
    case 'order':
      return { ...none, kind: LedgerAccountKind.order, orderId: ref.orderId }
    case 'customer_credit':
      return { ...none, kind: LedgerAccountKind.customer_credit, customerProfileId: ref.profileId }
    case 'benefit_provider':
      return { ...none, kind: LedgerAccountKind.benefit_provider, benefitProviderId: ref.providerId }
    case 'pass':
      return { ...none, kind: LedgerAccountKind.pass, passId: ref.passId }
    case 'gift_voucher':
      return { ...none, kind: LedgerAccountKind.gift_voucher, giftVoucherId: ref.voucherId }
    case 'system':
      return { ...none, kind: ref.system }
  }
}

/** An account as its row names it. */
export interface AccountColumns {
  kind: LedgerAccountKind
  orderId: string | null
  customerProfileId: string | null
  benefitProviderId: string | null
  passId: string | null
  giftVoucherId: string | null
}

export const keyOf = (a: AccountColumns): string =>
  [
    a.kind,
    a.orderId ?? '',
    a.customerProfileId ?? '',
    a.benefitProviderId ?? '',
    a.passId ?? '',
    a.giftVoucherId ?? '',
  ].join('|')

/** The reference an account's row stands for: what a posting read back from its entries names. */
export function accountRefOf(a: AccountColumns): AccountRef {
  if (a.orderId !== null) return { kind: 'order', orderId: a.orderId }
  if (a.customerProfileId !== null) return { kind: 'customer_credit', profileId: a.customerProfileId }
  if (a.benefitProviderId !== null) return { kind: 'benefit_provider', providerId: a.benefitProviderId }
  if (a.passId !== null) return { kind: 'pass', passId: a.passId }
  if (a.giftVoucherId !== null) return { kind: 'gift_voucher', voucherId: a.giftVoucherId }
  // ledger_account_owner: a row that names no owner is a system account.
  return { kind: 'system', system: a.kind as SystemAccountKind }
}

/**
 * Writes one balanced transaction (payments design §5.1, XC-10), in the caller's transaction; null when every amount is
 * 0. An unbalanced set is refused before the database. Accounts are created on first posting, under the partial uniques.
 * Owner accounts bump `version`: a concurrent posting makes this one lose with 409 `CONFLICT`. System and provider
 * accounts are never versioned, so parallel payments at one centre never conflict (ERD Choice 89).
 *
 * A function, not a service method, because a merge step injects nothing (plan P6): `LedgerService.post` delegates here.
 */
export async function postLedger(tx: TenantTx, t: LedgerPosting): Promise<{ transactionId: string } | null> {
  assertBalanced(t.entries)
  const entries = t.entries.filter((entry) => entry.amountMinor !== 0)
  if (entries.length === 0) return null
  const centre = await currentCentre(tx)
  const accounts = await resolveAccounts(tx, centre, entries)
  await bumpOwnerAccounts(tx, [...accounts.values()])
  const { id: transactionId } = await tx.ledgerTransaction.create({
    data: {
      centreId: centre.id,
      kind: t.kind,
      actorKind: t.actor.kind,
      actorStaffId: t.actor.staffId,
      currency: centre.currency,
      occurredAt: t.occurredAt,
    },
    select: { id: true },
  })
  await tx.ledgerEntry.createMany({
    data: entries.map((entry) => ({
      centreId: centre.id,
      transactionId,
      accountId: accountIdOf(accounts, entry.account),
      amountMinor: BigInt(entry.amountMinor),
      orderDuePartId: entry.orderDuePartId ?? null,
      bookingId: entry.bookingId ?? null,
    })),
  })
  return { transactionId }
}

function assertBalanced(entries: readonly EntryDraft[]): void {
  let sum = 0
  for (const { amountMinor } of entries) {
    if (!Number.isSafeInteger(amountMinor)) throw new Error('A ledger amount is a safe integer of minor units.')
    sum += amountMinor
  }
  if (sum !== 0) throw new Error(`A ledger transaction must sum to zero; this one sums to ${String(sum)}.`)
}

/** The transaction's centre, as RLS sees it: a posting never names a tenant of its own. */
export async function currentCentre(tx: TenantTx): Promise<{ id: string; currency: Currency }> {
  const [centre] = await tx.$queryRaw<{ id: string; currency: Currency }[]>`
    SELECT id, currency FROM centre WHERE id = app_current_centre_id()`
  if (centre === undefined) throw new Error('A ledger posting runs with a centre set.')
  return centre
}

interface ResolvedAccount {
  id: string
  kind: LedgerAccountKind
  version: number
}

async function resolveAccounts(
  tx: TenantTx,
  centre: { id: string; currency: Currency },
  entries: readonly EntryDraft[],
): Promise<Map<string, ResolvedAccount>> {
  const columns = entries.map(({ account }) => accountColumns(account))
  const wanted = new Map(columns.map((account) => [keyOf(account), account]))
  const read = async (): Promise<Map<string, ResolvedAccount>> => {
    const rows = await tx.ledgerAccount.findMany({
      where: { centreId: centre.id, OR: [...wanted.values()] },
      select: {
        id: true,
        kind: true,
        version: true,
        orderId: true,
        customerProfileId: true,
        benefitProviderId: true,
        passId: true,
        giftVoucherId: true,
      },
    })
    return new Map(rows.map((row) => [keyOf(row), row]))
  }
  const found = await read()
  const missing = [...wanted].filter(([key]) => !found.has(key)).map(([, account]) => account)
  if (missing.length === 0) return found
  // Two first postings may race: the partial uniques let one win, and the other reads its row.
  await tx.ledgerAccount.createMany({
    data: missing.map((account) => ({ ...account, centreId: centre.id, currency: centre.currency })),
    skipDuplicates: true,
  })
  return read()
}

const accountIdOf = (accounts: ReadonlyMap<string, ResolvedAccount>, ref: AccountRef): string => {
  const account = accounts.get(keyOf(accountColumns(ref)))
  if (account === undefined) throw new Error('A ledger account was not resolved.')
  return account.id
}

/** In id order, so two postings over the same accounts take their row locks alike. */
async function bumpOwnerAccounts(tx: TenantTx, accounts: readonly ResolvedAccount[]): Promise<void> {
  const owners = accounts.filter((a) => VERSIONED.includes(a.kind)).sort((a, b) => a.id.localeCompare(b.id))
  for (const { id, version } of owners) {
    const { count } = await tx.ledgerAccount.updateMany({
      where: { id, version },
      data: { version: { increment: 1 } },
    })
    if (count === 0)
      throw new AppException(HttpStatus.CONFLICT, ErrorCodeEnum.CONFLICT, 'The account changed in the meantime.')
  }
}
