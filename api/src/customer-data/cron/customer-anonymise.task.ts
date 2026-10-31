import { Injectable } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { CentreStatus, DocumentSensitivity } from '../../../generated/prisma'
import { fromLocalDate, todayIn } from '../../catalogue/availability/local-time'
import { DocumentService } from '../../documents/document.service'
import { AccountStep } from '../../identity/user-account.service'
import { CustomLogger } from '../../logging/logger.service'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { TenantDb } from '../../tenancy/tenant-db.service'
import { AccountErasureService } from '../erasure/account-erasure.service'
import { ProfileErasureService } from '../erasure/profile-erasure.service'
import { TenantTx } from '../personal-data.port'
import { clearExpiredBillingLinks, retentionCutoff } from '../retention/billing-retention'
import { inactivityCutoff, isInactiveProfile, nextInactiveProfiles } from '../retention/inactivity'

/** Profiles or documents per tenant transaction (design §2.6), so a large centre never holds one open for long. */
const BATCH = 200
/**
 * A batch is one transaction: 200 erasures measured about 5.4 s on real PostgreSQL, near the default limit on a slower
 * host, and a batch over it would fail the centre again every night.
 */
const BATCH_TX = { timeout: 60_000 }

interface AnonymisedBatch {
  anonymised: number
  storageKeys: string[]
  /** The logins of the erased profiles: the link is gone after the commit, so the rule needs them from here. */
  accountIds: string[]
  /** Where the next batch starts; null when this one was the last. */
  lastId: string | null
}

/**
 * GDPR-2, XC-17 (design §2.6, §5.4): anonymises every profile past its centre's inactivity period, runs the login rule
 * after each commit (the last profile takes the login with it, §2.4), then sweeps the documents whose retention has ended. Skips suspended centres, so one catches up on reactivation. Each batch is its own
 * `TenantDb.run` and reads the centre again, so a suspension or a longer period stops the next one. A centre that fails
 * is logged and skipped, and the run then fails at the end. Logs counts only (NFR-11). Run daily by
 * `src/cron/customer-anonymise.ts`.
 *
 * Erasures are final, so this job stays out of `npm run notifications:loop`, which runs on the shared dev database.
 */
@Injectable()
export class CustomerAnonymiseTask {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly tenantDb: TenantDb,
    private readonly erasure: ProfileErasureService,
    private readonly logins: AccountErasureService,
    private readonly documents: DocumentService,
    private readonly logger: CustomLogger,
  ) {}

  async run(now: Date = new Date()): Promise<void> {
    const centres = await this.txHost.tx.centre.findMany({
      where: { deletedAt: null, status: CentreStatus.active },
      select: { id: true },
      orderBy: { slug: 'asc' },
    })
    let anonymised = 0
    let documents = 0
    const failed: string[] = []
    for (const centre of centres) {
      try {
        anonymised += await this.anonymiseCentre(centre.id, now)
        documents += await this.sweepDocuments(centre.id, now)
      } catch (err: unknown) {
        // One centre's failure never stops the others; the record names the centre only (no rows, no personal data).
        failed.push(centre.id)
        this.logger.error({
          message: 'Customers of a centre could not be anonymised',
          code: 'CUSTOMER_ANONYMISE_FAILED',
          centreId: centre.id,
          reason: err instanceof Error ? err.name : 'unknown',
        })
      }
    }
    this.logger.log({
      message: 'Inactive customers anonymised',
      code: 'CUSTOMER_ANONYMISE_DONE',
      centres: centres.length,
      anonymised,
      documents,
      failedCentres: failed.length,
    })
    // `runTask` logs it and exits non-zero, so the scheduler sees the failed run.
    if (failed.length > 0) throw new Error(`Customers could not be anonymised in ${String(failed.length)} centre(s).`)
  }

  private async anonymiseCentre(centreId: string, now: Date): Promise<number> {
    let total = 0
    let afterId: string | null = null
    do {
      const after: string | null = afterId
      const batch: AnonymisedBatch = await this.tenantDb.run(
        centreId,
        (tx) => this.anonymiseBatch(tx, centreId, after, now),
        BATCH_TX,
      )
      await this.documents.removeFiles(batch.storageKeys)
      const step: AccountStep = (fn) => this.tenantDb.run(centreId, fn)
      for (const accountId of batch.accountIds) await this.logins.afterProfileErasedOrLog(step, accountId)
      total += batch.anonymised
      afterId = batch.lastId
    } while (afterId !== null)
    return total
  }

  private async anonymiseBatch(
    tx: TenantTx,
    centreId: string,
    afterId: string | null,
    now: Date,
  ): Promise<AnonymisedBatch> {
    const centre = await tx.centre.findUniqueOrThrow({
      where: { id: centreId },
      select: { status: true, timezone: true },
    })
    if (centre.status !== CentreStatus.active) return { anonymised: 0, storageKeys: [], accountIds: [], lastId: null }
    const { anonymiseAfterMonths } = await tx.centreSettings.findUniqueOrThrow({
      where: { centreId },
      select: { anonymiseAfterMonths: true },
    })
    const cutoff = inactivityCutoff(centre.timezone, anonymiseAfterMonths, now)
    const ids = await nextInactiveProfiles(tx, centreId, cutoff, afterId, BATCH)
    const storageKeys: string[] = []
    const accountIds: string[] = []
    let anonymised = 0
    for (const id of ids) {
      const erased = await this.erasure.eraseInactive(tx, id, now, () => isInactiveProfile(tx, centreId, id, cutoff))
      if (!erased) continue
      anonymised += 1
      storageKeys.push(...erased.storageKeys)
      if (erased.accountId !== null) accountIds.push(erased.accountId)
    }
    return { anonymised, storageKeys, accountIds, lastId: ids.length === BATCH ? (ids[ids.length - 1] ?? null) : null }
  }

  /**
   * Design §5.4: a personal document whose retention ended and whose subject was anonymised goes, row and then bytes. Its
   * erasure kept it only because `retainUntil` was still in the future. A billing document's row stays with its number and
   * amounts, without its buyer (payments design §2.13). The guard reads the database's date, which can trail the centre's
   * by a day around midnight, so the cutoff is the earlier of the two, or the night's batch would be refused.
   */
  private async sweepDocuments(centreId: string, now: Date): Promise<number> {
    let total = 0
    for (;;) {
      const storageKeys = await this.tenantDb.run(centreId, (tx) => this.sweepBatch(tx, centreId, now))
      await this.documents.removeFiles(storageKeys)
      total += storageKeys.length
      if (storageKeys.length < BATCH) return total
    }
  }

  private async sweepBatch(tx: TenantTx, centreId: string, now: Date): Promise<string[]> {
    const { timezone } = await tx.centre.findUniqueOrThrow({ where: { id: centreId }, select: { timezone: true } })
    const cutoff = await retentionCutoff(tx, fromLocalDate(todayIn(timezone, now)))
    const rows = await tx.document.findMany({
      where: {
        centreId,
        retainUntil: { lt: cutoff },
        sensitivity: { in: [DocumentSensitivity.personal, DocumentSensitivity.special_category] },
        subjectProfile: { anonymisedAt: { not: null } },
      },
      select: { id: true, storageKey: true },
      orderBy: { id: 'asc' },
      take: BATCH,
    })
    const ids = rows.map((row) => row.id)
    await clearExpiredBillingLinks(tx, { documentId: { in: ids } }, cutoff)
    await tx.document.deleteMany({ where: { id: { in: ids } } })
    return rows.map((row) => row.storageKey)
  }
}
