import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { ClosureReasonKind } from '../../../generated/prisma'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'

/** The request's tenant transaction, as `TransactionHost.tx` hands it out (each module declares it locally). */
type TenantTx = TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>['tx']

/**
 * RES-7 (ADR-0038 draft): what a resource closure means for the bookings under it. Bound in `closure-impact.module.ts`;
 * customer-booking swaps the binding for its implementation. A closure never cancels or moves a booking.
 */
export const CLOSURE_IMPACT = Symbol('CLOSURE_IMPACT')

export interface ClosureWindow {
  resourceId: string
  startsAt: Date
  endsAt: Date
  /** The closure being edited: its own bookings' overlap is not "new". */
  excludeClosureId?: string
}

export interface SavedClosure extends ClosureWindow {
  closureId: string
  reasonKind: ClosureReasonKind
  reason: string
}

export interface ClosureImpact {
  /** Active bookings of the resource overlapping [startsAt, endsAt). Read-only. */
  countAffected(tx: TenantTx, window: ClosureWindow): Promise<number>
  /** In the closure's own transaction, after it is created or changed. Never cancels or moves a booking. */
  closureSaved(tx: TenantTx, closure: SavedClosure, previous: ClosureWindow | null): Promise<number>
  /** In the transaction that soft-deletes the closure. */
  closureRemoved(tx: TenantTx, closureId: string): Promise<void>
}
