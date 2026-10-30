import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { ExtendedPrismaClient } from '../../prisma/prisma.client'

/** The request's tenant transaction, as `TransactionHost.tx` hands it out (each module declares it locally). */
export type TenantTx = TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>['tx']

/**
 * CUS-4 (customers design §7.3, ADR draft B): the fixed, ordered list of merge steps, bound once in
 * `profile-merge.module.ts`. Each later card that owns rows of a customer (credit, passes, benefit cards, check-in, the
 * import) adds its step class there, as ADR-0038 binds closure impact.
 *
 * Binding contract for a step: it injects nothing (the transaction is an argument) and imports only pure helpers and
 * this port, so the binding module imports its class file only and no module cycle forms. It runs inside the merge
 * transaction after the duplicate is already merged (`mergedIntoId = survivorId`), both profiles exclusively locked.
 */
export const PROFILE_MERGE_STEPS = Symbol('PROFILE_MERGE_STEPS')

export interface ProfileMergeInput {
  survivorId: string
  duplicateId: string
  /** The `self` persons of both profiles; the duplicate's stays on it (append-only evidence, architect's call 9). */
  survivorPersonId: string
  duplicatePersonId: string
  now: Date
  /** The staff member's `UserAccount` id, for `updatedBy` (NFR-11). */
  actorAccountId: string
}

export interface ProfileMergeStep {
  /** Stable name, e.g. 'booking'; later 'credit', 'passes', 'benefit-cards', 'import'. */
  readonly name: string
  /** Read-only counts for the preview, e.g. `{ bookings: 3, orders: 3, watches: 0 }`. Equal to what `merge` returns. */
  preview(tx: TenantTx, input: ProfileMergeInput): Promise<Record<string, number>>
  /** Moves the duplicate's rows in the merge transaction; returns the same count names. Throws to roll back. */
  merge(tx: TenantTx, input: ProfileMergeInput): Promise<Record<string, number>>
}
