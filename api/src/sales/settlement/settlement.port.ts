import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { RefundTarget } from '../../../generated/prisma'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'

/** The request's tenant transaction, as `TransactionHost.tx` hands it out (each module declares it locally). */
export type TenantTx = TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>['tx']

/**
 * ADR draft B (customer-booking design §7.1): whether money was settled, is owed, is held as credit or was refunded is
 * answered here and nowhere else. Bound in `settlement.module.ts`: the interim binding until the ledger core (ADR-0005)
 * lands with the first card that posts money, which swaps `useClass` there and honours the design's posting contract.
 */
export const SETTLEMENT = Symbol('SETTLEMENT')

export interface Settlement {
  /** Minor units settled per order (payments, credit, passes, vouchers, benefit cards); every requested id is a key. */
  settled(tx: TenantTx, orderIds: readonly string[]): Promise<Map<string, number>>
  /**
   * Minor units settled per booking of a multi-court order (design §18.5): an order's settlements are allocated to its
   * bookings in display order, each up to its own line sum. Every requested id is a key.
   */
  settledByBooking(tx: TenantTx, bookingIds: readonly string[]): Promise<Map<string, number>>
  /** Σ outstanding due parts past their due time of the profile's orders (BKG-13 debt). */
  owedPastDue(tx: TenantTx, profileId: string, now: Date): Promise<number>
  /** The customer's credit balance (BKG-7 deposit). */
  creditBalance(tx: TenantTx, profileId: string): Promise<number>
  /** Returns the amount to the target; 'unsupported' when the target cannot be served yet. */
  refund(
    tx: TenantTx,
    req: { orderId: string; bookingId: string; amountMinor: number; target: RefundTarget },
  ): Promise<'done' | 'unsupported'>
  /** Whether `refund` would serve this now; read-only (the cancellation preview asks before the customer cancels). */
  canRefund(
    tx: TenantTx,
    req: { orderId: string; bookingId: string; amountMinor: number; target: RefundTarget },
  ): Promise<boolean>
  /** Hooks in the booking's transaction: the ledger binding posts here. */
  bookingConfirmed(tx: TenantTx, e: { orderId: string; totalMinor: number }): Promise<void>
  bookingCancelled(
    tx: TenantTx,
    e: { orderId: string; bookingId: string; feeMinor: number; refundMinor: number; feeDuePartId: string | null },
  ): Promise<void>
}
