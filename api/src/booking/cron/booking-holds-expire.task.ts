import { Injectable } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { CentreStatus } from '../../../generated/prisma'
import { CustomLogger } from '../../logging/logger.service'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { TenantDb } from '../../tenancy/tenant-db.service'
import { HoldExpiryService } from '../bookings/hold-expiry.service'

/** Stale holds expired per tenant transaction: a short transaction even after a long outage of the sweep. */
const BATCH_SIZE = 200

/**
 * Design §5.2 (ADR drafts A, F): the hold sweep, every minute. Correctness never depends on it (readers treat a stale
 * hold as expired, insert paths expire overlapping ones); it writes the statuses, events, orders and e-mails. Lists
 * the centres (`centre` is readable by `bts_app`, ADR-0010), skips suspended ones, and expires each centre's stale
 * holds in batches, each batch its own `TenantDb.run`, so a step never sees another centre's rows. Idempotent: every
 * update repeats `status = held AND holdExpiresAt ≤ now`. A centre that fails is logged and skipped; the run then
 * fails at the end (non-zero exit). Run by `src/cron/booking-holds-expire.ts`.
 */
@Injectable()
export class BookingHoldsExpireTask {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly tenantDb: TenantDb,
    private readonly holds: HoldExpiryService,
    private readonly logger: CustomLogger,
  ) {}

  async run(now: Date = new Date()): Promise<void> {
    const centres = await this.txHost.tx.centre.findMany({
      where: { deletedAt: null, status: CentreStatus.active },
      select: { id: true, timezone: true },
      orderBy: { slug: 'asc' },
    })
    let expired = 0
    const failed: string[] = []
    for (const centre of centres) {
      try {
        let found: number
        do {
          found = await this.tenantDb.run(centre.id, (tx) => this.holds.expireBatch(tx, centre, now, BATCH_SIZE))
          expired += found
        } while (found === BATCH_SIZE)
      } catch (err: unknown) {
        // One centre's failure never stops the others; the record names the centre only (no rows, no personal data).
        failed.push(centre.id)
        this.logger.error({
          message: 'Stale holds of a centre could not be expired',
          code: 'BOOKING_HOLDS_EXPIRE_FAILED',
          centreId: centre.id,
          reason: err instanceof Error ? err.name : 'unknown',
        })
      }
    }
    this.logger.log({
      message: 'Stale holds expired',
      code: 'BOOKING_HOLDS_EXPIRED',
      centres: centres.length,
      expired,
      failedCentres: failed.length,
    })
    // `runTask` logs it and exits non-zero, so the scheduler sees the failed run.
    if (failed.length > 0) throw new Error(`Stale holds could not be expired in ${String(failed.length)} centre(s).`)
  }
}
