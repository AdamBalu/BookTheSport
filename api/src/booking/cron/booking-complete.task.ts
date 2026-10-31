import { Injectable } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { CentreStatus } from '../../../generated/prisma'
import { CustomLogger } from '../../logging/logger.service'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { TenantDb } from '../../tenancy/tenant-db.service'
import { BookingCompletionService, CompletionCursor } from '../completion/booking-completion.service'

/** Bookings read per tenant transaction: a short transaction even after a long outage of the sweep. */
const BATCH_SIZE = 200

/**
 * Check-in design §2.4, §5.4 (CHK-0): the completion sweep, every 5 minutes. Lists the centres (`centre` is readable by
 * `bts_app`, ADR-0010), skips suspended ones, and walks each centre's candidates by a keyset cursor, each batch its own
 * `TenantDb.run`, so a booking that stays open is read once per run and the loop always ends. Idempotent: a completed
 * booking is no longer a candidate. A centre that fails is logged and skipped; the run then fails at the end (non-zero
 * exit). Run by `src/cron/booking-complete.ts`.
 */
@Injectable()
export class BookingCompleteTask {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly tenantDb: TenantDb,
    private readonly completion: BookingCompletionService,
    private readonly logger: CustomLogger,
  ) {}

  async run(now: Date = new Date()): Promise<void> {
    const centres = await this.txHost.tx.centre.findMany({
      where: { deletedAt: null, status: CentreStatus.active },
      select: { id: true },
      orderBy: { slug: 'asc' },
    })
    let completed = 0
    const failed: string[] = []
    for (const centre of centres) {
      try {
        completed += await this.completeCentre(centre.id, now)
      } catch (err: unknown) {
        // One centre's failure never stops the others; the record names the centre only (no rows, no personal data).
        failed.push(centre.id)
        this.logger.error({
          message: 'Ended bookings of a centre could not be completed',
          code: 'BOOKING_COMPLETE_FAILED',
          centreId: centre.id,
          reason: err instanceof Error ? err.name : 'unknown',
        })
      }
    }
    this.logger.log({
      message: 'Ended bookings completed',
      code: 'BOOKINGS_COMPLETED',
      centres: centres.length,
      completed,
      failedCentres: failed.length,
    })
    // `runTask` logs it and exits non-zero, so the scheduler sees the failed run.
    if (failed.length > 0) throw new Error(`Bookings could not be completed in ${String(failed.length)} centre(s).`)
  }

  private async completeCentre(centreId: string, now: Date): Promise<number> {
    let completed = 0
    let cursor: CompletionCursor | null = null
    do {
      const batch: Awaited<ReturnType<BookingCompletionService['completeBatch']>> = await this.tenantDb.run(
        centreId,
        (tx) => this.completion.completeBatch(tx, now, cursor, BATCH_SIZE),
      )
      completed += batch.completed
      cursor = batch.next
    } while (cursor !== null)
    return completed
  }
}
