import { Injectable } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { CentreStatus } from '../../../generated/prisma'
import { CustomLogger } from '../../logging/logger.service'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { BillingDocumentsRenderStep } from '../documents/billing-documents-render.step'
import { RefundSender } from '../refunds/refund-sender'
import { ReconcileStep } from './reconcile.step'

/**
 * Payments design §5.5 (ADR-0057): the payments worker, every minute, per centre, with each step in its own `TenantDb.run`
 * and every external call outside: reconcile first, so a payment it settles has its document rendered in the same run,
 * then the refunds, so an accepted one's credit note does too. A centre that is not active reconciles and renders too: only
 * the part that moves money waits. A centre that fails is logged by id and skipped, and the run
 * then exits non-zero. Run by `src/cron/payments-work.ts`.
 */
@Injectable()
export class PaymentsWorkTask {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly reconcile: ReconcileStep,
    private readonly refunds: RefundSender,
    private readonly render: BillingDocumentsRenderStep,
    private readonly logger: CustomLogger,
  ) {}

  async run(now: Date = new Date()): Promise<void> {
    const centres = await this.txHost.tx.centre.findMany({
      where: { deletedAt: null },
      select: { id: true, status: true },
      orderBy: { slug: 'asc' },
    })
    let failed = 0
    for (const { id: centreId, status } of centres) {
      try {
        const reconcileFailed = await this.reconcile.run(centreId, now)
        const sendFailed = status === CentreStatus.active ? await this.refunds.run(centreId, now) : 0
        const renderFailed = await this.render.run(centreId, now)
        if (reconcileFailed + sendFailed + renderFailed > 0) {
          failed += 1
          this.logger.error({
            message: 'The payments work of a centre failed',
            code: 'PAYMENTS_WORK_CENTRE_FAILED',
            centreId,
            reason: 'step_items_failed',
          })
        }
      } catch (err: unknown) {
        failed += 1
        this.logger.error({
          message: 'The payments work of a centre failed',
          code: 'PAYMENTS_WORK_CENTRE_FAILED',
          centreId,
          reason: err instanceof Error ? err.name : 'unknown',
        })
      }
    }
    this.logger.log({
      message: 'Payments work done',
      code: 'PAYMENTS_WORK_DONE',
      centres: centres.length,
      failedCentres: failed,
    })
    // `runTask` logs it and exits non-zero, so the scheduler sees the failed run.
    if (failed > 0) throw new Error(`Payments work failed in ${String(failed)} centre(s).`)
  }
}
