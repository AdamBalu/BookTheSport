import { HttpStatus, Injectable, NotFoundException } from '@nestjs/common'
import { randomUUID } from 'node:crypto'

import {
  ActorKind,
  CentreRestore,
  CentreStatus,
  ConsentSource,
  Prisma,
  RestoreStatus,
  SnapshotStatus,
} from '../../../generated/prisma'
import { AuditService } from '../../audit/audit.service'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { uniqueViolationFields } from '../../common/exceptions/unique-violation'
import { AppConfigService } from '../../config/app-config.service'
import { ErasureReapplyService } from '../../customer-data/erasure/erasure-reapply.service'
import { DocumentBytes } from '../../documents/document-bytes.service'
import { CustomLogger } from '../../logging/logger.service'
import { TestMoneyWalk } from '../../payments/gateway-account/test-money-walk.service'
import { CentreResolver } from '../../tenancy/centre-resolver.service'
import { TenantDb } from '../../tenancy/tenant-db.service'
import { PlatformDb, PlatformTx } from '../db/platform-db.service'
import { PlatformActor } from '../platform-actor.service'
import {
  ACCOUNT_TABLE,
  Catalog,
  CENTRE_TABLE,
  columnList,
  ForeignKey,
  ident,
  readCatalog,
  TenantTable,
} from './catalog'
import { DataJobFailure, DataJobRunner, dataJobRunning, lockCentreData, scrubbedError } from './data-job.runner'
import {
  accessOf,
  carryAccess,
  carryCustomerDecisions,
  carryGatewayAccounts,
  carryRemovedWatches,
  carrySupportGrants,
  customerDecisionsOf,
  gatewayAccountsOf,
  LeftBehind,
  leftBehindSince,
  removedWatchesOf,
  supportGrantsOf,
} from './restore-carry'
import { snapshotNotReady, SnapshotService, VerifiedArchive } from './snapshot.service'
import { SnapshotManifest } from './snapshot-manifest'
import { CentreRestoreDto } from './snapshots.dto'
import { DataJobFailureEnum } from './snapshots.enum'
import { SnapshotsMapper } from './snapshots.mapper'

type Row = Record<string, unknown>

/** The append-only consent log (GDPR-3): its records written after the snapshot are carried over a restore. */
const CONSENT_TABLE = 'customer_consent'
const TOMBSTONE_TABLE = 'import_tombstone'
const GATEWAY_TABLE = 'payment_gateway_account'
const SUPPORT_GRANT_TABLE = 'centre_support_grant'
const STAFF_TABLE = 'identity_staff_member'

/** Columns a CHECK pairs with a self-reference, cleared with it before the delete: `customer_profile_merge`. */
const PAIRED_WITH_SELF_REFERENCE: Readonly<Record<string, readonly string[]>> = { customer_profile: ['merged_at'] }

/** Rows per `jsonb_populate_recordset` statement: one bound JSON parameter each, far below any protocol limit. */
const INSERT_CHUNK = 1_000

/** The walk of a whole centre's test money, as long as the switch itself may take (`SWITCH_TX`). */
const TEST_MONEY_TX = { timeout: 60_000 }

/** What pass 2 leaves for after the commit: files to remove and resolver keys to drop. */
interface Pass2Result {
  counts: Record<string, number>
  orphanStorageKeys: string[]
  /** The centre's resolver keys before and after (slug and custom domain may both have changed). */
  resolverCentres: { slug: string; customDomain: string | null }[]
  /** The restored state is older than the switch to live, so its test money stands again (ADR-0126). */
  voidTestMoneyAgain: boolean
}

const snapshotNotFound = () => new NotFoundException('The snapshot was not found in the snapshot store.')

const schemaMismatch = () =>
  new AppException(
    HttpStatus.CONFLICT,
    ErrorCodeEnum.SNAPSHOT_SCHEMA_MISMATCH,
    'The snapshot was taken with another database schema.',
  )

const centreNotSuspended = () =>
  new AppException(
    HttpStatus.CONFLICT,
    ErrorCodeEnum.CENTRE_NOT_SUSPENDED,
    'Suspend the centre before restoring its data.',
  )

/** The request-level preconditions, re-checked inside the job: their 409 becomes the job's failure code. */
const REQUEST_FAILURES: Partial<Record<ErrorCodeEnum, DataJobFailureEnum>> = {
  [ErrorCodeEnum.SNAPSHOT_SCHEMA_MISMATCH]: DataJobFailureEnum.SNAPSHOT_SCHEMA_MISMATCH,
  [ErrorCodeEnum.CENTRE_NOT_SUSPENDED]: DataJobFailureEnum.CENTRE_NOT_SUSPENDED,
  [ErrorCodeEnum.IDENTITY_UNAVAILABLE]: DataJobFailureEnum.IDENTITY_UNAVAILABLE,
}

/** The code a failure is stored with: our own failures and the re-checked 409s keep theirs, anything else is INTERNAL. */
function failureCodeOf(err: unknown): DataJobFailureEnum {
  if (err instanceof DataJobFailure) return err.code
  if (err instanceof AppException) return REQUEST_FAILURES[err.code] ?? DataJobFailureEnum.INTERNAL
  return DataJobFailureEnum.INTERNAL
}

/**
 * A self-referencing table's rows, each after the row it references (rows referencing nothing in the set first). Linear,
 * and iterative: a long merge chain must not end in a stack overflow in the middle of an undo.
 */
function orderSelfReferenced(rows: Row[], references: ForeignKey[]): Row[] {
  if (references.length === 0) return rows
  const keyOf = (row: Row, columns: string[]) => JSON.stringify(columns.map((c) => row[c] ?? null))
  const targets = references.map((fk) => {
    const byKey = new Map<string, Row>()
    for (const row of rows) byKey.set(keyOf(row, fk.referencedColumns), row)
    return { columns: fk.columns, byKey }
  })
  const ordered: Row[] = []
  const seen = new Set<Row>()
  for (const root of rows) {
    if (seen.has(root)) continue
    seen.add(root)
    const stack = [{ row: root, next: 0 }]
    for (let top = stack.at(-1); top; top = stack.at(-1)) {
      const target = targets[top.next]
      if (!target) {
        ordered.push(top.row)
        stack.pop()
        continue
      }
      top.next += 1
      const parent = target.byKey.get(keyOf(top.row, target.columns))
      if (parent && !seen.has(parent)) {
        seen.add(parent)
        stack.push({ row: parent, next: 0 })
      }
    }
  }
  return ordered
}

/**
 * Restore of one centre from a snapshot (XC-6, design §6): only into a suspended or absent centre, after an automatic
 * `pre_restore` snapshot, in one `PlatformDb` step. Generic over the catalog: accounts are remapped by Keycloak
 * subject, sequence-backed keys re-keyed, append-only tables never deleted. Erasures made since the snapshot are applied
 * again before the job reports `completed` (customer-data-gdpr design §2.8); a centre restored from nothing has no later
 * log, so into an absent centre the archive's state stands. Going live stays one-way (ADR-0126): a centre that has gone
 * live keeps its merchant rows as they are now, and test money the restore brought back is taken back again. Support grants
 * stay as they are now (XC-20), and so does access taken away from staff and tablets.
 */
@Injectable()
export class RestoreService {
  constructor(
    private readonly platformDb: PlatformDb,
    private readonly actor: PlatformActor,
    private readonly runner: DataJobRunner,
    private readonly snapshots: SnapshotService,
    private readonly mapper: SnapshotsMapper,
    private readonly audit: AuditService,
    private readonly documentBytes: DocumentBytes,
    private readonly resolver: CentreResolver,
    private readonly erasures: ErasureReapplyService,
    private readonly logger: CustomLogger,
    private readonly config: AppConfigService,
    private readonly tenantDb: TenantDb,
    private readonly testMoney: TestMoneyWalk,
  ) {}

  /** `POST /platform/restores`: the request-level preconditions, the claim and the audit entry, then 202. */
  async create(snapshotId: string): Promise<CentreRestoreDto> {
    const manifest = await this.readyManifest(snapshotId)
    const accountId = await this.actor.accountId()
    const restore = await this.platformDb.run(async (tx) => {
      await this.assertRestorable(tx, manifest)
      await this.runner.claim(tx, manifest.centreId)
      const row = await this.insertRunning(tx, manifest.centreId, snapshotId, accountId)
      await this.audit.recordPlatform(
        tx,
        {
          entityType: 'CentreRestore',
          entityId: row.id,
          oldValues: null,
          newValues: { centreId: row.centreId, snapshotId, status: row.status },
        },
        accountId,
      )
      return row
    })
    this.runner.start(async () => {
      await this.runJob(restore.id, manifest, accountId)
    })
    return this.mapper.mapCentreRestoreToDto(restore)
  }

  /**
   * The undo of an import's `commit` (data migration plan P6): `create` with no request behind it, awaited rather than
   * started. Throws `DataJobFailure` with the job's code; the row then says `failed`, as for any restore.
   */
  restoreForImport(snapshotId: string, accountId: string): Promise<void> {
    return this.runner.isolated(async () => {
      const manifest = await this.readyManifest(snapshotId)
      const restore = await this.platformDb.run(async (tx) => {
        await this.assertRestorable(tx, manifest)
        await this.runner.claim(tx, manifest.centreId)
        const row = await this.insertRunning(tx, manifest.centreId, snapshotId, accountId)
        await this.audit.recordAs(
          tx,
          manifest.centreId,
          {
            entityType: 'CentreRestore',
            entityId: row.id,
            oldValues: null,
            newValues: { centreId: row.centreId, snapshotId, status: row.status },
          },
          ActorKind.import,
          accountId,
        )
        return row
      })
      const failure = await this.runJob(restore.id, manifest, accountId)
      if (failure) throw new DataJobFailure(failure, 'The restore did not complete.')
    })
  }

  async get(restoreId: string): Promise<CentreRestoreDto> {
    const restore = await this.platformDb.run((tx) => tx.centreRestore.findUniqueOrThrow({ where: { id: restoreId } }))
    return this.mapper.mapCentreRestoreToDto(restore)
  }

  private insertRunning(
    tx: PlatformTx,
    centreId: string,
    snapshotId: string,
    accountId: string,
  ): Promise<CentreRestore> {
    return tx.centreRestore
      .create({ data: { centreId, snapshotId, requestedByAccountId: accountId } })
      .catch((err: unknown) => {
        // platform_centre_restore_one_running: only reachable around claim(), but never a 500.
        throw uniqueViolationFields(err)?.includes('centre_id') ? dataJobRunning() : err
      })
  }

  /**
   * The manifest of a restorable snapshot. A job row of this database, when there is one, must be `ready` (an expired
   * or failed snapshot is never restored, even if a file lingers); a snapshot of another database has only its manifest.
   */
  private async readyManifest(snapshotId: string): Promise<SnapshotManifest> {
    const [row, manifest] = await Promise.all([
      this.snapshots.findRow(snapshotId),
      this.snapshots.getManifest(snapshotId),
    ])
    if (row && row.status !== SnapshotStatus.ready) throw snapshotNotReady()
    if (!manifest) {
      if (row) throw snapshotNotReady()
      throw snapshotNotFound()
    }
    // A manifest file renamed to another id is not that snapshot (pass 1 also checks the sealed id).
    if (manifest.snapshotId !== snapshotId) throw snapshotNotFound()
    return manifest
  }

  /**
   * Same schema, and the centre suspended or absent here. Checked at the request and again in pass 2, where the centre
   * row is locked (`FOR UPDATE`, `catalog` given) so a concurrent reactivation waits for the restore's commit.
   */
  private async assertRestorable(tx: PlatformTx, manifest: SnapshotManifest, catalog?: Catalog): Promise<boolean> {
    const { schemaFingerprint } = catalog ?? (await readCatalog(tx))
    if (schemaFingerprint !== manifest.schemaFingerprint) throw schemaMismatch()
    const [centre] = catalog
      ? await tx.$queryRaw<{ status: CentreStatus }[]>`
          SELECT status FROM centre WHERE id = ${manifest.centreId}::uuid FOR UPDATE`
      : await tx.$queryRaw<{ status: CentreStatus }[]>`SELECT status FROM centre WHERE id = ${manifest.centreId}::uuid`
    if (centre && centre.status !== CentreStatus.suspended) throw centreNotSuspended()
    return centre !== undefined
  }

  /**
   * Never throws for the job's own failure: it is in the row, and answered here (null when completed). Both ends leave a
   * row alone that is no longer `running`: an api's boot sweep marked it, and that is the answer.
   */
  private async runJob(
    restoreId: string,
    manifest: SnapshotManifest,
    accountId: string,
  ): Promise<DataJobFailureEnum | null> {
    const finish = (data: Prisma.CentreRestoreUpdateManyMutationInput) =>
      this.platformDb.run((tx) =>
        tx.centreRestore.updateMany({
          where: { id: restoreId, status: RestoreStatus.running },
          data: { ...data, finishedAt: new Date() },
        }),
      )
    try {
      await this.snapshots.expire()
      const counts = await this.restore(restoreId, manifest, accountId)
      const { count } = await finish({ status: RestoreStatus.completed, counts })
      return count === 0 ? DataJobFailureEnum.INTERRUPTED : null
    } catch (err: unknown) {
      const failureCode = failureCodeOf(err)
      this.logger.errorWithCapture(
        { message: 'A centre restore failed.', code: 'CENTRE_RESTORE_FAILED', restoreId, failureCode },
        scrubbedError(err),
      )
      await finish({ status: RestoreStatus.failed, failureCode })
      return failureCode
    }
  }

  /** Pass 1 (verify), the pre-restore snapshot, pass 1b (document bytes), pass 2 (one step), clean-up, what must follow. */
  private async restore(
    restoreId: string,
    manifest: SnapshotManifest,
    accountId: string,
  ): Promise<Record<string, number>> {
    const verified = await this.snapshots.verifyArchive(manifest)
    this.assertKeysHeld(verified)
    const existed = await this.platformDb.run((tx) => this.assertRestorable(tx, manifest))
    if (existed) {
      const preRestoreSnapshotId = await this.snapshots.exportBeforeRestore(manifest.centreId, accountId)
      await this.platformDb.run((tx) =>
        tx.centreRestore.update({ where: { id: restoreId }, data: { preRestoreSnapshotId } }),
      )
    }
    // Only files that did not exist before are ours to remove if a later pass fails.
    const written: string[] = []
    let result: Pass2Result
    try {
      // Atomic puts, keyed per document: a document that survives the restore gets the same immutable bytes again.
      for await (const { storageKey, bytes } of this.snapshots.readDocuments(manifest, verified)) {
        if (!(await this.documentBytes.exists(storageKey))) written.push(storageKey)
        await this.documentBytes.write(storageKey, bytes)
      }
      const erasedSubjects = await this.erasedSubjectsOf(verified.accounts)
      result = await this.platformDb.run(
        (tx) => this.pass2(tx, restoreId, manifest, verified, accountId, erasedSubjects),
        this.runner.step,
      )
    } catch (err: unknown) {
      await this.deleteFiles(written)
      throw err
    }
    await this.deleteFiles(result.orphanStorageKeys)
    for (const centre of result.resolverCentres) this.resolver.invalidateCentre(centre)
    if (result.voidTestMoneyAgain) await this.voidTestMoneyAgain(restoreId, manifest.centreId, accountId)
    await this.reapplyErasures(restoreId, manifest.centreId)
    return result.counts
  }

  /** Before anything changes: a restored merchant whose secret nobody can open could neither take nor refund money. */
  private assertKeysHeld({ gatewayKeyRefs }: VerifiedArchive): void {
    const keyring = this.config.payments.secretKeys
    if (gatewayKeyRefs.every((keyRef) => keyring.has(keyRef))) return
    throw new DataJobFailure(
      DataJobFailureEnum.PAYMENT_KEY_MISSING,
      'A merchant secret is sealed under an unknown key.',
    )
  }

  /**
   * Design §2.8 step 2, asked before pass 2 and outside any transaction: which accounts of the archive, missing here, have
   * no Keycloak user any more. A Keycloak failure fails the job with nothing changed.
   */
  private async erasedSubjectsOf(accounts: Row[]): Promise<ReadonlySet<string>> {
    const subjects = accounts.map((account) => String(account.keycloak_subject))
    const present = await this.platformDb.run((tx) =>
      tx.userAccount.findMany({ where: { keycloakSubject: { in: subjects } }, select: { keycloakSubject: true } }),
    )
    const here = new Set(present.map((account) => account.keycloakSubject))
    return this.erasures.erasedSubjects(subjects.filter((subject) => !here.has(subject)))
  }

  /** Design §2.8 step 1. Pass 2 has committed, so a failure leaves resurrected people: the centre cannot be reactivated. */
  private async reapplyErasures(restoreId: string, centreId: string): Promise<void> {
    try {
      await this.erasures.reapply(centreId)
    } catch (err: unknown) {
      this.logger.errorWithCapture(
        { message: 'Erasures were not applied again after a restore.', code: 'ERASURE_REAPPLY_FAILED', restoreId },
        scrubbedError(err),
      )
      throw new DataJobFailure(DataJobFailureEnum.ERASURE_REAPPLY_FAILED, 'The erasures were not applied again.')
    }
  }

  /**
   * ADR-0126: the switch runs once, and a restore of an older snapshot brings back what it took, on a centre that will not
   * switch again. In a tenant step, since the walk reads by RLS, and before the erasures, as the switch came before them.
   * Pass 2 has committed, and `counts` keeps the centre from reactivation until a restore finishes this.
   */
  private async voidTestMoneyAgain(restoreId: string, centreId: string, accountId: string): Promise<void> {
    try {
      await this.tenantDb.run(
        centreId,
        async (tx) => {
          const taken = await this.testMoney.run(tx, {
            actor: { kind: ActorKind.system, staffId: null },
            accountId,
            now: new Date(),
          })
          if (Object.values(taken).every((value) => value === 0)) return
          await this.audit.recordAs(
            tx,
            centreId,
            {
              entityType: 'CentreRestore',
              entityId: restoreId,
              oldValues: null,
              newValues: { action: 'test_money_voided_again', ...taken },
            },
            ActorKind.system,
            accountId,
          )
        },
        TEST_MONEY_TX,
      )
    } catch (err: unknown) {
      this.logger.errorWithCapture(
        { message: 'Test money was not taken back after a restore.', code: 'TEST_MONEY_VOID_FAILED', restoreId },
        scrubbedError(err),
      )
      throw new DataJobFailure(DataJobFailureEnum.TEST_MONEY_VOID_FAILED, 'The test money was not taken back.')
    }
  }

  /** Best effort after the commit: a file left behind is unreachable (its row is gone), never wrong. */
  private async deleteFiles(storageKeys: string[]): Promise<void> {
    for (const storageKey of storageKeys) {
      try {
        await this.documentBytes.delete(storageKey)
      } catch (err: unknown) {
        this.logger.warn({ message: 'A restored-away document file was not deleted.', code: 'RESTORE_FILE_LEFT' })
        this.logger.debug(err instanceof Error ? err.message : String(err))
      }
    }
  }

  /** The whole replacement in one transaction: any failure, the post-check included, rolls everything back. */
  private async pass2(
    tx: PlatformTx,
    restoreId: string,
    manifest: SnapshotManifest,
    verified: VerifiedArchive,
    accountId: string,
    erasedSubjects: ReadonlySet<string>,
  ): Promise<Pass2Result> {
    const { centreId } = manifest
    await tx.$executeRawUnsafe(`SET LOCAL statement_timeout = '${this.runner.statementTimeout}'`)
    // Design §14: future guard triggers (e.g. immutable imported history) let exactly this transaction through.
    await tx.$executeRaw`SELECT set_config('app.platform_restore', 'on', true)`
    // Lock order everywhere: the centre row first (FOR UPDATE, in assertRestorable), then the data-job lock, as in
    // PlatformCentresService.setStatus, so a concurrent reactivation can never deadlock with pass 2.
    const catalog = await readCatalog(tx)
    const existed = await this.assertRestorable(tx, manifest, catalog)
    await lockCentreData(tx, centreId)
    const accountMap = await this.remapAccounts(tx, verified.accounts, erasedSubjects)
    const before = await tx.centre.findUnique({ where: { id: centreId }, select: { slug: true, customDomain: true } })
    const oldStorageKeys = existed ? await this.storageKeysOf(tx, centreId) : []
    const takenAt = new Date(verified.meta.createdAt)
    const laterConsents = existed ? await this.consentsAfter(tx, centreId, takenAt) : []
    const laterTombstones = existed ? await this.tombstonesAfter(tx, centreId, takenAt) : []
    const currentSeries = existed ? await this.seriesOf(tx, centreId) : []
    const currentAccounts = existed ? await gatewayAccountsOf(tx, centreId) : []
    const currentGrants = existed ? await supportGrantsOf(tx, centreId) : []
    const currentAccess = existed ? await accessOf(tx, centreId) : { staff: [], kiosks: [] }
    const currentCustomers = existed ? await customerDecisionsOf(tx, centreId) : { customers: [], blockAuthors: [] }
    const removedWatches = existed ? await removedWatchesOf(tx, centreId) : []
    const leftBehind = existed ? await leftBehindSince(tx, centreId, takenAt) : null

    if (existed) {
      for (const table of [...catalog.tables].reverse()) {
        if (table.appendOnly) continue
        for (const fk of table.selfReferences) {
          const nulled = [
            ...fk.columns.filter((c) => c !== 'centre_id'),
            ...(PAIRED_WITH_SELF_REFERENCE[table.name] ?? []),
          ]
          await tx.$executeRawUnsafe(
            `UPDATE ${ident(table.name)} SET ${nulled.map((c) => `${ident(c)} = NULL`).join(', ')}
             WHERE centre_id = $1::uuid`,
            centreId,
          )
        }
        await tx.$executeRawUnsafe(`DELETE FROM ${ident(table.name)} WHERE centre_id = $1::uuid`, centreId)
      }
    }
    await this.writeCentre(tx, catalog, verified.centre, existed, accountId)

    await this.insertArchivedRows(tx, manifest, catalog, accountMap, existed)
    const gateway = await carryGatewayAccounts(tx, centreId, currentAccounts, new Date())
    const access = await carryAccess(tx, centreId, currentAccess)
    const customers = await carryCustomerDecisions(tx, centreId, currentCustomers, new Date())
    const watches = await carryRemovedWatches(tx, centreId, removedWatches)
    const grants = await carrySupportGrants(tx, centreId, currentGrants, new Date())
    const carried: Record<string, number> = {
      [CONSENT_TABLE]: await this.carryConsents(tx, centreId, laterConsents),
      [TOMBSTONE_TABLE]: await this.carryTombstones(tx, centreId, laterTombstones),
      [GATEWAY_TABLE]: gateway.created,
      [SUPPORT_GRANT_TABLE]: grants.created,
      [STAFF_TABLE]: customers.created,
    }
    await this.keepSeriesHigh(tx, centreId, currentSeries)

    const counts: Record<string, number> = { [CENTRE_TABLE]: 1, [ACCOUNT_TABLE]: verified.accounts.length }
    for (const table of catalog.tables) {
      const [row] = await tx.$queryRawUnsafe<{ n: number }[]>(
        `SELECT count(*)::int AS n FROM ${ident(table.name)} WHERE centre_id = $1::uuid`,
        centreId,
      )
      const n = row?.n ?? 0
      counts[table.name] = n
      const expected = (manifest.counts[table.name] ?? 0) + (carried[table.name] ?? 0)
      if (!(table.appendOnly && existed) && n !== expected) {
        throw new DataJobFailure(DataJobFailureEnum.COUNTS_MISMATCH, `The restored ${table.name} rows differ in count.`)
      }
    }
    // After the post-check: into an absent centre it counts the append-only log too.
    const said = { ...gateway.audit, ...grants.audit, ...access, ...customers.audit, ...watches }
    await this.auditCarried(tx, restoreId, centreId, accountId, said, leftBehind)
    // Commits with the rows: `counts` on an unfinished job is what keeps the centre from reactivation (data-job.runner).
    await tx.centreRestore.update({ where: { id: restoreId }, data: { counts } })
    const kept = new Set(await this.storageKeysOf(tx, centreId))
    const customDomain = typeof verified.centre.custom_domain === 'string' ? verified.centre.custom_domain : null
    const resolverCentres = [...(before ? [before] : []), { slug: String(verified.centre.slug), customDomain }]
    return {
      counts,
      orphanStorageKeys: oldStorageKeys.filter((key) => !kept.has(key)),
      resolverCentres,
      voidTestMoneyAgain: gateway.voidTestMoneyAgain,
    }
  }

  /**
   * What the restore did not take back, and the real money it left behind (ids and sums, never a person), in the centre's
   * own log, because the platform entry has no centre. Nothing to say, no entry.
   */
  private async auditCarried(
    tx: PlatformTx,
    restoreId: string,
    centreId: string,
    accountId: string,
    carried: Record<string, unknown>,
    leftBehind: LeftBehind | null,
  ): Promise<void> {
    const hasCarried = Object.keys(carried).length > 0
    const lostMoney = leftBehind !== null && leftBehind.livePayments + leftBehind.liveRefunds > 0
    if (!hasCarried && !lostMoney) return
    await this.audit.recordAs(
      tx,
      centreId,
      {
        entityType: 'CentreRestore',
        entityId: restoreId,
        oldValues: null,
        newValues: { carried, ...(lostMoney ? { leftBehind } : {}) },
      },
      ActorKind.system,
      accountId,
    )
  }

  /**
   * The consent records written after the snapshot was taken (by the record's own timestamp, against the archive's
   * sealed database clock): a withdrawal must survive a restore (GDPR-3). Read before the delete. Consents an import
   * wrote are its own, not the customer's act: undoing the import takes them too (data migration design §8.3).
   */
  private consentsAfter(tx: PlatformTx, centreId: string, takenAt: Date) {
    return tx.consentRecord.findMany({
      where: { centreId, createdAt: { gt: takenAt }, source: { not: ConsentSource.imported } },
      orderBy: { id: 'asc' },
    })
  }

  /** Re-appends the later consent records whose profile exists after the restore (new ids: the log is re-keyed). */
  private async carryConsents(
    tx: PlatformTx,
    centreId: string,
    consents: Awaited<ReturnType<RestoreService['consentsAfter']>>,
  ): Promise<number> {
    if (consents.length === 0) return 0
    const profiles = await tx.customerProfile.findMany({
      where: { centreId, id: { in: [...new Set(consents.map((c) => c.customerProfileId))] } },
      select: { id: true },
    })
    const present = new Set(profiles.map((p) => p.id))
    const data = consents.filter((c) => present.has(c.customerProfileId)).map(({ id: _id, ...consent }) => consent)
    if (data.length > 0) await tx.consentRecord.createMany({ data })
    return data.length
  }

  /**
   * The people erased after the snapshot (data migration design §10.3). The re-apply writes tombstones only for a profile the
   * restored state still has. One the undone import created, and someone then erased, has no profile left to hash, so a
   * re-import would bring them back. Read before the delete.
   */
  private tombstonesAfter(tx: PlatformTx, centreId: string, takenAt: Date) {
    return tx.importTombstone.findMany({ where: { centreId, createdAt: { gt: takenAt } }, orderBy: { id: 'asc' } })
  }

  /** Those whose source the restored state has, unarchived: a tombstone of any other could never be read. */
  private async carryTombstones(
    tx: PlatformTx,
    centreId: string,
    tombstones: Awaited<ReturnType<RestoreService['tombstonesAfter']>>,
  ): Promise<number> {
    if (tombstones.length === 0) return 0
    const sources = await tx.importSource.findMany({ where: { centreId, archivedAt: null }, select: { id: true } })
    const present = new Set(sources.map((source) => source.id))
    const data = tombstones.filter((row) => present.has(row.sourceId)).map(({ id: _id, ...row }) => row)
    const { count } = await tx.importTombstone.createMany({ data, skipDuplicates: true })
    return count
  }

  private seriesOf(tx: PlatformTx, centreId: string) {
    return tx.numberSeries.findMany({ where: { centreId }, select: { kind: true, year: true, nextNumber: true } })
  }

  /**
   * Payments design §7.7: a printed number must never be issued a second time, so a series keeps the higher of the
   * snapshot's position and the current one: the later year, and within a year the higher number.
   */
  private async keepSeriesHigh(
    tx: PlatformTx,
    centreId: string,
    current: Awaited<ReturnType<RestoreService['seriesOf']>>,
  ): Promise<void> {
    const restored = new Map((await this.seriesOf(tx, centreId)).map((series) => [series.kind, series]))
    for (const { kind, year, nextNumber } of current) {
      const series = restored.get(kind)
      if (!series || series.year > year || (series.year === year && series.nextNumber >= nextNumber)) continue
      await tx.numberSeries.updateMany({ where: { centreId, kind }, data: { year, nextNumber } })
    }
  }

  private async storageKeysOf(tx: PlatformTx, centreId: string): Promise<string[]> {
    const documents = await tx.document.findMany({ where: { centreId }, select: { storageKey: true } })
    return documents.map((d) => d.storageKey)
  }

  /**
   * Snapshot account id → this database's id, by Keycloak subject. A missing account is inserted as the snapshot has
   * it, never updating an existing row (`ON CONFLICT DO NOTHING`): a subject or e-mail another account holds here fails
   * the restore with `RESTORE_ACCOUNT_CONFLICT`. Not `app_sync_user_account`, whose upsert would rewrite a row. A
   * subject whose Keycloak user is gone comes back only as an erased mirror, holding no e-mail (design §2.8).
   */
  private async remapAccounts(
    tx: PlatformTx,
    accounts: Row[],
    erasedSubjects: ReadonlySet<string>,
  ): Promise<Map<string, string>> {
    const map = new Map<string, string>()
    for (const account of accounts) {
      const subject = String(account.keycloak_subject)
      const existing = await tx.userAccount.findUnique({ where: { keycloakSubject: subject }, select: { id: true } })
      let id = existing?.id
      if (!id && erasedSubjects.has(subject)) id = await this.insertErasedAccount(tx, subject)
      if (!id) {
        const email = String(account.email)
        const firstName = typeof account.first_name === 'string' ? account.first_name : null
        const lastName = typeof account.last_name === 'string' ? account.last_name : null
        const [created] = await tx.$queryRaw<{ id: string }[]>`
          INSERT INTO identity_user_account (id, keycloak_subject, email, first_name, last_name, updated_at)
          VALUES (gen_random_uuid(), ${subject}, lower(btrim(${email})), ${firstName}, ${lastName},
            now() AT TIME ZONE 'UTC')
          ON CONFLICT DO NOTHING
          RETURNING id::text AS id`
        id = created?.id
      }
      if (!id) {
        throw new DataJobFailure(
          DataJobFailureEnum.RESTORE_ACCOUNT_CONFLICT,
          'An account of the snapshot has an e-mail another account holds here.',
        )
      }
      map.set(String(account.id), id)
    }
    return map
  }

  /**
   * The mirror of a deleted user, through the login machine's own steps: its e-mail is free the moment it exists, sign-ins
   * are refused, and the hourly task removes it 24 h later like any other (design §2.4).
   */
  private async insertErasedAccount(tx: PlatformTx, subject: string): Promise<string> {
    const id = randomUUID()
    await tx.$executeRaw`
      INSERT INTO identity_user_account (id, keycloak_subject, email, updated_at)
      VALUES (${id}::uuid, ${subject}, ${`deleted+${id}@invalid`}, now() AT TIME ZONE 'UTC')`
    for (const step of ['request', 'strip', 'erased']) {
      await tx.$executeRaw`SELECT app_account_erasure(${id}::uuid, ${step})`
    }
    return id
  }

  private remapRow(row: Row, table: TenantTable, accountMap: Map<string, string>): Row {
    const remapped = { ...row }
    for (const column of table.accountColumns) {
      const value = remapped[column]
      if (typeof value === 'string') remapped[column] = accountMap.get(value) ?? value
    }
    return remapped
  }

  /**
   * The centre row from the snapshot, by its snapshot id. A slug or custom domain another centre holds here fails the
   * restore. The status stays (or becomes) `suspended`: the admin reactivates explicitly. `updated_at` is set here,
   * since Prisma's `@updatedAt` does not apply to raw SQL.
   */
  private async writeCentre(
    tx: PlatformTx,
    catalog: Catalog,
    centre: Row,
    existed: boolean,
    accountId: string,
  ): Promise<void> {
    const id = String(centre.id)
    const slug = String(centre.slug)
    const customDomain = typeof centre.custom_domain === 'string' ? centre.custom_domain : null
    const taken = await tx.centre.findMany({
      where: { id: { not: id }, OR: [{ slug }, ...(customDomain ? [{ customDomain }] : [])] },
      select: { slug: true },
    })
    if (taken.some((c) => c.slug === slug)) {
      throw new DataJobFailure(DataJobFailureEnum.CENTRE_SLUG_TAKEN, 'Another centre holds the slug here.')
    }
    if (taken.length > 0) {
      throw new DataJobFailure(DataJobFailureEnum.CENTRE_DOMAIN_TAKEN, 'Another centre holds the custom domain here.')
    }
    const now = new Date().toISOString()
    const row: Row = { ...centre, updated_at: now, updated_by: accountId }
    if (existed) {
      const columns = catalog.centreColumns.filter((c) => !['id', 'status', 'suspended_at'].includes(c.name))
      await tx.$executeRawUnsafe(
        `UPDATE ${ident(CENTRE_TABLE)} SET (${columnList(columns)}) = (
           SELECT ${columnList(columns)} FROM jsonb_populate_record(NULL::${ident(CENTRE_TABLE)}, $1::jsonb))
         WHERE id = $2::uuid`,
        JSON.stringify(row),
        id,
      )
      return
    }
    const columns = catalog.centreColumns
    await tx.$executeRawUnsafe(
      `INSERT INTO ${ident(CENTRE_TABLE)} (${columnList(columns)})
       SELECT ${columnList(columns)} FROM jsonb_populate_record(NULL::${ident(CENTRE_TABLE)}, $1::jsonb)`,
      JSON.stringify({ ...row, status: CentreStatus.suspended, suspended_at: now }),
    )
  }

  /**
   * Pass 2's rows, read from the file: the archive holds tables in catalog order, parents first. Only a table with
   * self-references is held in memory, and only until it ends. An export whose order this database's catalog disagrees
   * with was taken with other foreign keys. The file's own end checks it against the manifest (`readRecords`), and a
   * throw there rolls this transaction back.
   */
  private async insertArchivedRows(
    tx: PlatformTx,
    manifest: SnapshotManifest,
    catalog: Catalog,
    accountMap: Map<string, string>,
    existed: boolean,
  ): Promise<void> {
    const position = new Map(catalog.tables.map((table, i) => [table.name, i]))
    let current: TenantTable | undefined
    let batch: Row[] = []
    const flush = async () => {
      const table = current
      if (!table) return
      const rows = orderSelfReferenced(batch, table.selfReferences)
      batch = []
      await this.insertRows(
        tx,
        table,
        rows.map((row) => this.remapRow(row, table, accountMap)),
      )
    }
    for await (const record of this.snapshots.readRecords(manifest)) {
      if (record.kind !== 'row') continue
      if (record.table !== current?.name) {
        const next = position.get(record.table)
        const here = current ? position.get(current.name) : undefined
        if (next === undefined || (here !== undefined && next < here)) {
          throw new DataJobFailure(
            DataJobFailureEnum.SNAPSHOT_SCHEMA_MISMATCH,
            'The archive holds its tables in another order than this database references them.',
          )
        }
        await flush()
        current = catalog.tables[next]
      }
      // Append-only rows are kept as they are; the snapshot's are inserted only into an absent centre.
      if (current?.appendOnly && existed) continue
      batch.push(record.row)
      if (current?.selfReferences.length === 0 && batch.length >= INSERT_CHUNK) await flush()
    }
    await flush()
  }

  /** `jsonb_populate_recordset` per chunk; a sequence-backed key is not in the column list, so it is re-keyed. */
  private async insertRows(tx: PlatformTx, table: TenantTable, rows: Row[]): Promise<void> {
    const columns = columnList(table.columns)
    for (let i = 0; i < rows.length; i += INSERT_CHUNK) {
      await tx.$executeRawUnsafe(
        `INSERT INTO ${ident(table.name)} (${columns})
         SELECT ${columns} FROM jsonb_populate_recordset(NULL::${ident(table.name)}, $1::jsonb)`,
        JSON.stringify(rows.slice(i, i + INSERT_CHUNK)),
      )
    }
  }
}
