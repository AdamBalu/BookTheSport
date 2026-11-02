import { Injectable } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { CentreStatus, NotificationKind, Prisma } from '../../../generated/prisma'
import { addDays, fromLocalDate, LocalDate, todayIn, toLocalDate } from '../../catalogue/availability/local-time'
import { CustomLogger } from '../../logging/logger.service'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { TenantDb } from '../../tenancy/tenant-db.service'
import { laterEnd, VERIFIED_DOCUMENT_MEMBERSHIP } from '../document-status'
import { LIVE_PROFILE } from '../live-profile'

type TenantTx = TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>['tx']

/** STU-2: the reminder goes out this many days before the status ends. */
const REMINDER_DAYS = 14
/** A missed run is made up for on the next ones, for this many days; the dedupe key keeps it to one row. */
const CATCH_UP_DAYS = 3

const KIND = NotificationKind.student_status_expiry

/**
 * STU-2: writes one `student_status_expiry` outbox row per membership and end date (`<kind>:<membershipId>:<validUntil>`,
 * so a renewal in place earns a reminder of its own), 14 days before a verified document status ends. Only the end of a
 * customer's latest status counts, so a renewed status gets no reminder for its old date. Sending is the notifications
 * worker's, whose source re-checks at send that the membership is live and its date unchanged (notifications plan P1);
 * a reminder queued before a later renewal stops there. A centre with Studentský status off is skipped (centre modules
 * design §8). Each centre is its own `TenantDb.run`; a centre that fails is
 * logged and skipped, and the run then fails at the end. Run daily by `src/cron/student-status-expiry.ts`.
 */
@Injectable()
export class StudentStatusExpiryTask {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly tenantDb: TenantDb,
    private readonly logger: CustomLogger,
  ) {}

  async run(now: Date = new Date()): Promise<void> {
    const centres = await this.txHost.tx.centre.findMany({
      where: { deletedAt: null, status: CentreStatus.active, moduleStudentStatus: true },
      select: { id: true, timezone: true },
      orderBy: { slug: 'asc' },
    })
    let queued = 0
    const failed: string[] = []
    for (const centre of centres) {
      try {
        queued += await this.tenantDb.run(centre.id, (tx) => this.sweep(tx, centre, now))
      } catch (err: unknown) {
        // One centre's failure never stops the others; the record names the centre only (no rows, no personal data).
        failed.push(centre.id)
        this.logger.error({
          message: 'Student status reminders of a centre could not be queued',
          code: 'STUDENT_STATUS_EXPIRY_FAILED',
          centreId: centre.id,
          reason: err instanceof Error ? err.name : 'unknown',
        })
      }
    }
    this.logger.log({
      message: 'Student status reminders queued',
      code: 'STUDENT_STATUS_EXPIRY_QUEUED',
      centres: centres.length,
      queued,
      failedCentres: failed.length,
    })
    // `runTask` logs it and exits non-zero, so the scheduler sees the failed run.
    if (failed.length > 0)
      throw new Error(`Student status reminders could not be queued in ${String(failed.length)} centre(s).`)
  }

  private async sweep(tx: TenantTx, centre: { id: string; timezone: string }, now: Date): Promise<number> {
    const today = todayIn(centre.timezone, now)
    const dueFrom = addDays(today, REMINDER_DAYS - CATCH_UP_DAYS)
    const dueTo = addDays(today, REMINDER_DAYS)
    const rows = await tx.customerGroupMembership.findMany({
      where: {
        ...VERIFIED_DOCUMENT_MEMBERSHIP,
        profile: { ...LIVE_PROFILE, deletedAt: null },
        AND: [
          { OR: [{ validUntil: null }, { validUntil: { gte: fromLocalDate(dueFrom) } }] },
          { OR: [{ revokedAt: null }, { revokedAt: { gt: now } }] },
        ],
      },
      select: {
        id: true,
        customerProfileId: true,
        groupId: true,
        validUntil: true,
        profile: { select: { language: true } },
      },
    })
    const statusOf = (row: { customerProfileId: string; groupId: string }) => `${row.customerProfileId}:${row.groupId}`
    const endOf = (row: { validUntil: Date | null }) => (row.validUntil === null ? null : toLocalDate(row.validUntil))
    const latest = new Map<string, LocalDate | null>()
    for (const row of rows) {
      const seen = latest.get(statusOf(row))
      latest.set(statusOf(row), seen === undefined ? endOf(row) : laterEnd(seen, endOf(row)))
    }
    const data = rows.flatMap((row): Prisma.NotificationOutboxCreateManyInput[] => {
      const validUntil = endOf(row)
      // Only a status's latest end is its end: an earlier row was renewed by a later one or an open one.
      if (validUntil === null || validUntil !== latest.get(statusOf(row)) || validUntil > dueTo) return []
      return [
        {
          centreId: centre.id,
          recipientProfileId: row.customerProfileId,
          kind: KIND,
          language: row.profile.language,
          dedupeKey: [KIND, String(row.id), validUntil].join(':'),
          payload: { membershipId: row.id, groupId: row.groupId, validUntil },
          sendAfter: now,
        },
      ]
    })
    const { count } = await tx.notificationOutbox.createMany({ data, skipDuplicates: true })
    return count
  }
}
