import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { ClosureReasonKind } from '../../../generated/prisma'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'

/** The request's tenant transaction, as `TransactionHost.tx` hands it out (each module declares it locally). */
type TenantTx = TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>['tx']

/**
 * RES-7 (ADR-0038 draft): what a resource closure means for the bookings under it. Bound in `closure-impact.module.ts`;
 * customer-booking swaps the binding for its implementation. A closure never cancels or moves a booking.
 *
 * Binding contract for an implementation: it injects only global providers (the transaction host, the logger, …), and
 * the binding module imports only the implementation's own class file, never a module. `ClosureImpactModule` is global
 * and imported by `CatalogueModule`; importing the booking module (or any module that imports the catalogue) there
 * would close a module cycle.
 */
export const CLOSURE_IMPACT = Symbol('CLOSURE_IMPACT')

export interface ClosureWindow {
  resourceId: string
  startsAt: Date
  endsAt: Date
  /**
   * The closure being edited (`GET /resource-closures/impact` from the edit dialog, or an unchanged `PATCH`).
   * Informational only: `countAffected` still answers the **total** of active bookings overlapping the window, those
   * already under this closure included, never only the newly affected ones. Who is newly affected (and e-mailed) is
   * `closureSaved`'s business, from its `previous` window.
   */
  excludeClosureId?: string
}

export interface SavedClosure extends ClosureWindow {
  closureId: string
  reasonKind: ClosureReasonKind
  reason: string
}

/**
 * The binding contract of design §6 (ADR-0038 draft). A booking is **affected** by a closure window when all hold:
 * - its status is not `cancelled`, `expired`, `completed` or `no_show`;
 * - `origin <> imported_history`;
 * - `deleted_at IS NULL`;
 * - `tstzrange(starts_at, ends_at) && tstzrange(window.startsAt, window.endsAt)` (both half-open, `[)`).
 *
 * No method ever changes a booking's status, cancels or moves a booking (RES-7); the reception flag is derived from the
 * overlap (ERD Choice 35), never stored.
 */
export interface ClosureImpact {
  /** The total of affected bookings of `window.resourceId` in the window. Read-only. */
  countAffected(tx: TenantTx, window: ClosureWindow): Promise<number>
  /** `countAffected` for many windows in one query (a closures list page): one count per window, in their order. */
  countAffectedMany(tx: TenantTx, windows: ClosureWindow[]): Promise<number[]>
  /**
   * In the closure's own transaction, after it is created or changed. Writes one `NotificationOutbox` row per newly
   * affected booking (affected now, not under `previous`): kind `resource_closure`, `dedupeKey =
   * resource_closure:<closureId>:<bookingId>`, payload ids only `{ closureId, bookingId }`, so an edited closure e-mails
   * only the newly affected. Returns the **total** of affected bookings under the saved window, equal to
   * `countAffected` for that window (the answer's `affectedBookingCount`).
   */
  closureSaved(tx: TenantTx, closure: SavedClosure, previous: ClosureWindow | null): Promise<number>
  /** In the transaction that soft-deletes the closure; the derived flags end with it. */
  closureRemoved(tx: TenantTx, closureId: string): Promise<void>
}
