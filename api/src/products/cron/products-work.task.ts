import { Injectable } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { CentreStatus, NotificationKind, Prisma } from '../../../generated/prisma'
import { addDays, fromLocalDate, todayIn, toLocalDate } from '../../catalogue/availability/local-time'
import { LIVE_PROFILE } from '../../customer/live-profile'
import { CustomLogger } from '../../logging/logger.service'
import { outboxRow } from '../../notifications/outbox'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { TenantDb } from '../../tenancy/tenant-db.service'
import { laterMembershipWhere, SPAN_OF_GROUP } from '../memberships/later-membership'
import { VoucherIssuer } from '../vouchers/voucher-issuer.service'

/** Passes design §8.5: at most this many vouchers per centre per run. */
const PREPARE_BATCH = 50
/** Passes design §2.6: a failure is pruned after an hour, well past the 20 minutes a block looks back. */
const ATTEMPT_KEPT_MS = 60 * 60_000
/** Passes design §17 call 18: the reminder goes this many days before a membership ends. */
const REMINDER_DAYS = 7
/** A missed run is made up for on the next ones, for this many days, as `StudentStatusExpiryTask`. */
const CATCH_UP_DAYS = 3

interface PreparedVouchers {
  prepared: number
  failed: number
}

const NOTHING_PREPARED: PreparedVouchers = { prepared: 0, failed: 0 }

/**
 * Passes design §8.5 (ADR-0057): the products worker, every 5 minutes, per centre, with each step in its own
 * `TenantDb.run` and rendering outside any. A suspended centre prepares nothing and is told nothing, but is still pruned.
 * With Permanentky off only the membership reminders stop: a voucher sold before is someone's money (centre modules §8).
 * A centre that fails is logged by id and skipped, and the run then exits non-zero. Run by `src/cron/products-work.ts`.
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
      select: { id: true, status: true, timezone: true, modulePasses: true },
      orderBy: { slug: 'asc' },
    })
    let prepared = 0
    let reminders = 0
    let pruned = 0
    let failed = 0
    for (const { id: centreId, status, timezone, modulePasses } of centres) {
      try {
        const active = status === CentreStatus.active
        const vouchers = active ? await this.prepareVouchers(centreId, now) : NOTHING_PREPARED
        prepared += vouchers.prepared
        if (active && modulePasses) reminders += await this.queueMembershipReminders(centreId, timezone, now)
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
      reminders,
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

  /**
   * MEM-2: one `membership_expiry` row per membership and end date (`<kind>:<membershipId>:<endsOn>`), 7 days before it
   * ends, unless a later membership of the same group exists. Sending is the notifications worker's, whose source checks
   * all this again. `reminderSentAt` is stamped with the row, so a later run doesn't read it again.
   */
  private queueMembershipReminders(centreId: string, timezone: string, now: Date): Promise<number> {
    const today = todayIn(timezone, now)
    return this.tenantDb.run(centreId, async (tx) => {
      const due = await tx.membership.findMany({
        where: {
          voidedAt: null,
          reminderSentAt: null,
          endsOn: {
            gte: fromLocalDate(addDays(today, REMINDER_DAYS - CATCH_UP_DAYS)),
            lte: fromLocalDate(addDays(today, REMINDER_DAYS)),
          },
          customerProfile: { ...LIVE_PROFILE, deletedAt: null, reminderEmails: true },
        },
        select: {
          ...SPAN_OF_GROUP,
          id: true,
          product: { select: { grantsGroupId: true } },
          customerProfile: { select: { language: true } },
        },
      })
      const rows: Prisma.NotificationOutboxCreateManyInput[] = []
      const ids: string[] = []
      for (const membership of due) {
        if ((await tx.membership.count({ where: laterMembershipWhere(membership) })) > 0) continue
        const endsOn = toLocalDate(membership.endsOn)
        ids.push(membership.id)
        rows.push(
          outboxRow({
            centreId,
            recipientProfileId: membership.customerProfileId,
            language: membership.customerProfile.language,
            kind: NotificationKind.membership_expiry,
            dedupeIds: [membership.id, endsOn],
            payload: { membershipId: membership.id, endsOn },
            sendAfter: now,
          }),
        )
      }
      if (rows.length === 0) return 0
      const { count } = await tx.notificationOutbox.createMany({ data: rows, skipDuplicates: true })
      await tx.membership.updateMany({ where: { id: { in: ids } }, data: { reminderSentAt: now } })
      return count
    })
  }

  private async pruneAttempts(centreId: string, now: Date): Promise<number> {
    const { count } = await this.tenantDb.run(centreId, (tx) =>
      tx.codeAttempt.deleteMany({ where: { createdAt: { lt: new Date(now.getTime() - ATTEMPT_KEPT_MS) } } }),
    )
    return count
  }
}
