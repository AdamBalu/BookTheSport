import { HttpStatus, Injectable, Provider } from '@nestjs/common'
import { createHash } from 'node:crypto'

import { CentreSnapshot, Prisma, SnapshotKind, SnapshotStatus } from '../../../generated/prisma'
import { AuditService } from '../../audit/audit.service'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { describeError } from '../../common/exceptions/error-description'
import { uniqueViolationFields } from '../../common/exceptions/unique-violation'
import { AppConfigService } from '../../config/app-config.service'
import { DocumentBytes } from '../../documents/document-bytes.service'
import { CustomLogger } from '../../logging/logger.service'
import { PlatformDb, PlatformTx } from '../db/platform-db.service'
import { PlatformActor } from '../platform-actor.service'
import {
  ARCHIVE_FORMAT_VERSION,
  ArchiveInvalidError,
  ArchiveMeta,
  ArchiveRecord,
  openArchive,
  sealArchive,
} from './archive'
import { ACCOUNT_TABLE, CENTRE_TABLE, exportSelectList, ident, readCatalog } from './catalog'
import {
  DATA_JOB_STATEMENT_TIMEOUT,
  DATA_JOB_STEP,
  DataJobFailure,
  DataJobRunner,
  dataJobRunning,
  scrubbedError,
} from './data-job.runner'
import { SnapshotManifest } from './snapshot-manifest'
import { CentreSnapshotDto } from './snapshots.dto'
import { DataJobFailureEnum } from './snapshots.enum'
import { SnapshotsMapper } from './snapshots.mapper'
import { FilesystemSnapshotStore } from './store/filesystem.driver'
import { SnapshotStore } from './store/snapshot-store'

const DAY_MS = 24 * 60 * 60 * 1_000
/** A UserAccount id in an FK or `updated_by` column. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/** The snapshot store's provider: declared here because only this service may import the store (dependency-cruiser). */
export const SNAPSHOT_STORE_PROVIDER: Provider = {
  provide: SnapshotStore,
  useFactory: (config: AppConfigService) => new FilesystemSnapshotStore(config.snapshotStore.dir),
  inject: [AppConfigService],
}

/** What one consistent read of a centre yields, before its document bytes are added. */
interface CentreExport {
  records: ArchiveRecord[]
  counts: Record<string, number>
  storageKeys: string[]
  /** The database clock at the snapshot's first read. */
  exportedAt: Date
  slug: string
  name: string
  schemaFingerprint: string
}

const parseLines = (rows: { line: string }[]): Record<string, unknown>[] =>
  rows.map((r) => JSON.parse(r.line) as Record<string, unknown>)

/**
 * Single-centre snapshots (XC-6, ADR-0034 draft): the export, the store and retention. The only user of the snapshot
 * store; the restore reads manifests and archives through here.
 */
@Injectable()
export class SnapshotService {
  constructor(
    private readonly platformDb: PlatformDb,
    private readonly actor: PlatformActor,
    private readonly runner: DataJobRunner,
    private readonly mapper: SnapshotsMapper,
    private readonly audit: AuditService,
    private readonly store: SnapshotStore,
    private readonly documentBytes: DocumentBytes,
    private readonly config: AppConfigService,
    private readonly logger: CustomLogger,
  ) {}

  /** `POST …/snapshots`: claims the centre's data-job slot, answers the running row, exports in the background. */
  async create(centreId: string): Promise<CentreSnapshotDto> {
    const accountId = await this.actor.accountId()
    const snapshot = await this.platformDb.run(async (tx) => {
      await tx.centre.findUniqueOrThrow({ where: { id: centreId }, select: { id: true } })
      await this.runner.claim(tx, centreId)
      const row = await this.insertRunning(tx, centreId, SnapshotKind.manual, accountId)
      await this.audit.recordPlatform(
        tx,
        {
          entityType: 'CentreSnapshot',
          entityId: row.id,
          oldValues: null,
          newValues: { centreId, kind: row.kind, status: row.status },
        },
        accountId,
      )
      return row
    })
    this.runner.start(() => this.runExportJob(snapshot.id, centreId))
    return this.mapper.mapCentreSnapshotToDto(snapshot)
  }

  /** The centre's snapshots, newest first. Rows outlive their centre (no FK), so an unknown centre lists none. */
  async getAll(
    centreId: string,
    query: { pageSize: number; pageNumber: number },
  ): Promise<{ data: CentreSnapshotDto[]; total: number }> {
    const [rows, total] = await this.platformDb.run(async (tx) => [
      await tx.centreSnapshot.findMany({
        where: { centreId },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: query.pageSize,
        skip: query.pageNumber * query.pageSize,
      }),
      await tx.centreSnapshot.count({ where: { centreId } }),
    ])
    return { data: this.mapper.mapArrayCentreSnapshotToDto(rows), total }
  }

  /**
   * The automatic snapshot a restore takes of an existing centre first. Runs inside the restore job, which holds the
   * centre's data-job slot, so it claims nothing; it throws when the export fails, which fails the restore.
   */
  async exportBeforeRestore(centreId: string, accountId: string): Promise<string> {
    const snapshot = await this.platformDb.run((tx) =>
      this.insertRunning(tx, centreId, SnapshotKind.pre_restore, accountId),
    )
    await this.runExport(snapshot.id, centreId)
    return snapshot.id
  }

  /** The manifest of a snapshot in the store (of this database or another), or null. */
  getManifest(snapshotId: string): Promise<SnapshotManifest | null> {
    return this.store.getManifest(snapshotId)
  }

  /** The job row of a snapshot of this database, if any (a snapshot from another database has none here). */
  findRow(snapshotId: string): Promise<CentreSnapshot | null> {
    return this.platformDb.run((tx) => tx.centreSnapshot.findUnique({ where: { id: snapshotId } }))
  }

  /**
   * Pass 1 of a restore: the archive must be exactly the manifest's file (size, sha256) and authenticate under this
   * key; its authenticated first record must equal the manifest (id, centre, fingerprint, time); it must hold exactly
   * the manifest's per-table counts, only rows of the manifest's centre, and only bytes of its own Document rows.
   */
  async readVerified(manifest: SnapshotManifest): Promise<{ meta: ArchiveMeta; records: ArchiveRecord[] }> {
    const { encryptionKey, encryptionKeyId } = this.config.snapshotStore
    let records: ArchiveRecord[]
    try {
      const archive = await this.store.getArchive(manifest.snapshotId)
      if (archive.length !== manifest.byteSize || sha256(archive) !== manifest.sha256) {
        throw new ArchiveInvalidError('The snapshot archive does not match its manifest.')
      }
      records = await openArchive(archive, { key: encryptionKey, keyId: encryptionKeyId })
    } catch (err: unknown) {
      throw new DataJobFailure(DataJobFailureEnum.ARCHIVE_INVALID, describeError(err))
    }
    const invalid = (message: string) => new DataJobFailure(DataJobFailureEnum.ARCHIVE_INVALID, message)
    const [meta] = records
    if (meta?.kind !== 'meta') throw invalid('The archive has no authenticated metadata.')
    const claimed = [manifest.snapshotId, manifest.centreId, manifest.schemaFingerprint, manifest.createdAt]
    const sealed = [meta.snapshotId, meta.centreId, meta.schemaFingerprint, meta.createdAt]
    if (claimed.some((value, i) => value !== sealed[i])) throw invalid('The manifest differs from the sealed archive.')
    const counts: Record<string, number> = {}
    let declared: Record<string, number> | null = null
    const documentKeys = new Set<unknown>()
    const byteKeys: string[] = []
    for (const record of records) {
      const table = recordTable(record)
      if (table) counts[table] = (counts[table] ?? 0) + 1
      if (record.kind === 'end') declared = record.counts
      if (record.kind === 'row' && record.table === 'document') documentKeys.add(record.row.storage_key)
      if (record.kind === 'document_bytes') byteKeys.push(record.storageKey)
      const centreId = record.kind === 'row' ? record.row.centre_id : record.kind === 'centre' ? record.row.id : null
      if (centreId !== null && centreId !== meta.centreId) throw invalid('The archive holds a row of another centre.')
    }
    if (byteKeys.some((key) => !key.startsWith(`${meta.centreId}/`) || !documentKeys.has(key))) {
      throw invalid("The archive holds bytes that are not one of its centre's documents.")
    }
    if (!sameCounts(counts, manifest.counts) || !declared || !sameCounts(declared, manifest.counts)) {
      throw new DataJobFailure(DataJobFailureEnum.COUNTS_MISMATCH, 'The archive does not hold the manifest counts.')
    }
    return { meta, records }
  }

  /** Retention: ready snapshots past `expiresAt` lose their files and become `expired`. Runs when a job starts. */
  async expire(): Promise<void> {
    const now = new Date()
    const expired = await this.platformDb.run((tx) =>
      tx.centreSnapshot.findMany({
        where: { status: SnapshotStatus.ready, expiresAt: { lte: now } },
        select: { id: true },
      }),
    )
    for (const { id } of expired) {
      await this.store.delete(id)
      await this.platformDb.run((tx) =>
        tx.centreSnapshot.update({ where: { id }, data: { status: SnapshotStatus.expired } }),
      )
    }
  }

  private async insertRunning(
    tx: PlatformTx,
    centreId: string,
    kind: SnapshotKind,
    accountId: string,
  ): Promise<CentreSnapshot> {
    try {
      return await tx.centreSnapshot.create({ data: { centreId, kind, requestedByAccountId: accountId } })
    } catch (err: unknown) {
      // platform_centre_snapshot_one_running: only reachable around claim(), but never a 500.
      if (uniqueViolationFields(err)?.includes('centre_id')) throw dataJobRunning()
      throw err
    }
  }

  private async runExportJob(snapshotId: string, centreId: string): Promise<void> {
    try {
      await this.expire()
      await this.runExport(snapshotId, centreId)
    } catch (err: unknown) {
      this.logger.errorWithCapture(
        { message: 'A snapshot export failed.', code: 'SNAPSHOT_EXPORT_FAILED', snapshotId },
        scrubbedError(err),
      )
    }
  }

  /** Reads, seals and stores one export, then marks the row ready; on failure marks it failed and rethrows. */
  private async runExport(snapshotId: string, centreId: string): Promise<void> {
    try {
      const exported = await this.platformDb.run((tx) => this.readCentre(tx, centreId), {
        ...DATA_JOB_STEP,
        isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
      })
      const { encryptionKey, encryptionKeyId, retentionDays } = this.config.snapshotStore
      const createdAt = exported.exportedAt.toISOString()
      const meta: ArchiveMeta = {
        kind: 'meta',
        snapshotId,
        centreId,
        schemaFingerprint: exported.schemaFingerprint,
        createdAt,
      }
      const records: ArchiveRecord[] = [meta, ...exported.records]
      for (const storageKey of exported.storageKeys) {
        const bytes = await this.documentBytes.read(storageKey)
        records.push({ kind: 'document_bytes', storageKey, data: bytes.toString('base64') })
      }
      records.push({ kind: 'end', counts: exported.counts })
      const archive = await sealArchive(records, { key: encryptionKey, keyId: encryptionKeyId })
      const finishedAt = new Date()
      const manifest: SnapshotManifest = {
        snapshotId,
        formatVersion: ARCHIVE_FORMAT_VERSION,
        keyId: encryptionKeyId,
        centreId,
        slug: exported.slug,
        name: exported.name,
        schemaFingerprint: exported.schemaFingerprint,
        counts: exported.counts,
        byteSize: archive.length,
        sha256: sha256(archive),
        createdAt,
      }
      await this.store.put(manifest, archive)
      await this.platformDb.run((tx) =>
        tx.centreSnapshot.update({
          where: { id: snapshotId },
          data: {
            status: SnapshotStatus.ready,
            schemaFingerprint: manifest.schemaFingerprint,
            byteSize: BigInt(manifest.byteSize),
            sha256: manifest.sha256,
            counts: manifest.counts,
            finishedAt,
            expiresAt: new Date(finishedAt.getTime() + retentionDays * DAY_MS),
          },
        }),
      )
    } catch (err: unknown) {
      const failureCode = err instanceof DataJobFailure ? err.code : DataJobFailureEnum.INTERNAL
      await this.platformDb.run((tx) =>
        tx.centreSnapshot.update({
          where: { id: snapshotId },
          data: { status: SnapshotStatus.failed, failureCode, finishedAt: new Date() },
        }),
      )
      throw err
    }
  }

  /**
   * One consistent, read-only snapshot (REPEATABLE READ) of the centre: every tenant table `WHERE centre_id`, the
   * centre row, and the accounts its rows reference (FK columns and `updated_by`). Identifiers come from the catalog;
   * the centre id is a bound parameter.
   */
  private async readCentre(tx: PlatformTx, centreId: string): Promise<CentreExport> {
    await tx.$executeRaw`SET TRANSACTION READ ONLY`
    await tx.$executeRawUnsafe(`SET LOCAL statement_timeout = '${DATA_JOB_STATEMENT_TIMEOUT}'`)
    // The first query: REPEATABLE READ takes its snapshot here, so this is the moment the export reflects.
    const [clock] = await tx.$queryRaw<{ t: Date }[]>`SELECT clock_timestamp() AS t`
    if (!clock) throw new Error('The database clock returned no row.')
    const catalog = await readCatalog(tx)
    const [centre] = parseLines(
      await tx.$queryRawUnsafe<{ line: string }[]>(
        `SELECT row_to_json(r)::text AS line FROM (SELECT ${exportSelectList(catalog.centreColumns)}
         FROM ${ident(CENTRE_TABLE)} WHERE id = $1::uuid) r`,
        centreId,
      ),
    )
    if (!centre) throw new Error('The centre to export does not exist.')
    const records: ArchiveRecord[] = [{ kind: 'centre', row: centre }]
    const counts: Record<string, number> = { [CENTRE_TABLE]: 1 }
    const accountIds = new Set<string>()
    const noteAccount = (value: unknown) => {
      if (typeof value === 'string' && UUID.test(value)) accountIds.add(value)
    }
    noteAccount(centre.updated_by)
    const storageKeys: string[] = []
    for (const table of catalog.tables) {
      const orderBy = table.sequenceKey ?? (table.columns.some((c) => c.name === 'id') ? 'id' : null)
      const rows = parseLines(
        await tx.$queryRawUnsafe<{ line: string }[]>(
          `SELECT row_to_json(r)::text AS line FROM (SELECT ${exportSelectList(table.columns)}
           FROM ${ident(table.name)} WHERE centre_id = $1::uuid${orderBy ? ` ORDER BY ${ident(orderBy)}` : ''}) r`,
          centreId,
        ),
      )
      counts[table.name] = rows.length
      for (const row of rows) {
        records.push({ kind: 'row', table: table.name, row })
        for (const column of table.accountColumns) noteAccount(row[column])
        if (table.name === 'document' && typeof row.storage_key === 'string') storageKeys.push(row.storage_key)
      }
    }
    const accounts = parseLines(
      await tx.$queryRaw<{ line: string }[]>`
        SELECT row_to_json(r)::text AS line FROM (
          SELECT id, keycloak_subject, email, first_name, last_name FROM identity_user_account
          WHERE id = ANY(${[...accountIds]}::uuid[]) ORDER BY id) r`,
    )
    counts[ACCOUNT_TABLE] = accounts.length
    records.splice(1, 0, ...accounts.map((row): ArchiveRecord => ({ kind: 'account', row })))
    return {
      records,
      counts,
      storageKeys,
      exportedAt: clock.t,
      slug: String(centre.slug),
      name: String(centre.name),
      schemaFingerprint: catalog.schemaFingerprint,
    }
  }
}

/** The manifest-count bucket of an archive record, or null for bytes and the trailer. */
function recordTable(record: ArchiveRecord): string | null {
  if (record.kind === 'row') return record.table
  if (record.kind === 'centre') return CENTRE_TABLE
  if (record.kind === 'account') return ACCOUNT_TABLE
  return null
}

function sameCounts(a: Record<string, number>, b: Record<string, number>): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)])
  return [...keys].every((key) => (a[key] ?? 0) === (b[key] ?? 0))
}

const sha256 = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex')

/** The snapshot exists but has no restorable archive (still running, failed or expired). */
export const snapshotNotReady = () =>
  new AppException(HttpStatus.CONFLICT, ErrorCodeEnum.SNAPSHOT_NOT_READY, 'The snapshot is not ready.')
