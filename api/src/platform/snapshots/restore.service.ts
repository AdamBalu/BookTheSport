import { HttpStatus, Injectable, NotFoundException } from '@nestjs/common'

import { CentreStatus, RestoreStatus, SnapshotStatus } from '../../../generated/prisma'
import { AuditService } from '../../audit/audit.service'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { uniqueViolationFields } from '../../common/exceptions/unique-violation'
import { DocumentBytes } from '../../documents/document-bytes.service'
import { CustomLogger } from '../../logging/logger.service'
import { CentreResolver } from '../../tenancy/centre-resolver.service'
import { PlatformDb, PlatformTx } from '../db/platform-db.service'
import { PlatformActor } from '../platform-actor.service'
import { ArchiveMeta, ArchiveRecord } from './archive'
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
import {
  DATA_JOB_STATEMENT_TIMEOUT,
  DATA_JOB_STEP,
  DataJobFailure,
  DataJobRunner,
  dataJobRunning,
  lockCentreData,
  scrubbedError,
} from './data-job.runner'
import { snapshotNotReady, SnapshotService } from './snapshot.service'
import { SnapshotManifest } from './snapshot-manifest'
import { CentreRestoreDto } from './snapshots.dto'
import { DataJobFailureEnum } from './snapshots.enum'
import { SnapshotsMapper } from './snapshots.mapper'

type Row = Record<string, unknown>

/** The append-only consent log (GDPR-3): its records written after the snapshot are carried over a restore. */
const CONSENT_TABLE = 'customer_consent'

/** Rows per `jsonb_populate_recordset` statement: one bound JSON parameter each, far below any protocol limit. */
const INSERT_CHUNK = 500

/** The archive's content, grouped for pass 2. */
interface ArchiveContent {
  meta: ArchiveMeta
  centre: Row
  accounts: Row[]
  rows: Map<string, Row[]>
  documents: { storageKey: string; bytes: Buffer }[]
}

/** What pass 2 leaves for after the commit: files to remove and resolver keys to drop. */
interface Pass2Result {
  counts: Record<string, number>
  orphanStorageKeys: string[]
  /** The centre's resolver keys before and after (slug and custom domain may both have changed). */
  resolverCentres: { slug: string; customDomain: string | null }[]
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
}

/** The code a failure is stored with: our own failures and the re-checked 409s keep theirs, anything else is INTERNAL. */
function failureCodeOf(err: unknown): DataJobFailureEnum {
  if (err instanceof DataJobFailure) return err.code
  if (err instanceof AppException) return REQUEST_FAILURES[err.code] ?? DataJobFailureEnum.INTERNAL
  return DataJobFailureEnum.INTERNAL
}

/** Groups an authenticated archive's records. */
function contentOf({ meta, records }: { meta: ArchiveMeta; records: ArchiveRecord[] }): ArchiveContent {
  let centre: Row | null = null
  const accounts: Row[] = []
  const rows = new Map<string, Row[]>()
  const documents: ArchiveContent['documents'] = []
  for (const record of records) {
    if (record.kind === 'centre') centre = record.row
    else if (record.kind === 'account') accounts.push(record.row)
    else if (record.kind === 'row') rows.set(record.table, [...(rows.get(record.table) ?? []), record.row])
    else if (record.kind === 'document_bytes') {
      documents.push({ storageKey: record.storageKey, bytes: Buffer.from(record.data, 'base64') })
    }
  }
  if (!centre) throw new DataJobFailure(DataJobFailureEnum.ARCHIVE_INVALID, 'The archive holds no centre row.')
  return { meta, centre, accounts, rows, documents }
}

/** A self-referencing table's rows, each after the row it references (rows referencing nothing in the set first). */
function orderSelfReferenced(rows: Row[], references: ForeignKey[]): Row[] {
  if (references.length === 0) return rows
  const keyOf = (row: Row, columns: string[]) => JSON.stringify(columns.map((c) => row[c] ?? null))
  const ordered: Row[] = []
  const placed = new Set<Row>()
  const visit = (row: Row, path: Set<Row>) => {
    if (placed.has(row) || path.has(row)) return
    path.add(row)
    for (const fk of references) {
      const target = keyOf(row, fk.columns)
      const parent = rows.find((r) => r !== row && keyOf(r, fk.referencedColumns) === target)
      if (parent) visit(parent, path)
    }
    placed.add(row)
    ordered.push(row)
  }
  for (const row of rows) visit(row, new Set())
  return ordered
}

/**
 * Restore of one centre from a snapshot (XC-6, design §6): only into a suspended or absent centre, after an automatic
 * `pre_restore` snapshot, in one `PlatformDb` step. Generic over the catalog: accounts are remapped by Keycloak
 * subject, sequence-backed keys re-keyed, append-only tables never deleted.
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
    private readonly logger: CustomLogger,
  ) {}

  /** `POST /platform/restores`: the request-level preconditions, the claim and the audit entry, then 202. */
  async create(snapshotId: string): Promise<CentreRestoreDto> {
    const manifest = await this.readyManifest(snapshotId)
    const accountId = await this.actor.accountId()
    const restore = await this.platformDb.run(async (tx) => {
      await this.assertRestorable(tx, manifest)
      await this.runner.claim(tx, manifest.centreId)
      const row = await tx.centreRestore
        .create({ data: { centreId: manifest.centreId, snapshotId, requestedByAccountId: accountId } })
        .catch((err: unknown) => {
          // platform_centre_restore_one_running: only reachable around claim(), but never a 500.
          throw uniqueViolationFields(err)?.includes('centre_id') ? dataJobRunning() : err
        })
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
    this.runner.start(() => this.runJob(restore.id, manifest, accountId))
    return this.mapper.mapCentreRestoreToDto(restore)
  }

  async get(restoreId: string): Promise<CentreRestoreDto> {
    const restore = await this.platformDb.run((tx) => tx.centreRestore.findUniqueOrThrow({ where: { id: restoreId } }))
    return this.mapper.mapCentreRestoreToDto(restore)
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

  private async runJob(restoreId: string, manifest: SnapshotManifest, accountId: string): Promise<void> {
    try {
      await this.snapshots.expire()
      const counts = await this.restore(restoreId, manifest, accountId)
      await this.platformDb.run((tx) =>
        tx.centreRestore.update({
          where: { id: restoreId },
          data: { status: RestoreStatus.completed, counts, finishedAt: new Date() },
        }),
      )
    } catch (err: unknown) {
      const failureCode = failureCodeOf(err)
      this.logger.errorWithCapture(
        { message: 'A centre restore failed.', code: 'CENTRE_RESTORE_FAILED', restoreId, failureCode },
        scrubbedError(err),
      )
      await this.platformDb.run((tx) =>
        tx.centreRestore.update({
          where: { id: restoreId },
          data: { status: RestoreStatus.failed, failureCode, finishedAt: new Date() },
        }),
      )
    }
  }

  /** Pass 1 (verify), the pre-restore snapshot, the document bytes, pass 2 (one step), then the clean-up. */
  private async restore(
    restoreId: string,
    manifest: SnapshotManifest,
    accountId: string,
  ): Promise<Record<string, number>> {
    const content = contentOf(await this.snapshots.readVerified(manifest))
    const existed = await this.platformDb.run((tx) => this.assertRestorable(tx, manifest))
    if (existed) {
      const preRestoreSnapshotId = await this.snapshots.exportBeforeRestore(manifest.centreId, accountId)
      await this.platformDb.run((tx) =>
        tx.centreRestore.update({ where: { id: restoreId }, data: { preRestoreSnapshotId } }),
      )
    }
    // Atomic puts, keyed per document: a document that survives the restore gets the same immutable bytes again. Only
    // files that did not exist before are ours to remove if pass 2 fails.
    const written: string[] = []
    for (const { storageKey, bytes } of content.documents) {
      if (!(await this.documentBytes.exists(storageKey))) written.push(storageKey)
      await this.documentBytes.write(storageKey, bytes)
    }
    let result: Pass2Result
    try {
      result = await this.platformDb.run((tx) => this.pass2(tx, manifest, content, accountId), DATA_JOB_STEP)
    } catch (err: unknown) {
      await this.deleteFiles(written)
      throw err
    }
    await this.deleteFiles(result.orphanStorageKeys)
    for (const centre of result.resolverCentres) this.resolver.invalidateCentre(centre)
    return result.counts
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
    manifest: SnapshotManifest,
    content: ArchiveContent,
    accountId: string,
  ): Promise<Pass2Result> {
    const { centreId } = manifest
    await tx.$executeRawUnsafe(`SET LOCAL statement_timeout = '${DATA_JOB_STATEMENT_TIMEOUT}'`)
    // Design §14: future guard triggers (e.g. immutable imported history) let exactly this transaction through.
    await tx.$executeRaw`SELECT set_config('app.platform_restore', 'on', true)`
    // Lock order everywhere: the centre row first (FOR UPDATE, in assertRestorable), then the data-job lock, as in
    // PlatformCentresService.setStatus, so a concurrent reactivation can never deadlock with pass 2.
    const catalog = await readCatalog(tx)
    const existed = await this.assertRestorable(tx, manifest, catalog)
    await lockCentreData(tx, centreId)
    const accountMap = await this.remapAccounts(tx, content.accounts)
    const before = await tx.centre.findUnique({ where: { id: centreId }, select: { slug: true, customDomain: true } })
    const oldStorageKeys = existed ? await this.storageKeysOf(tx, centreId) : []
    const laterConsents = existed ? await this.consentsAfter(tx, centreId, new Date(content.meta.createdAt)) : []

    if (existed) {
      for (const table of [...catalog.tables].reverse()) {
        if (table.appendOnly) continue
        for (const fk of table.selfReferences) {
          const nulled = fk.columns.filter((c) => c !== 'centre_id')
          await tx.$executeRawUnsafe(
            `UPDATE ${ident(table.name)} SET ${nulled.map((c) => `${ident(c)} = NULL`).join(', ')}
             WHERE centre_id = $1::uuid`,
            centreId,
          )
        }
        await tx.$executeRawUnsafe(`DELETE FROM ${ident(table.name)} WHERE centre_id = $1::uuid`, centreId)
      }
    }
    await this.writeCentre(tx, catalog, content.centre, existed, accountId)

    for (const table of catalog.tables) {
      // Append-only rows are kept as they are; the snapshot's are inserted only into an absent centre.
      if (table.appendOnly && existed) continue
      const rows = orderSelfReferenced(content.rows.get(table.name) ?? [], table.selfReferences).map((row) =>
        this.remapRow(row, table, accountMap),
      )
      await this.insertRows(tx, table, rows)
    }
    const carried = await this.carryConsents(tx, centreId, laterConsents)

    const counts: Record<string, number> = { [CENTRE_TABLE]: 1, [ACCOUNT_TABLE]: content.accounts.length }
    for (const table of catalog.tables) {
      const [row] = await tx.$queryRawUnsafe<{ n: number }[]>(
        `SELECT count(*)::int AS n FROM ${ident(table.name)} WHERE centre_id = $1::uuid`,
        centreId,
      )
      const n = row?.n ?? 0
      counts[table.name] = n
      const expected = (manifest.counts[table.name] ?? 0) + (table.name === CONSENT_TABLE ? carried : 0)
      if (!(table.appendOnly && existed) && n !== expected) {
        throw new DataJobFailure(DataJobFailureEnum.COUNTS_MISMATCH, `The restored ${table.name} rows differ in count.`)
      }
    }
    const kept = new Set(await this.storageKeysOf(tx, centreId))
    const customDomain = typeof content.centre.custom_domain === 'string' ? content.centre.custom_domain : null
    const resolverCentres = [...(before ? [before] : []), { slug: String(content.centre.slug), customDomain }]
    return { counts, orphanStorageKeys: oldStorageKeys.filter((key) => !kept.has(key)), resolverCentres }
  }

  /**
   * The consent records written after the snapshot was taken (by the record's own timestamp, against the archive's
   * sealed database clock): a withdrawal must survive a restore (GDPR-3). Read before the delete.
   */
  private consentsAfter(tx: PlatformTx, centreId: string, takenAt: Date) {
    return tx.consentRecord.findMany({ where: { centreId, createdAt: { gt: takenAt } }, orderBy: { id: 'asc' } })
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

  private async storageKeysOf(tx: PlatformTx, centreId: string): Promise<string[]> {
    const documents = await tx.document.findMany({ where: { centreId }, select: { storageKey: true } })
    return documents.map((d) => d.storageKey)
  }

  /**
   * Snapshot account id → this database's id, by Keycloak subject. A missing account is inserted as the snapshot has
   * it, never updating an existing row (`ON CONFLICT DO NOTHING`): a subject or e-mail another account holds here fails
   * the restore with `RESTORE_ACCOUNT_CONFLICT`. Not `app_sync_user_account`, whose upsert would rewrite a row.
   */
  private async remapAccounts(tx: PlatformTx, accounts: Row[]): Promise<Map<string, string>> {
    const map = new Map<string, string>()
    for (const account of accounts) {
      const subject = String(account.keycloak_subject)
      const existing = await tx.userAccount.findUnique({ where: { keycloakSubject: subject }, select: { id: true } })
      let id = existing?.id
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
