import { Injectable } from '@nestjs/common'

import { PaymentStatus, Prisma } from '../../../generated/prisma'
import { logSafeReason } from '../../logging/log-safe-reason'
import { CustomLogger } from '../../logging/logger.service'
import { TenantDb } from '../../tenancy/tenant-db.service'
import { PaymentConfirmer } from '../payment-confirmer'

const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS
const DAY_MS = 24 * HOUR_MS
/** Payments design §5.5: at most this many asked per centre per run. */
const RECONCILE_BATCH = 100
/** A `created` older than this never reached the gateway, or its answer was lost: the attempt is over. */
const CREATED_FOR_MS = 5 * MINUTE_MS
/** How long a push gets before anyone asks, and how often in the first hour. */
const FIRST_HOUR_EVERY_MS = 2 * MINUTE_MS
const LATER_EVERY_MS = HOUR_MS
/** The same 8 days `protectingPaymentWhere` lets a live payment protect anything (plan P5). */
const GIVE_UP_AFTER_MS = 8 * DAY_MS
/** A payment given up on is money nobody can explain: it says so once a day until someone settles it by hand. */
const GIVEN_UP_LOG_EVERY_MS = DAY_MS

const ago = (now: Date, ms: number) => new Date(now.getTime() - ms)

/**
 * Who is due an ask, in the query, so the batch cannot fill with rows that aren't: every 2 min for the first hour, then
 * hourly up to 8 days (§5.5). `updatedAt` is the last ask: this step touches it, and so does the return page's refresh,
 * which asks too.
 */
const dueWhere = (now: Date): Prisma.PaymentWhereInput => ({
  status: PaymentStatus.pending,
  OR: [
    {
      createdAt: { gt: ago(now, HOUR_MS), lte: ago(now, FIRST_HOUR_EVERY_MS) },
      updatedAt: { lte: ago(now, FIRST_HOUR_EVERY_MS) },
    },
    {
      createdAt: { gte: ago(now, GIVE_UP_AFTER_MS), lte: ago(now, HOUR_MS) },
      updatedAt: { lte: ago(now, LATER_EVERY_MS) },
    },
  ],
})

/**
 * An attempt that ended during its start and could not be cancelled at the gateway (`PaymentsService.abandonAtGateway`),
 * the only ended row with a transaction id and no page: asked for the first hour, which outlasts the gateway's 30-minute
 * expiry. A `cancelled` answer changes nothing; `PAID` still wins (§5.3).
 */
const abandonedOpenWhere = (now: Date): Prisma.PaymentWhereInput => ({
  status: { in: [PaymentStatus.cancelled, PaymentStatus.failed] },
  providerTransactionId: { not: null },
  redirectUrl: null,
  createdAt: { gt: ago(now, HOUR_MS) },
  updatedAt: { lte: ago(now, FIRST_HOUR_EVERY_MS) },
})

/**
 * Payments design §5.5 step 1: a lost push costs a poll, never money. Each ask is `PaymentConfirmer.sync`, so reconcile
 * and a notification can't disagree. One payment the gateway won't answer about is logged and comes back in its band; it
 * never holds back the others. A suspended centre reconciles too: the money has already moved.
 */
@Injectable()
export class ReconcileStep {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly confirmer: PaymentConfirmer,
    private readonly logger: CustomLogger,
  ) {}

  /** Answers how many payments could not be asked about. */
  async run(centreId: string, now: Date = new Date()): Promise<number> {
    const paymentIds = await this.tenantDb.run(centreId, async (tx) => {
      await tx.payment.updateMany({
        where: { status: PaymentStatus.created, createdAt: { lte: ago(now, CREATED_FOR_MS) } },
        data: { status: PaymentStatus.failed },
      })
      await this.logGivenUp(centreId, tx, now)
      const due = await tx.payment.findMany({
        where: { OR: [dueWhere(now), abandonedOpenWhere(now)] },
        select: { id: true },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        take: RECONCILE_BATCH,
      })
      const ids = due.map(({ id }) => id)
      await tx.payment.updateMany({ where: { id: { in: ids } }, data: { updatedAt: now } })
      return ids
    })
    let failed = 0
    for (const paymentId of paymentIds)
      await this.confirmer.sync(centreId, paymentId, 'reconcile').catch((err: unknown) => {
        failed += 1
        this.logger.warn({
          message: 'The gateway did not answer about a payment.',
          code: 'PAYMENT_RECONCILE_FAILED',
          centreId,
          paymentId,
          reason: logSafeReason(err),
        })
      })
    return failed
  }

  private async logGivenUp(
    centreId: string,
    tx: Parameters<Parameters<TenantDb['run']>[1]>[0],
    now: Date,
  ): Promise<void> {
    const where = {
      status: PaymentStatus.pending,
      createdAt: { lt: ago(now, GIVE_UP_AFTER_MS) },
      updatedAt: { lte: ago(now, GIVEN_UP_LOG_EVERY_MS) },
    }
    const givenUp = await tx.payment.findMany({
      where,
      select: { id: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: RECONCILE_BATCH,
    })
    for (const { id: paymentId } of givenUp)
      this.logger.errorWithCapture({
        message: 'A payment is still pending after 8 days. Nothing asks about it any more.',
        code: 'PAYMENT_RECONCILE_GAVE_UP',
        centreId,
        paymentId,
      })
    await tx.payment.updateMany({ where: { id: { in: givenUp.map(({ id }) => id) } }, data: { updatedAt: now } })
  }
}
