import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { RefundReason, RefundTarget } from '../../../generated/prisma'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'

/** The request's tenant transaction, as `TransactionHost.tx` hands it out (each module declares it locally). */
export type TenantTx = TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>['tx']

/**
 * ADR draft B (customer-booking design §7.1): whether money was settled, is owed, is held as credit or was refunded is
 * answered here and nowhere else. Bound in `settlement.module.ts` to the ledger (ADR-0005, payments design §2.2, §2.3).
 */
export const SETTLEMENT = Symbol('SETTLEMENT')

/** A due part with an outstanding amount: what of it the settlements do not cover. */
export interface OutstandingDuePart {
  duePartId: string
  /** The booking, when one booking is all that is owed of the part; null otherwise. */
  bookingId: string | null
  outstandingMinor: number
}

/** What is outstanding of one booking's share of a due part: the ledger's order entries, grouped. */
export interface OutstandingRow {
  orderId: string
  duePartId: string
  bookingId: string | null
  outstandingMinor: number
}

/** Who asks for a refund (payments design §2.7): staff present can hand cash back, a web page cannot. */
export type RefundInitiator = 'customer' | 'staff' | 'system'

/** Where a refund goes and why, as its initiator chose. */
export interface RefundChoice {
  target: RefundTarget
  reason: RefundReason
  note: string | null
}

/** `SETTLEMENT.refund`'s request (payments design §2.7). `staffId` and `updatedBy` name who asked, null for the system. */
export interface RefundRequest extends RefundChoice {
  orderId: string
  bookingId: string
  amountMinor: number
  initiator: RefundInitiator
  staffId: string | null
  updatedBy: string | null
}

/** A refund by the tender of the money behind it, as the previews show it (payments design §4). */
export interface RefundSplit {
  gatewayMinor: number
  cashMinor: number
  terminalMinor: number
  /** Goes back on the voucher, whatever the target says. */
  voucherMinor: number
  /** Goes to credit whatever the target says: credit money, a dead voucher's, money from the old system. */
  creditMinor: number
  /** Of `creditMinor`, what was paid in the old system (data-migration design §7.4): the reason a dialog gives for it. */
  importedMinor: number
}

/** A booking's fee parts on the ledger: a fee taken from what was paid has none, and owes nothing. */
export interface FeeBalance {
  outstandingMinor: number
  waivedMinor: number
}

/** What credit and the gateway settled on a booking, each net of what its refunds took back. */
export interface PaidBy {
  creditMinor: number
  gatewayMinor: number
}

export interface Settlement {
  /** Minor units settled per order (payments, credit, passes, vouchers, benefit cards); every requested id is a key. */
  settled(tx: TenantTx, orderIds: readonly string[]): Promise<Map<string, number>>
  /**
   * Minor units settled per booking of a multi-court order (design §18.5): an order's settlements are allocated to its
   * bookings in display order, each up to its own line sum, once at posting. A cancelled booking with a kept fee reads
   * the fee. Every requested id is a key.
   */
  settledByBooking(tx: TenantTx, bookingIds: readonly string[]): Promise<Map<string, number>>
  /** "Zaplaceno kreditem" and "Zaplaceno online" (credit design §11). */
  paidByOf(tx: TenantTx, bookingId: string): Promise<PaidBy>
  /** What the customer can pay online on one order: the sum `POST /me/orders/:orderId/payments` charges (BKG-5). */
  payableOf(tx: TenantTx, orderId: string): Promise<number>
  /** `payableOf` for a page of orders, in one read. Every requested id is a key. */
  payableByOrder(tx: TenantTx, orderIds: readonly string[]): Promise<Map<string, number>>
  /**
   * What a booking still owes (payments design §2.2): max(0, Σ all its entries), so exact after a write-down. Only for
   * ended bookings; an active booking's outstanding is total − settled, which equals it. Every requested id is a key.
   */
  outstandingByBooking(tx: TenantTx, bookingIds: readonly string[]): Promise<Map<string, number>>
  /**
   * What was written off each booking's charge (payments design §2.11): owed no more, though never settled, so a played
   * booking written off stops needing the desk. Every requested id is a key.
   */
  chargeWrittenOffByBooking(tx: TenantTx, bookingIds: readonly string[]): Promise<Map<string, number>>
  /** What each booking's fee parts still owe and what was written off them (payments design §2.11). Every id is a key. */
  feeBalanceByBooking(tx: TenantTx, bookingIds: readonly string[]): Promise<Map<string, FeeBalance>>
  /** Σ what is owed of due parts past their due time, charges and fees, of the profile's orders (BKG-13 debt). */
  owedPastDue(tx: TenantTx, profileId: string, now: Date): Promise<number>
  /** `owedPastDue` for many profiles in a fixed number of reads (search hits, list rows); every id is a key. */
  owedPastDueOf(tx: TenantTx, profileIds: readonly string[], now: Date): Promise<Map<string, number>>
  /** What each booking owes past due: its share of `owedPastDue`, a share of an imported debt too. Every id is a key. */
  owedByBooking(tx: TenantTx, bookingIds: readonly string[], now: Date): Promise<Map<string, number>>
  /**
   * Per booking: what its booker owes past due on anything except this booking's own share (CHK-2 "debt", check-in
   * design §7.2): `owedPastDue`'s rows without the booking's own; every booking id is a key.
   */
  otherDebtMany(
    tx: TenantTx,
    items: readonly { bookingId: string; profileId: string }[],
    now: Date,
  ): Promise<Map<string, number>>
  /** The customer's credit balance: for display and the erasure blocker only (credit design §2.2). */
  creditBalance(tx: TenantTx, profileId: string): Promise<number>
  /** The balance less what live gateway payments reserve (credit design §2.2): what the BKG-7 deposit and a spend read. */
  creditAvailable(tx: TenantTx, profileId: string, now: Date): Promise<number>
  /** What the customer has topped up in total, net of reversals: the top-up rule's `first_booking` reads it (plan §1). */
  creditToppedUp(tx: TenantTx, profileId: string): Promise<number>
  /** `creditBalance` for many profiles in one read (list rows, panels); every id is a key. */
  creditBalancesOf(tx: TenantTx, profileIds: readonly string[]): Promise<Map<string, number>>
  /**
   * The past-due parts `owedPastDue` sums, each with what is still outstanding of it (only > 0), so the desk lists the
   * unpaid items without deciding itself what counts (customers design §2.3, §7.2). Σ outstanding = `owedPastDue`.
   */
  outstandingPastDue(tx: TenantTx, profileId: string, now: Date): Promise<OutstandingDuePart[]>
  /**
   * Returns the amount to the target, in the booking's transaction: one `Refund` per payment, newest money first
   * (payments design §2.7). 'unsupported' when `canRefund` says no; nothing is written then.
   */
  refund(tx: TenantTx, req: RefundRequest): Promise<'done' | 'unsupported'>
  /** Whether `refund` would serve this now; read-only (the cancellation preview asks before the customer cancels). */
  canRefund(
    tx: TenantTx,
    req: Pick<RefundRequest, 'orderId' | 'bookingId' | 'amountMinor' | 'target' | 'initiator'>,
  ): Promise<boolean>
  /** A refund of the booking by the tender of the money behind it (the three previews). Read-only. */
  refundSplit(tx: TenantTx, req: { bookingId: string; amountMinor: number }): Promise<RefundSplit>
  /** The credit notes of the booking's refunds handed back at once. Call last: the number's row stays locked to commit. */
  issueRefundDocuments(tx: TenantTx, e: { orderId: string; bookingId: string }): Promise<void>
  /**
   * Hooks in the booking's transaction: the ledger binding posts here (payments design §2.3: a cancelled booking writes
   * its charge share down, so `owedPastDue` never counts the share of a cancelled or expired booking).
   */
  bookingConfirmed(tx: TenantTx, e: { orderId: string; totalMinor: number }): Promise<void>
  /** What `bookingConfirmed` would charge now: the order's bookings' current price lines. */
  orderTotal(tx: TenantTx, orderId: string): Promise<number>
  bookingCancelled(
    tx: TenantTx,
    e: { orderId: string; bookingId: string; feeMinor: number; refundMinor: number; feeDuePartId: string | null },
  ): Promise<void>
  /**
   * A move re-priced the booking (reception-calendar design §2.4, §7.1): the ledger binding posts the delta to the
   * order account (Dr order / Cr revenue for a positive delta, the reverse for a negative one; the refund itself is
   * `refund`).
   */
  bookingMoved(
    tx: TenantTx,
    e: { orderId: string; bookingId: string; fromTotalMinor: number; toTotalMinor: number; chargeDuePartId: string },
  ): Promise<void>
  /**
   * A no-show ended the booking (reception-calendar design §2.5, §7.1): posted like a cancellation without a refund
   * request of its own (the charge part written down by its outstanding, the fee charged to the fee part).
   */
  bookingNoShow(
    tx: TenantTx,
    e: { orderId: string; bookingId: string; feeMinor: number; refundMinor: number; feeDuePartId: string | null },
  ): Promise<void>
  /**
   * Cards confirmed at check-in (benefit-cards design §5.4, §7.1). Posting contract for the ledger binding: posts
   * `benefit_settlement`, Dr `benefit_provider` (the provider's account) / Cr `order`, for `coveredMinor` against the
   * charge part. `owedPastDue` must not count the charge part of a booking with an unconfirmed use: an ended, unverified
   * benefit booking is the desk's to resolve, not the customer's debt.
   */
  benefitCardsConfirmed(
    tx: TenantTx,
    e: { orderId: string; bookingId: string; providerId: string; coveredMinor: number },
  ): Promise<void>
  /** The same check-in was undone: the ledger binding reverses `benefitCardsConfirmed`'s posting. */
  benefitCardsUndone(
    tx: TenantTx,
    e: { orderId: string; bookingId: string; providerId: string; coveredMinor: number },
  ): Promise<void>
}
