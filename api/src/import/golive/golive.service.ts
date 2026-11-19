import { Injectable } from '@nestjs/common'

import {
  BookingStatus,
  CentreStatus,
  ImportBatchStatus,
  NotificationOutcome,
  OutboxStatus,
  PriceListStatus,
} from '../../../generated/prisma'
import { todayIn } from '../../catalogue/availability/local-time'
import { AppException } from '../../common/exceptions/app.exception'
import { ModuleLiveItem } from '../../platform/centres/module-live.port'
import { ModuleLiveReader } from '../../platform/centres/module-live.reader'
import { assertErasuresReapplied, assertNoRunningRestore } from '../../platform/snapshots/data-job.runner'
import { TrialAccessPort } from '../../platform/trials/trial-access.port'
import { CentreModuleEnum, MODULE_COLUMNS_SELECT, moduleSetOf, modulesOffOf } from '../../tenancy/centre-modules'
import { ImportAudit } from '../audit/import-audit'
import { ImportDb, TenantTx } from '../db/import-db.service'
import { ImportRefusal } from '../refusal'
import { VerifyLine } from '../report/sheets'

export interface GoliveInput {
  centreSlug: string
  confirm: boolean
  /** Design §8.5: pending messages staff caused in `prelive` end `skipped` / `stale`, or they'd go out at opening. */
  dropPending: boolean
}

export interface GoliveResult {
  droppedOutbox: number
}

/** What stands in the way, in a sentence each. Figures only. */
export interface GateProblem {
  code: string
  message: string
}

const UNFINISHED_STATUSES: readonly ImportBatchStatus[] = [ImportBatchStatus.committing, ImportBatchStatus.failed]

const count = (n: number, text: string): string => `${String(n)} ${text}`

/**
 * Data migration design §8.6: `golive`. Going live is one-way: after this `revert` refuses and what is wrong is fixed forward
 * (§8.2). So the gate reads what it needs in the transaction that opens, under the centre's row lock, and answers every problem
 * at once. Without `--confirm` it writes nothing. No grant (§2.1): it opens a centre and reads nobody's data out.
 */
@Injectable()
export class GoliveService {
  constructor(
    private readonly db: ImportDb,
    private readonly audit: ImportAudit,
    private readonly moduleLive: ModuleLiveReader,
    private readonly trials: TrialAccessPort,
  ) {}

  async run(input: GoliveInput): Promise<GoliveResult> {
    const centre = await this.db.platform((tx) =>
      tx.centre.findUnique({ where: { slug: input.centreSlug }, select: { id: true, timezone: true, kind: true } }),
    )
    if (!centre) throw new ImportRefusal('CENTRE_NOT_FOUND', 'No centre has this slug.')
    // Trial design §1.4 S6: a trial never goes live (ADR-0126: there is no way back).
    if (this.trials.isTrial(centre)) throw new ImportRefusal('TRIAL_RESTRICTED', 'A trial centre cannot go live.')
    // Its own tenant step, which can't sit inside the platform step below. All eight, so a switch in between is still seen.
    const live = await this.moduleLive.everyModuleLiveOf(centre.id)
    try {
      return await this.db.platform(async (tx) => {
        const from = await this.lockedStatus(tx, centre.id)
        if (from === CentreStatus.active) throw new ImportRefusal('ALREADY_ACTIVE', 'This centre is already active.')
        // As the console's reactivate: never under a running job, never with erasures not applied again.
        await assertNoRunningRestore(tx, centre.id)
        await assertErasuresReapplied(tx, centre.id)
        const { problems, lastBatchId } = await this.gate(tx, centre, input.dropPending, live)
        if (problems.length > 0 || !lastBatchId) {
          const lines = problems.map(({ code, message }) => `${code}: ${message}`)
          throw new ImportRefusal('GATE_REFUSED', `This centre cannot open yet.\n${lines.join('\n')}`)
        }
        if (!input.confirm) {
          throw new ImportRefusal(
            'CONFIRM_REQUIRED',
            'The gate passes. This closes the undo window: there is no way back, and revert will refuse. Run it again with --confirm.',
          )
        }
        return this.open(tx, centre.id, lastBatchId, from, input.dropPending)
      }, 'long')
    } catch (err) {
      if (err instanceof AppException) throw new ImportRefusal(err.code, err.message)
      throw err
    }
  }

  private async lockedStatus(tx: TenantTx, centreId: string): Promise<CentreStatus> {
    const [row] = await tx.$queryRaw<{ status: CentreStatus }[]>`
      SELECT status::text AS status FROM centre WHERE id = ${centreId}::uuid FOR UPDATE`
    if (!row) throw new ImportRefusal('CENTRE_NOT_FOUND', 'No centre has this slug.')
    return row.status
  }

  private async gate(
    tx: TenantTx,
    centre: { id: string; timezone: string },
    dropPending: boolean,
    live: ReadonlyMap<CentreModuleEnum, readonly ModuleLiveItem[]>,
  ): Promise<{ problems: GateProblem[]; lastBatchId: string | null }> {
    const centreId = centre.id
    const problems: GateProblem[] = []
    const add = (code: string, message: string): void => void problems.push({ code, message })
    const last = await tx.importBatch.findFirst({
      where: { centreId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { id: true, status: true, verifiedAt: true, reconciliation: true },
    })
    if (last?.status !== ImportBatchStatus.committed) {
      add(
        'LAST_BATCH_NOT_COMMITTED',
        'The last batch of this centre is not committed. Going live is one-way: finish it.',
      )
    } else if (!last.verifiedAt) {
      add('NOT_VERIFIED', 'The last batch has not passed verify. Run verify.')
    }
    const { lines = [] } = (last?.reconciliation ?? {}) as { lines?: VerifyLine[] }
    const differences = lines.filter((line) => line.difference !== 0).length
    if (differences > 0) add('DIFFERENCES', count(differences, 'lines of the last verify differ.'))
    const unfinished = await tx.importBatch.count({
      where: {
        centreId,
        wentLiveAt: null,
        OR: [
          { status: { in: [...UNFINISHED_STATUSES] } },
          { status: ImportBatchStatus.dry_run_reported, preImportSnapshotId: { not: null } },
        ],
      },
    })
    if (unfinished > 0) add('BATCH_HALF_WRITTEN', count(unfinished, 'batches are half written. Finish or revert them.'))

    const now = new Date()
    const onArchived = await tx.booking.count({
      where: {
        centreId,
        status: { in: [BookingStatus.confirmed_paid, BookingStatus.confirmed_unpaid] },
        startsAt: { gt: now },
        OR: [{ resource: { archivedAt: { not: null } } }, { activity: { archivedAt: { not: null } } }],
      },
    })
    if (onArchived > 0) {
      add('FUTURE_BOOKING_ON_ARCHIVED', count(onArchived, 'future bookings are on an archived court or activity.'))
    }
    const modules = moduleSetOf(
      await tx.centre.findUniqueOrThrow({ where: { id: centreId }, select: MODULE_COLUMNS_SELECT }),
    )
    // Centre modules design §12, amending §8.6: the same readers as the console's refusal, figures only.
    for (const module of modulesOffOf(modules)) {
      const items = (live.get(module) ?? []).map(({ kind, count }) =>
        count === null ? kind : `${kind} ${String(count)}`,
      )
      if (items.length > 0) {
        add(
          'MODULE_OFF_LIVE',
          `Module ${module} is off, but holds ${items.join(', ')}. Turn it on in the console, or settle them.`,
        )
      }
    }
    const today = new Date(`${todayIn(centre.timezone, now)}T00:00:00.000Z`)
    // Decision 16: with Rezervace off nothing is bookable, whatever the stored flag says, so nothing needs a price.
    const withoutPrices = modules[CentreModuleEnum.RESERVATIONS]
      ? await tx.activity.count({
          where: {
            centreId,
            archivedAt: null,
            bookable: true,
            priceLists: {
              none: {
                status: PriceListStatus.published,
                validFrom: { lte: today },
                OR: [{ validTo: null }, { validTo: { gte: today } }],
              },
            },
          },
        })
      : 0
    if (withoutPrices > 0)
      add('ACTIVITY_WITHOUT_PRICES', count(withoutPrices, 'live activities have no published price list.'))
    const pending = await tx.notificationOutbox.count({ where: { centreId, status: OutboxStatus.pending } })
    if (pending > 0 && !dropPending) {
      add('PENDING_OUTBOX', count(pending, 'messages are pending and would go out at opening. Use --drop-pending.'))
    }
    const held = await tx.booking.count({ where: { centreId, status: BookingStatus.held } })
    if (held > 0) add('HELD_BOOKING', count(held, 'bookings are held. Finish or cancel them.'))
    return { problems, lastBatchId: last?.id ?? null }
  }

  /** Design §8.6, plan P11: every written, unreverted batch stops holding the centre, and the audit entry closes the window. */
  private async open(
    tx: TenantTx,
    centreId: string,
    lastBatchId: string,
    from: CentreStatus,
    dropPending: boolean,
  ): Promise<GoliveResult> {
    const { count: droppedOutbox } = dropPending
      ? await tx.notificationOutbox.updateMany({
          where: { centreId, status: OutboxStatus.pending },
          data: { status: OutboxStatus.skipped, outcome: NotificationOutcome.stale },
        })
      : { count: 0 }
    const now = new Date()
    await tx.centre.update({
      where: { id: centreId },
      data: { status: CentreStatus.active, suspendedAt: null },
    })
    await tx.importBatch.updateMany({
      where: { centreId, status: ImportBatchStatus.committed, wentLiveAt: null },
      data: { wentLiveAt: now },
    })
    const scope = { centreId, batchId: lastBatchId, actorAccountId: null }
    await this.audit.recordCentreStatus(tx, scope, from, CentreStatus.active)
    await this.audit.record(tx, scope, 'golive', { droppedOutbox })
    return { droppedOutbox }
  }
}
