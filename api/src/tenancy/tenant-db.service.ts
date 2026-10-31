import { Injectable } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { ExtendedPrismaClient } from '../prisma/prisma.client'
import { PlatformStepStore } from './platform-step.store'

type TenantTx = TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>['tx']

/**
 * ADR-0010: one transaction that runs as the non-owner role `bts_app` with `app.centre_id` set, so forced row level
 * security applies even when the connection logs in as the owner by mistake. Used per request by
 * `TenantTransactionInterceptor`, and directly by guards, jobs and steps that must run outside a request transaction.
 */
@Injectable()
export class TenantDb {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly platformStep: PlatformStepStore,
  ) {}

  /** `options.timeout`: only for a step that must stay one transaction and is measured to need more than the default. */
  run<T>(centreId: string, fn: (tx: TenantTx) => Promise<T>, options?: { timeout: number }): Promise<T> {
    // ADR-0031 draft: a platform step and a tenant step never nest; each is its own transaction on its own client.
    if (this.platformStep.isActive()) {
      throw new Error('TenantDb.run cannot run inside PlatformDb.run.')
    }
    // Joining an outer transaction would switch its centre half-way: fail closed instead.
    if (this.txHost.isTransactionActive()) {
      throw new Error('TenantDb.run cannot be nested in another transaction.')
    }
    const step = async () => {
      await this.txHost.tx.$executeRaw`SET LOCAL ROLE bts_app`
      await this.txHost.tx.$executeRaw`SELECT set_config('app.centre_id', ${centreId}, true)`
      return fn(this.txHost.tx)
    }
    return options ? this.txHost.withTransaction(options, step) : this.txHost.withTransaction(step)
  }
}
