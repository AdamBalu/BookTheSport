import { Injectable } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { CentreStatus } from '../../../generated/prisma'
import { CustomLogger } from '../../logging/logger.service'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { TenantDb } from '../../tenancy/tenant-db.service'
import { BookingReminders } from '../notifications/booking-reminders'

/**
 * Notifications design §2.6: the reminder sweep, every 5 minutes. Lists the centres (`centre` is readable by `bts_app`,
 * ADR-0010), skips suspended ones and those with Rezervace off (centre modules design §8), and writes each centre's due
 * reminders in its own `TenantDb.run` at its current lead. Idempotent through the outbox's dedupe key. A centre that fails is logged and skipped; the run then fails at the
 * end (non-zero exit). Run by `src/cron/booking-reminders.ts`.
 */
@Injectable()
export class BookingRemindersTask {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly tenantDb: TenantDb,
    private readonly reminders: BookingReminders,
    private readonly logger: CustomLogger,
  ) {}

  async run(now: Date = new Date()): Promise<void> {
    const centres = await this.txHost.tx.centre.findMany({
      where: { deletedAt: null, status: CentreStatus.active, moduleReservations: true },
      select: { id: true },
      orderBy: { slug: 'asc' },
    })
    let written = 0
    const failed: string[] = []
    for (const { id } of centres) {
      try {
        written += await this.tenantDb.run(id, async (tx) => {
          const { reminderLeadHours: lead } = await tx.centreSettings.findUniqueOrThrow({
            where: { centreId: id },
            select: { reminderLeadHours: true },
          })
          return this.reminders.writeDue(tx, { id, lead }, now)
        })
      } catch (err: unknown) {
        // One centre's failure never stops the others; the record names the centre only (no rows, no personal data).
        failed.push(id)
        this.logger.error({
          message: 'Reminders of a centre could not be written',
          code: 'BOOKING_REMINDERS_FAILED',
          centreId: id,
          reason: err instanceof Error ? err.name : 'unknown',
        })
      }
    }
    this.logger.log({
      message: 'Booking reminders written',
      code: 'BOOKING_REMINDERS_WRITTEN',
      centres: centres.length,
      written,
      failedCentres: failed.length,
    })
    // `runTask` logs it and exits non-zero, so the scheduler sees the failed run.
    if (failed.length > 0) throw new Error(`Reminders could not be written in ${String(failed.length)} centre(s).`)
  }
}
