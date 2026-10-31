import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { Language } from '../../generated/prisma'
import { ExtendedPrismaClient } from '../prisma/prisma.client'

/** The request's tenant transaction, as `TransactionHost.tx` hands it out (each module declares it locally). */
export type TenantTx = TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>['tx']

/** What one owner of a person's rows refuses an erasure for; the caller decides per mode (design §2.3.1). */
export interface StepBlocker {
  blocker: string
  count: number
}

export interface PersonalDataInput {
  /** The survivor first, then its merged duplicates. */
  profileIds: readonly string[]
  personIds: readonly string[]
  /** The survivor's login; null for a walk-in. */
  accountId: string | null
  /** The fixed name an anonymised person takes, in the centre's default language (design §2.2). */
  label: { firstName: string; lastName: string }
  /** The centre's default language, which an anonymised profile takes. */
  language: Language
  /** The centre's, for what ends on a local date (a pass's last day). */
  timezone: string
  now: Date
}

/**
 * GDPR-1 (customer-data-gdpr design §7.1, the ADR-0060 pattern): the fixed, ordered list of steps, bound once in
 * `personal-data-steps.module.ts`, one per owner of a person's rows: booking, payments, products, then customer (last,
 * because it clears the link the others read). Later cards that own such rows (credit, passes and memberships, the
 * import) add theirs.
 *
 * Binding contract for a step: it injects nothing (the transaction is an argument) and imports only pure helpers and
 * this port, so the binding module imports its class file only and no module cycle forms.
 */
export const PERSONAL_DATA_STEPS = Symbol('PERSONAL_DATA_STEPS')

export interface PersonalDataStep {
  readonly name: string
  blockers(tx: TenantTx, input: PersonalDataInput): Promise<StepBlocker[]>
  export(tx: TenantTx, input: PersonalDataInput): Promise<Record<string, unknown[]>>
  erase(tx: TenantTx, input: PersonalDataInput): Promise<Record<string, number>>
}
