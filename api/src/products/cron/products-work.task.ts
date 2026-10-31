import { Injectable } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { CentreStatus } from '../../../generated/prisma'
import { CustomLogger } from '../../logging/logger.service'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { TenantDb } from '../../tenancy/tenant-db.service'
import { VoucherIssuer } from '../vouchers/voucher-issuer.service'

/** Passes design §8.5: at most this many vouchers per centre per run. */
const PREPARE_BATCH = 50
/** Passes design §2.6: a failure is pruned after an hour, well past the 20 minutes a block looks back. */
const ATTEMPT_KEPT_MS = 60 * 60_000

interface PreparedVouchers {
  prepared: number
  failed: number
}

const NOTHING_PREPARED: PreparedVouchers = { prepared: 0, failed: 0 }

/**
 * Passes design §8.5 (ADR-0057): the products worker, every 5 minutes, per centre, with each step in its own
 * `TenantDb.run` and rendering outside any. A suspended centre prepares nothing but is still pruned. A centre that fails
 * is logged by id and skipped, and the run then exits non-zero. Run by `src/cron/products-work.ts`. V11 adds the
 * `membership_expiry` step between the two.
 */
@Injectable()
export class ProductsWorkTask {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly tenantDb: TenantDb,
    private readonly issuer: VoucherIssuer,
    private readonly logger: CustomLogger,
  ) {}

  async run(now: Date = new Date()): Promise<void> {
    const centres = await this.txHost.tx.centre.findMany({
      where: { deletedAt: null },
      select: { id: true, status: true },
      orderBy: { slug: 'asc' },
    })
    let prepared = 0
    let pruned = 0
    let failed = 0
    for (const { id: centreId, status } of centres) {
      try {
        const vouchers = status === CentreStatus.active ? await this.prepareVouchers(centreId, now) : NOTHING_PREPARED
        prepared += vouchers.prepared
        pruned += await this.pruneAttempts(centreId, now)
        if (vouchers.failed > 0) failed += 1
      } catch (err: unknown) {
        failed += 1
        this.logger.error({
          message: 'The products work of a centre failed',
          code: 'PRODUCTS_WORK_CENTRE_FAILED',
          centreId,
          reason: err instanceof Error ? err.name : 'unknown',
        })
      }
    }
    this.logger.log({
      message: 'Products work done',
      code: 'PRODUCTS_WORK_DONE',
      centres: centres.length,
      prepared,
      pruned,
      failedCentres: failed,
    })
    // `runTask` logs it and exits non-zero, so the scheduler sees the failed run.
    if (failed > 0) throw new Error(`Products work failed in ${String(failed)} centre(s).`)
  }

  /** One voucher that fails is logged and comes back next run; it never holds back the others. */
  private async prepareVouchers(centreId: string, now: Date): Promise<PreparedVouchers> {
    const rows = await this.tenantDb.run(centreId, (tx) =>
      tx.giftVoucher.findMany({
        where: { codeHash: null, voidedAt: null },
        select: { id: true },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        take: PREPARE_BATCH,
      }),
    )
    let prepared = 0
    let failed = 0
    for (const { id } of rows) {
      try {
        if (await this.issuer.prepare(centreId, id, now)) prepared += 1
      } catch (err: unknown) {
        failed += 1
        this.logger.error({
          message: 'A gift voucher could not be prepared',
          code: 'VOUCHER_PREPARE_FAILED',
          centreId,
          voucherId: id,
          reason: err instanceof Error ? err.name : 'unknown',
        })
      }
    }
    return { prepared, failed }
  }

  private async pruneAttempts(centreId: string, now: Date): Promise<number> {
    const { count } = await this.tenantDb.run(centreId, (tx) =>
      tx.codeAttempt.deleteMany({ where: { createdAt: { lt: new Date(now.getTime() - ATTEMPT_KEPT_MS) } } }),
    )
    return count
  }
}
