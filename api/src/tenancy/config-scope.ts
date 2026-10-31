import { Injectable } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { Currency } from '../../generated/prisma'
import { ActorContextStore } from '../auth/authorization/actor-context.store'
import { ExtendedPrismaClient } from '../prisma/prisma.client'
import { CentreContextStore } from './centre-context.store'

type TenantTx = TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>['tx']

/**
 * The resolved centre, the acting staff member and the one configuration write lock of a centre (pricing design §2.5,
 * ADR-0047). Catalogue and pricing writes share the lock, so a price list never sees an activity, a resource or
 * a customer group change under it. `CatalogueScope` delegates to it, `PricingScope` composes it.
 */
@Injectable()
export class ConfigScope {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly centres: CentreContextStore,
    private readonly actors: ActorContextStore,
  ) {}

  centreId(): string {
    const centre = this.centres.get()
    if (!centre) throw new Error('A configuration route needs a resolved centre (CentreScope required).')
    return centre.id
  }

  currency(): Currency {
    const centre = this.centres.get()
    if (!centre) throw new Error('A configuration route needs a resolved centre (CentreScope required).')
    return centre.currency
  }

  /** The acting staff member's UserAccount id: the `updatedBy` of every write (NFR-11). */
  updatedBy(): string {
    const { staff } = this.actors.get()
    if (!staff) throw new Error('A configuration route needs a staff actor (Access.staff).')
    return staff.userAccountId
  }

  /**
   * Serialises the centre's configuration writes until the request transaction ends: limits, name rules and the rules
   * between items (archived parents, overlapping lists) are checked and written without a concurrent write in between.
   */
  async lock(): Promise<void> {
    await this.txHost.tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${this.lockKey()}, 0))`
  }

  /**
   * The shared side of `lock()` (customers design §2.4): a membership grant never races a group archive or a validity
   * recompute, which keep taking the exclusive lock, while grants never serialise against each other.
   */
  async lockShared(): Promise<void> {
    await this.txHost.tx.$executeRaw`SELECT pg_advisory_xact_lock_shared(hashtextextended(${this.lockKey()}, 0))`
  }

  /**
   * `lockShared` on the caller's transaction and centre, for a write with no request of its own to resolve them from: a
   * sale fulfilled from a payment's notification (passes design §8.2).
   */
  async lockSharedOn(tx: TenantTx, centreId: string): Promise<void> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock_shared(hashtextextended(${`config:${centreId}`}, 0))`
  }

  private lockKey(): string {
    return `config:${this.centreId()}`
  }
}
