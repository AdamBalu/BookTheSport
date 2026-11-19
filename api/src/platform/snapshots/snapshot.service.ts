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
import { TrialAccessPort } from '../trials/trial-access.port'
import {
  ARCHIVE_FORMAT_VERSION,
  ArchiveInvalidError,
  ArchiveMeta,
  ArchiveRecord,
  ArchiveWriter,
  readArchive,
} from './archive'
import { ACCOUNT_TABLE, CENTRE_TABLE, exportSelectList, ident, readCatalog } from './catalog'
import { DataJobFailure, DataJobRunner, dataJobRunning, scrubbedError } from './data-job.runner'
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

/** What the rows' pass over a centre leaves for the rest of the export. */
interface CentreExport {
  counts: Record<string, number>
  storageKeys: string[]
  /** The database clock at the snapshot's first read. */
  exportedAt: Date
  slug: string
  name: string
  schemaFingerprint: string
}

/** What pass 1 of a restore proved and keeps: everything but the rows and the bytes, which later passes read again. */
export interface VerifiedArchive {
  meta: ArchiveMeta
  centre: Record<string, unknown>
  accounts: Record<string, unknown>[]
  /** Document storage key → sha256 of its base64 bytes, so a later read can use nothing but what was verified. */
  documents: Map<string, string>
  /** The keys that sealed the merchant secrets in the archive (payments design §7.7). */
  gatewayKeyRefs: string[]
}

/** A server-side cursor per table, one at a time inside the export's transaction. */
const EXPORT_CURSOR = 'snapshot_export'
const FETCH_SIZE = 1_000
/** Merchant secrets stay sealed through a restore, so the keyring must still hold what sealed them. */
const GATEWAY_ACCOUNT_TABLE = 'payment_gateway_account'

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
    private readonly trials: TrialAccessPort,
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

  /**
   * The `pre_import` snapshot of the import's `commit` (data migration plan P6): claims the slot, awaits the export. A
   * throw means no usable snapshot. The caller runs outside any request, and must take its session lock only after this.
   */
  exportPreImport(centreId: string, accountId: string): Promise<string> {
    return this.runner.isolated(async () => {
      const snapshot = await this.platformDb.run(async (tx) => {
        await tx.centre.findUniqueOrThrow({ where: { id: centreId }, select: { id: true } })
        await this.runner.claim(tx, centreId)
        return this.insertRunning(tx, centreId, SnapshotKind.pre_import, accountId)
      })
      await this.runExport(snapshot.id, centreId)
      return snapshot.id
    })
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
   * The archive's records, for any pass of a restore. Reaching the end of the loop proves it is exactly the manifest's
   * file (size, sha256) and authenticates under this key, so a file changed since pass 1 throws here. Until then the
   * records are unauthenticated (see `readArchive`). Any failure is `ARCHIVE_INVALID`.
   */
  async *readRecords(manifest: SnapshotManifest): AsyncGenerator<ArchiveRecord> {
    const { encryptionKey, encryptionKeyId } = this.config.snapshotStore
    const hash = createHash('sha256')
    let byteSize = 0
    const measured = async function* (file: AsyncIterable<Uint8Array>) {
      for await (const chunk of file) {
        hash.update(chunk)
        byteSize += chunk.length
        yield chunk
      }
    }
    try {
      const file = (await this.store.openRead(manifest.snapshotId)) as AsyncIterable<Uint8Array>
      yield* readArchive(measured(file), { key: encryptionKey, keyId: encryptionKeyId })
      if (byteSize !== manifest.byteSize || hash.digest('hex') !== manifest.sha256) {
        throw new ArchiveInvalidError('The snapshot archive does not match its manifest.')
      }
    } catch (err: unknown) {
      throw new DataJobFailure(DataJobFailureEnum.ARCHIVE_INVALID, describeError(err))
    }
  }

  /**
   * Pass 1 of a restore: reads the whole archive and uses nothing of it until the end. The file must be the manifest's
   * and authenticate (`readRecords`); its authenticated first record must equal the manifest (id, centre, fingerprint,
   * time); it must hold exactly the manifest's per-table counts, only rows of the manifest's centre, and only bytes of
   * its own Document rows.
   */
  async verifyArchive(manifest: SnapshotManifest): Promise<VerifiedArchive> {
    const invalid = (message: string) => new DataJobFailure(DataJobFailureEnum.ARCHIVE_INVALID, message)
    let meta: ArchiveMeta | null = null
    let centre: Record<string, unknown> | null = null
    let declared: Record<string, number> | null = null
    const accounts: Record<string, unknown>[] = []
    const counts: Record<string, number> = {}
    const documentKeys = new Set<unknown>()
    const documents = new Map<string, string>()
    const gatewayKeyRefs: string[] = []
    for await (const record of this.readRecords(manifest)) {
      if (!meta) {
        if (record.kind !== 'meta') throw invalid('The archive has no authenticated metadata.')
        meta = record
        const claimed = [manifest.snapshotId, manifest.centreId, manifest.schemaFingerprint, manifest.createdAt]
        const sealed = [meta.snapshotId, meta.centreId, meta.schemaFingerprint, meta.createdAt]
        if (claimed.some((value, i) => value !== sealed[i])) {
          throw invalid('The manifest differs from the sealed archive.')
        }
      }
      const table = recordTable(record)
      if (table) counts[table] = (counts[table] ?? 0) + 1
      if (record.kind === 'end') declared = record.counts
      if (record.kind === 'centre') centre = record.row
      if (record.kind === 'account') accounts.push(record.row)
      if (record.kind === 'row' && record.table === 'document') documentKeys.add(record.row.storage_key)
      if (record.kind === 'row' && record.table === GATEWAY_ACCOUNT_TABLE)
        gatewayKeyRefs.push(String(record.row.key_ref))
      if (record.kind === 'document_bytes') documents.set(record.storageKey, sha256(record.data))
      const centreId = record.kind === 'row' ? record.row.centre_id : record.kind === 'centre' ? record.row.id : null
      if (centreId !== null && centreId !== meta.centreId) throw invalid('The archive holds a row of another centre.')
    }
    if (!meta) throw invalid('The archive has no authenticated metadata.')
    const { centreId: owner } = meta
    if ([...documents.keys()].some((key) => !key.startsWith(`${owner}/`) || !documentKeys.has(key))) {
      throw invalid("The archive holds bytes that are not one of its centre's documents.")
    }
    if (!sameCounts(counts, manifest.counts) || !declared || !sameCounts(declared, manifest.counts)) {
      throw new DataJobFailure(DataJobFailureEnum.COUNTS_MISMATCH, 'The archive does not hold the manifest counts.')
    }
    if (!centre) throw invalid('The archive holds no centre row.')
    return { meta, centre, accounts, documents, gatewayKeyRefs }
  }

  /**
   * Pass 1b of a restore: the document bytes, one at a time, each only if it is what pass 1 verified. A new read of the
   * file hands out unauthenticated bytes (see `readArchive`), and these go straight to the document store.
   */
  async *readDocuments(
    manifest: SnapshotManifest,
    { documents }: VerifiedArchive,
  ): AsyncGenerator<{ storageKey: string; bytes: Buffer }> {
    if (documents.size === 0) return
    for await (const record of this.readRecords(manifest)) {
      if (record.kind !== 'document_bytes') continue
      if (documents.get(record.storageKey) !== sha256(record.data)) {
        throw new DataJobFailure(DataJobFailureEnum.ARCHIVE_INVALID, 'The archive changed after it was verified.')
      }
      yield { storageKey: record.storageKey, bytes: Buffer.from(record.data, 'base64') }
    }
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
    // Trial design §4.3: a trial has no snapshots, of any kind, so none ever blocks its purge.
    await this.trials.assertNotTrialCentre(tx, centreId)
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

  /**
   * Reads, seals and stores one export, then marks the row ready; on failure marks it failed and rethrows. Both ends are
   * conditional: a row no longer `running` was marked by an api's boot sweep, and stays as the sweep left it.
   */
  private async runExport(snapshotId: string, centreId: string): Promise<void> {
    try {
      const manifest = await this.writeArchive(snapshotId, centreId)
      await this.store.commitWrite(manifest)
      const { retentionDays } = this.config.snapshotStore
      const finishedAt = new Date()
      const { count } = await this.platformDb.run((tx) =>
        tx.centreSnapshot.updateMany({
          where: { id: snapshotId, status: SnapshotStatus.running },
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
      if (count === 0) {
        await this.store.delete(snapshotId)
        throw new DataJobFailure(DataJobFailureEnum.INTERRUPTED, 'The snapshot was marked as interrupted meanwhile.')
      }
    } catch (err: unknown) {
      const failureCode = err instanceof DataJobFailure ? err.code : DataJobFailureEnum.INTERNAL
      await this.platformDb.run((tx) =>
        tx.centreSnapshot.updateMany({
          where: { id: snapshotId, status: SnapshotStatus.running },
          data: { status: SnapshotStatus.failed, failureCode, finishedAt: new Date() },
        }),
      )
      throw err
    }
  }

  /**
   * The archive as a temporary file: the rows in one step, then the document bytes one at a time outside it, so that
   * step is no longer than the rows need. Answers the manifest; `commitWrite` makes it visible.
   */
  private async writeArchive(snapshotId: string, centreId: string): Promise<SnapshotManifest> {
    const { encryptionKey, encryptionKeyId } = this.config.snapshotStore
    const writer = new ArchiveWriter(await this.store.openWrite(snapshotId), {
      key: encryptionKey,
      keyId: encryptionKeyId,
    })
    try {
      const exported = await this.platformDb.run((tx) => this.writeCentre(tx, snapshotId, centreId, writer), {
        ...this.runner.step,
        isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
      })
      for (const storageKey of exported.storageKeys) {
        const bytes = await this.documentBytes.read(storageKey)
        await writer.write({ kind: 'document_bytes', storageKey, data: bytes.toString('base64') })
      }
      await writer.write({ kind: 'end', counts: exported.counts })
      const sealed = await writer.finish()
      return {
        snapshotId,
        formatVersion: ARCHIVE_FORMAT_VERSION,
        keyId: encryptionKeyId,
        centreId,
        slug: exported.slug,
        name: exported.name,
        schemaFingerprint: exported.schemaFingerprint,
        counts: exported.counts,
        ...sealed,
        createdAt: exported.exportedAt.toISOString(),
      }
    } catch (err: unknown) {
      await writer.abort()
      await this.store.abortWrite(snapshotId)
      throw err
    }
  }

  /**
   * One consistent, read-only snapshot (REPEATABLE READ) of the centre, written as it is read: `meta`, the centre row,
   * every tenant table `WHERE centre_id`, then the accounts its rows reference (FK columns and `updated_by`), which are
   * only known by then. Identifiers come from the catalog; the centre id is a bound parameter.
   */
  private async writeCentre(
    tx: PlatformTx,
    snapshotId: string,
    centreId: string,
    writer: ArchiveWriter,
  ): Promise<CentreExport> {
    await tx.$executeRaw`SET TRANSACTION READ ONLY`
    await tx.$executeRawUnsafe(`SET LOCAL statement_timeout = '${this.runner.statementTimeout}'`)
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
    await writer.write({
      kind: 'meta',
      snapshotId,
      centreId,
      schemaFingerprint: catalog.schemaFingerprint,
      createdAt: clock.t.toISOString(),
    })
    await writer.write({ kind: 'centre', row: centre })
    const counts: Record<string, number> = { [CENTRE_TABLE]: 1 }
    const accountIds = new Set<string>()
    const noteAccount = (value: unknown) => {
      if (typeof value === 'string' && UUID.test(value)) accountIds.add(value)
    }
    noteAccount(centre.updated_by)
    const storageKeys: string[] = []
    for (const table of catalog.tables) {
      const orderBy = table.sequenceKey ?? (table.columns.some((c) => c.name === 'id') ? 'id' : null)
      const select = `SELECT ${exportSelectList(table.columns)} FROM ${ident(table.name)}
        WHERE centre_id = $1::uuid${orderBy ? ` ORDER BY ${ident(orderBy)}` : ''}`
      let count = 0
      for await (const rows of this.fetchRows(tx, select, centreId)) {
        count += rows.length
        for (const row of rows) {
          await writer.write({ kind: 'row', table: table.name, row })
          for (const column of table.accountColumns) noteAccount(row[column])
          if (table.name === 'document' && typeof row.storage_key === 'string') storageKeys.push(row.storage_key)
        }
      }
      counts[table.name] = count
    }
    const accounts = parseLines(
      await tx.$queryRaw<{ line: string }[]>`
        SELECT row_to_json(r)::text AS line FROM (
          SELECT id, keycloak_subject, email, first_name, last_name FROM identity_user_account
          WHERE id = ANY(${[...accountIds]}::uuid[]) ORDER BY id) r`,
    )
    counts[ACCOUNT_TABLE] = accounts.length
    for (const row of accounts) await writer.write({ kind: 'account', row })
    return {
      counts,
      storageKeys,
      exportedAt: clock.t,
      slug: String(centre.slug),
      name: String(centre.name),
      schemaFingerprint: catalog.schemaFingerprint,
    }
  }

  /** `select`'s rows through a server-side cursor, a page at a time. `select` is built from catalog identifiers only. */
  private async *fetchRows(
    tx: PlatformTx,
    select: string,
    centreId: string,
  ): AsyncGenerator<Record<string, unknown>[]> {
    await tx.$executeRawUnsafe(
      `DECLARE ${EXPORT_CURSOR} NO SCROLL CURSOR FOR SELECT row_to_json(r)::text AS line FROM (${select}) r`,
      centreId,
    )
    for (;;) {
      const rows = await tx.$queryRawUnsafe<{ line: string }[]>(`FETCH ${String(FETCH_SIZE)} FROM ${EXPORT_CURSOR}`)
      if (rows.length === 0) break
      yield parseLines(rows)
    }
    await tx.$executeRawUnsafe(`CLOSE ${EXPORT_CURSOR}`)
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

const sha256 = (data: string): string => createHash('sha256').update(data).digest('hex')

/** The snapshot exists but has no restorable archive (still running, failed or expired). */
export const snapshotNotReady = () =>
  new AppException(HttpStatus.CONFLICT, ErrorCodeEnum.SNAPSHOT_NOT_READY, 'The snapshot is not ready.')
