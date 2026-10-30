import { Inject, Injectable } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { Prisma } from '../../../generated/prisma'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { PlatformStepStore } from '../../tenancy/platform-step.store'
import { PLATFORM_PRISMA_CLIENT } from './platform-prisma.client'

/** A transaction of the platform client, as `$transaction` hands it to its callback. */
export type PlatformTx = Parameters<Parameters<ExtendedPrismaClient['$transaction']>[0]>[0]

interface PlatformDbOptions {
  isolationLevel?: Prisma.TransactionIsolationLevel
  /** Prisma's interactive-transaction limits (defaults 2 s / 5 s); a data job raises them for its long steps. */
  maxWait?: number
  timeout?: number
}

/**
 * ADR-0031 draft: one step of a platform request, a transaction of `PLATFORM_PRISMA_CLIENT` as `bts_platform`
 * (`SET LOCAL ROLE` is a no-op on the real login and keeps the PGlite superuser honest, like `TenantDb`). It never
 * nests with `TenantDb.run`, in either direction: a platform request is a sequence of steps, never one inside another.
 *
 * The step flag lives in a child CLS context, so work *started* inside `fn` (a background job, an un-awaited promise)
 * inherits it and every later step there is refused as nested. Start such work between steps, or in its own context
 * (`cls.run({ ifNested: 'override' }, …)`, as `DataJobRunner` does).
 */
@Injectable()
export class PlatformDb {
  constructor(
    @Inject(PLATFORM_PRISMA_CLIENT) private readonly client: ExtendedPrismaClient,
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly platformStep: PlatformStepStore,
  ) {}

  run<T>(fn: (tx: PlatformTx) => Promise<T>, opts: PlatformDbOptions = {}): Promise<T> {
    if (this.txHost.isTransactionActive() || this.platformStep.isActive()) {
      throw new Error('PlatformDb.run cannot be nested in another transaction.')
    }
    const { isolationLevel, maxWait, timeout } = opts
    return this.platformStep.during(() =>
      this.client.$transaction(
        async (tx) => {
          await tx.$executeRaw`SET LOCAL ROLE bts_platform`
          return fn(tx)
        },
        {
          ...(isolationLevel ? { isolationLevel } : {}),
          ...(maxWait === undefined ? {} : { maxWait }),
          ...(timeout === undefined ? {} : { timeout }),
        },
      ),
    )
  }
}
