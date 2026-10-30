import { INestApplication } from '@nestjs/common'
import { createHash, randomUUID } from 'node:crypto'
import { readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import request from 'supertest'

import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { seedIdentities, TEST_IDENTITIES } from '../../prisma/seed/identities.seed'
import { seedSite, SITE_DOCUMENT_IDS } from '../../prisma/seed/site.seed'
import { AppConfigService } from '../../src/config/app-config.service'
import { DocumentBytes } from '../../src/documents/document-bytes.service'
import { PLATFORM_TAG } from '../../src/platform/config'
import { openArchive } from '../../src/platform/snapshots/archive'
import { readCatalog } from '../../src/platform/snapshots/catalog'
import { RESTORES_PATH } from '../../src/platform/snapshots/config'
import { DataJobRunner } from '../../src/platform/snapshots/data-job.runner'
import { SnapshotManifest } from '../../src/platform/snapshots/snapshot-manifest'
import { ExtendedPrismaClient, PRISMA_CLIENT } from '../../src/prisma/prisma.client'
import { createTestApp } from '../create-app'
import { accountIdOf, getAuthHeader, platformAdminToken, platformHost } from '../utils/auth.utils'
import { inCentre, seedTestCentres } from '../utils/centre.utils'

const { jih, sever } = CENTRE_IDS
const snapshotsUrl = (centreId: string) => `/${PLATFORM_TAG}/centres/${centreId}/snapshots`
const RESTORES_URL = `/${PLATFORM_TAG}/${RESTORES_PATH}`
const restoreUrl = (restoreId: string) => `${RESTORES_URL}/${restoreId}`
const storeDir = () => process.env.SNAPSHOT_STORE_DIR ?? ''
const archivePath = (snapshotId: string) => join(storeDir(), `${snapshotId}.snapshot`)
const manifestPath = (snapshotId: string) => join(storeDir(), `${snapshotId}.manifest.json`)
const documentPath = (storageKey: string) => join(process.env.DOCUMENT_STORE_DIR ?? '', ...storageKey.split('/'))
const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')

const ISO = expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
const UUID = expect.stringMatching(/^[0-9a-f-]{36}$/)

/** Per tenant table: row count and an md5 over the rows' JSON (sequence keys left out where `rekeyed`). */
async function checksums(
  db: ExtendedPrismaClient,
  centreId: string,
  { rekeyed }: { rekeyed: boolean },
): Promise<Record<string, { n: number; sum: string }>> {
  const catalog = await readCatalog(db)
  const result: Record<string, { n: number; sum: string }> = {}
  for (const table of catalog.tables) {
    const drop = rekeyed && table.sequenceKey ? ` - '${table.sequenceKey}'` : ''
    const [row] = await db.$queryRawUnsafe<{ n: number; sum: string }[]>(
      `SELECT count(*)::int AS n, md5(coalesce(string_agg(x, ',' ORDER BY x), '')) AS sum
       FROM (SELECT (to_jsonb(t)${drop})::text AS x FROM "${table.name}" t WHERE centre_id = $1::uuid) s`,
      centreId,
    )
    if (row) result[table.name] = row
  }
  return result
}

const suspend = (db: ExtendedPrismaClient, centreId: string) =>
  db.centre.update({ where: { id: centreId }, data: { status: 'suspended', suspendedAt: new Date() } })
const reactivate = (db: ExtendedPrismaClient, centreId: string) =>
  db.centre.update({ where: { id: centreId }, data: { status: 'active', suspendedAt: null } })

describe('SnapshotsController / RestoresController (design §6, §10 T5)', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient

  beforeAll(async () => {
    app = await createTestApp()
    db = await seedTestCentres(app)
    await seedIdentities(db)
    await seedSite(db)
  })

  afterAll(async () => {
    await app.close()
  })

  const api = (target: INestApplication = app) => request(target.getHttpServer())
  const asPlatform = { Host: platformHost, ...platformAdminToken() }
  const idle = (target: INestApplication = app) => target.get(DataJobRunner).idle()

  /** Exports a centre through the api and waits for the job; answers the snapshot row. */
  async function exportCentre(centreId: string, target: INestApplication = app) {
    const res = await api(target).post(snapshotsUrl(centreId)).set(asPlatform)
    expect(res.status).toBe(202)
    await idle(target)
    const list = await api(target).get(snapshotsUrl(centreId)).set(asPlatform)
    const snapshot = list.body.data.find((s: { id: string }) => s.id === res.body.id)
    expect(snapshot).toEqual(expect.objectContaining({ id: res.body.id, status: 'ready' }))
    return snapshot as { id: string }
  }

  async function restore(snapshotId: string, target: INestApplication = app) {
    const res = await api(target).post(RESTORES_URL).set(asPlatform).send({ snapshotId })
    expect({ status: res.status, body: res.body }).toEqual({ status: 202, body: expect.anything() })
    await idle(target)
    return (await api(target).get(restoreUrl(res.body.id)).set(asPlatform)).body
  }

  const logoStorageKey = async () =>
    (
      await inCentre(db, jih, (tx) =>
        tx.document.findUniqueOrThrow({ where: { id: SITE_DOCUMENT_IDS.jihLogo }, select: { storageKey: true } }),
      )
    ).storageKey

  const readManifest = async (snapshotId: string) =>
    JSON.parse(await readFile(manifestPath(snapshotId), 'utf8')) as SnapshotManifest

  describe('security (every route; the route inventory of platform-access covers the full matrix)', () => {
    const routes = [
      { method: 'post', url: snapshotsUrl(jih) },
      { method: 'get', url: snapshotsUrl(jih) },
      { method: 'post', url: RESTORES_URL },
      { method: 'get', url: restoreUrl(randomUUID()) },
    ] as const

    it('answers 401 without a token, 404 to a centre admin, 403 without otp, 404 on a centre host', async () => {
      for (const { method, url } of routes) {
        const none = await api()[method](url).set({ Host: platformHost })
        const admin = await api()
          [method](url)
          .set({ Host: platformHost, ...getAuthHeader('test-centre-admin') })
        const noOtp = await api()
          [method](url)
          .set({ Host: platformHost, ...platformAdminToken({ twoFactor: false }) })
        const centreHost = await api()
          [method](url)
          .set({ ...asPlatform, Host: 'jih.bookthesport.test' })
        expect({ url, statuses: [none.status, admin.status, noOtp.status, centreHost.status] }).toEqual({
          url,
          statuses: [401, 404, 403, 404],
        })
      }
    })

    it('rejects an extra or missing restore property, and a malformed id', async () => {
      const extra = await api().post(RESTORES_URL).set(asPlatform).send({ snapshotId: randomUUID(), centreId: jih })
      expect(extra.body).toEqual({
        statusCode: 400,
        code: 'VALIDATION_FAILED',
        message: 'The request is invalid.',
        details: ['property centreId should not exist'],
      })
      const empty = await api().post(RESTORES_URL).set(asPlatform).send({})
      expect(empty.body).toEqual({
        statusCode: 400,
        code: 'VALIDATION_FAILED',
        message: 'The request is invalid.',
        details: ['snapshotId must be a UUID'],
      })
      const malformed = await api().post(snapshotsUrl('jih')).set(asPlatform)
      expect(malformed.status).toBe(400)
    })

    it('answers 404 for an unknown centre, snapshot or restore', async () => {
      const centre = await api().post(snapshotsUrl(randomUUID())).set(asPlatform)
      expect({ status: centre.status, code: centre.body.code }).toEqual({ status: 404, code: 'NOT_FOUND' })
      const snapshot = await api().post(RESTORES_URL).set(asPlatform).send({ snapshotId: randomUUID() })
      expect(snapshot.body).toEqual({
        statusCode: 404,
        code: 'NOT_FOUND',
        message: 'The snapshot was not found in the snapshot store.',
      })
      const restoreRes = await api().get(restoreUrl(randomUUID())).set(asPlatform)
      expect({ status: restoreRes.status, code: restoreRes.body.code }).toEqual({ status: 404, code: 'NOT_FOUND' })
    })
  })

  describe(`[POST] ${snapshotsUrl(':centreId')} and the archive`, () => {
    it('answers 202 with the running row, then lists it ready with size and expiry (no download link)', async () => {
      const res = await api().post(snapshotsUrl(sever)).set(asPlatform)
      expect({ status: res.status, body: res.body }).toEqual({
        status: 202,
        body: {
          id: UUID,
          kind: 'manual',
          status: 'running',
          byteSize: null,
          createdAt: ISO,
          finishedAt: null,
          expiresAt: null,
          failureCode: null,
        },
      })
      await idle()
      const list = await api().get(snapshotsUrl(sever)).set(asPlatform)
      expect(list.body).toEqual({
        data: [
          {
            id: res.body.id,
            kind: 'manual',
            status: 'ready',
            byteSize: expect.any(Number),
            createdAt: res.body.createdAt,
            finishedAt: ISO,
            expiresAt: ISO,
            failureCode: null,
          },
        ],
        pageSize: 20,
        pageNumber: 0,
        pageCount: 1,
        total: 1,
      })
      const [snapshot] = list.body.data
      const days = (Date.parse(snapshot.expiresAt) - Date.parse(snapshot.finishedAt)) / 86_400_000
      expect(days).toBe(30)
      const row = await db.centreSnapshot.findUniqueOrThrow({ where: { id: res.body.id } })
      expect(row.requestedByAccountId).toBe(await accountIdOf(db, 'test-platform-admin'))
      expect(Number(row.byteSize)).toBe((await readFile(archivePath(res.body.id))).length)
    })

    it("holds only jih's rows, its referenced accounts and its document bytes, encrypted and counted", async () => {
      const { id } = await exportCentre(jih)
      const manifest = await readManifest(id)
      const { encryptionKey, encryptionKeyId } = app.get(AppConfigService).snapshotStore
      const archive = await readFile(archivePath(id))
      expect(archive.includes(Buffer.from('Sportcentrum'))).toBe(false) // encrypted
      const records = await openArchive(archive, { key: encryptionKey, keyId: encryptionKeyId })
      const rows = records.filter((r) => r.kind === 'row')
      expect(rows.length).toBeGreaterThan(0)
      expect(rows.filter((r) => r.row.centre_id !== jih)).toEqual([])
      const accounts = records.flatMap((r) => (r.kind === 'account' ? [r.row.keycloak_subject] : []))
      expect(accounts).toEqual(expect.arrayContaining([TEST_IDENTITIES['test-centre-admin'].subject]))
      expect(accounts).not.toContain(TEST_IDENTITIES['test-sever-admin'].subject)
      const bytes = records.flatMap((r) => (r.kind === 'document_bytes' ? [r.storageKey] : []))
      expect(bytes).toEqual(expect.arrayContaining([await logoStorageKey()]))
      expect(manifest).toEqual({
        snapshotId: id,
        formatVersion: 1,
        keyId: 'test-key-1',
        centreId: jih,
        slug: 'jih',
        name: expect.any(String),
        schemaFingerprint: expect.stringMatching(/^[0-9a-f]{64}$/),
        counts: expect.objectContaining({ centre: 1, identity_user_account: accounts.length }),
        byteSize: archive.length,
        sha256: sha256(archive),
        createdAt: ISO,
      })
      const catalog = await readCatalog(db)
      for (const table of catalog.tables) {
        expect({ table: table.name, n: manifest.counts[table.name] }).toEqual({
          table: table.name,
          n: rows.filter((r) => r.table === table.name).length,
        })
      }
    })
  })

  describe('job exclusion (Review Focus 3, T1 review)', () => {
    afterEach(async () => {
      await db.centreSnapshot.deleteMany({ where: { centreId: sever, status: 'running' } })
      await db.centreRestore.deleteMany({ where: { centreId: sever, status: 'running' } })
      await reactivate(db, sever)
    })

    it('answers 409 DATA_JOB_RUNNING to an export or a restore while either kind of job runs', async () => {
      const { id: snapshotId } = await exportCentre(sever)
      await suspend(db, sever)
      for (const running of ['snapshot', 'restore'] as const) {
        if (running === 'snapshot') await db.centreSnapshot.create({ data: { centreId: sever, kind: 'manual' } })
        else await db.centreRestore.create({ data: { centreId: sever, snapshotId } })
        const exportRes = await api().post(snapshotsUrl(sever)).set(asPlatform)
        const restoreRes = await api().post(RESTORES_URL).set(asPlatform).send({ snapshotId })
        const conflict = {
          statusCode: 409,
          code: 'DATA_JOB_RUNNING',
          message: 'Another data job is running for this centre.',
        }
        expect({ running, export: exportRes.body, restore: restoreRes.body }).toEqual({
          running,
          export: conflict,
          restore: conflict,
        })
        await db.centreSnapshot.deleteMany({ where: { centreId: sever, status: 'running' } })
        await db.centreRestore.deleteMany({ where: { centreId: sever, status: 'running' } })
      }
    })

    it('two concurrent restores: exactly one 202, the other 409, one restore applied', async () => {
      const { id: snapshotId } = await exportCentre(sever)
      await suspend(db, sever)
      const before = await db.centreRestore.count({ where: { centreId: sever } })
      const responses = await Promise.all(
        [0, 1].map(() => api().post(RESTORES_URL).set(asPlatform).send({ snapshotId })),
      )
      expect(responses.map((r) => r.status).sort()).toEqual([202, 409])
      expect(responses.find((r) => r.status === 409)?.body.code).toBe('DATA_JOB_RUNNING')
      await idle()
      const restores = await db.centreRestore.findMany({ where: { centreId: sever }, skip: before })
      expect(restores.map((r) => r.status)).toEqual(['completed'])
    })

    it('the partial uniques allow one running export and one running restore per centre, not two', async () => {
      await db.centreSnapshot.create({ data: { centreId: sever, kind: 'manual' } })
      await expect(db.centreSnapshot.create({ data: { centreId: sever, kind: 'manual' } })).rejects.toMatchObject({
        code: 'P2002',
      })
      await db.centreSnapshot.create({ data: { centreId: sever, kind: 'manual', status: 'ready' } })
      await db.centreRestore.create({ data: { centreId: sever, snapshotId: randomUUID() } })
      await expect(
        db.centreRestore.create({ data: { centreId: sever, snapshotId: randomUUID() } }),
      ).rejects.toMatchObject({ code: 'P2002' })
      await db.centreRestore.create({ data: { centreId: jih, snapshotId: randomUUID() } })
      await db.centreRestore.deleteMany({ where: { centreId: jih, status: 'running' } })
    })
  })

  describe(`[POST] ${RESTORES_URL} preconditions`, () => {
    it('answers 409 CENTRE_NOT_SUSPENDED for an active centre', async () => {
      const { id } = await exportCentre(sever)
      const res = await api().post(RESTORES_URL).set(asPlatform).send({ snapshotId: id })
      expect(res.body).toEqual({
        statusCode: 409,
        code: 'CENTRE_NOT_SUSPENDED',
        message: 'Suspend the centre before restoring its data.',
      })
    })

    it('answers 409 SNAPSHOT_SCHEMA_MISMATCH when the fingerprint differs', async () => {
      const { id } = await exportCentre(sever)
      await suspend(db, sever)
      const manifest = await readManifest(id)
      await writeFile(manifestPath(id), JSON.stringify({ ...manifest, schemaFingerprint: '0'.repeat(64) }))
      const res = await api().post(RESTORES_URL).set(asPlatform).send({ snapshotId: id })
      await reactivate(db, sever)
      expect(res.body).toEqual({
        statusCode: 409,
        code: 'SNAPSHOT_SCHEMA_MISMATCH',
        message: 'The snapshot was taken with another database schema.',
      })
    })

    it('answers 409 SNAPSHOT_NOT_READY for a failed or expired snapshot', async () => {
      const row = await db.centreSnapshot.create({ data: { centreId: sever, kind: 'manual', status: 'failed' } })
      const res = await api().post(RESTORES_URL).set(asPlatform).send({ snapshotId: row.id })
      expect(res.body).toEqual({ statusCode: 409, code: 'SNAPSHOT_NOT_READY', message: 'The snapshot is not ready.' })
    })
  })

  describe('a tampered or other-key archive fails the job and changes nothing', () => {
    let snapshotId: string
    let original: Buffer

    beforeAll(async () => {
      snapshotId = (await exportCentre(sever)).id
      original = await readFile(archivePath(snapshotId))
      await suspend(db, sever)
    })

    afterAll(async () => {
      await reactivate(db, sever)
    })

    const tamper = async (mutate: (archive: Buffer) => void, { fixManifest }: { fixManifest: boolean }) => {
      const archive = Buffer.from(original)
      mutate(archive)
      await writeFile(archivePath(snapshotId), archive)
      if (fixManifest) {
        const manifest = await readManifest(snapshotId)
        await writeFile(manifestPath(snapshotId), JSON.stringify({ ...manifest, sha256: sha256(archive) }))
      }
    }

    it.each([
      ['a flipped byte', (a: Buffer) => (a[a.length - 40] = (a[a.length - 40] ?? 0) ^ 1), false],
      ['a flipped byte with a matching manifest hash (GCM tag)', (a: Buffer) => (a[60] = (a[60] ?? 0) ^ 1), true],
      ['another key id in the header (also the GCM additional data)', (a: Buffer) => (a[9] = 0x41), true],
    ])('%s', async (_name, mutate, fixManifest) => {
      await tamper(mutate, { fixManifest })
      const before = await checksums(db, sever, { rekeyed: false })
      const snapshotsBefore = await db.centreSnapshot.count({ where: { centreId: sever } })
      const result = await restore(snapshotId)
      expect(result).toEqual({
        id: UUID,
        centreId: sever,
        snapshotId,
        status: 'failed',
        failureCode: 'ARCHIVE_INVALID',
        createdAt: ISO,
        finishedAt: ISO,
      })
      expect(await checksums(db, sever, { rekeyed: false })).toEqual(before)
      // Verified before the pre-restore snapshot: a refused archive leaves no extra snapshot behind.
      expect(await db.centreSnapshot.count({ where: { centreId: sever } })).toBe(snapshotsBefore)
    })
  })

  describe('same database: export jih, mutate, suspend, restore (design §10 T5)', () => {
    it('restores jih as exported, keeps its audit rows, leaves sever identical', async () => {
      const { id: snapshotId } = await exportCentre(jih)
      const exported = await checksums(db, jih, { rekeyed: true })
      const exportedCentre = await db.centre.findUniqueOrThrow({ where: { id: jih } })

      // Mutate: a new photo (row + file), another look and name, an audit entry.
      const photoId = randomUUID()
      const storageKey = `${jih}/${photoId}.png`
      const bytes = Buffer.from('not really a png')
      await app.get(DocumentBytes).write(storageKey, bytes)
      await inCentre(db, jih, async (tx) => {
        await tx.document.create({
          data: {
            id: photoId,
            centreId: jih,
            kind: 'centre_photo',
            sensitivity: 'public',
            storageKey,
            contentType: 'image/png',
            byteSize: bytes.length,
            sha256: sha256(bytes),
            imageWidth: 1,
            imageHeight: 1,
          },
        })
        await tx.centrePhoto.create({ data: { centreId: jih, documentId: photoId, sortOrder: 9 } })
        await tx.centreSite.update({ where: { centreId: jih }, data: { accentColor: '#123456' } })
        await tx.auditLogEntry.create({
          data: { centreId: jih, actorKind: 'system', entityType: 'CentreSite', entityId: jih, newValues: {} },
        })
      })
      await db.centre.update({ where: { id: jih }, data: { name: 'Jiný název' } })
      await suspend(db, jih)
      const auditBefore = (await checksums(db, jih, { rekeyed: false })).audit_log_entry
      const severBefore = await checksums(db, sever, { rekeyed: false })

      const result = await restore(snapshotId)
      expect(result).toEqual({
        id: UUID,
        centreId: jih,
        snapshotId,
        status: 'completed',
        failureCode: null,
        createdAt: ISO,
        finishedAt: ISO,
      })

      const after = await checksums(db, jih, { rekeyed: true })
      const { audit_log_entry: auditAfterRekeyed, ...restoredTables } = after
      const { audit_log_entry: _auditExported, ...exportedTables } = exported
      expect(restoredTables).toEqual(exportedTables)
      expect(auditAfterRekeyed?.n).toBe(auditBefore?.n)
      expect((await checksums(db, jih, { rekeyed: false })).audit_log_entry).toEqual(auditBefore)
      expect(await checksums(db, sever, { rekeyed: false })).toEqual(severBefore)

      const centre = await db.centre.findUniqueOrThrow({ where: { id: jih } })
      expect(centre).toEqual({
        ...exportedCentre,
        status: 'suspended',
        suspendedAt: expect.any(Date),
        updatedAt: expect.any(Date),
        updatedBy: await accountIdOf(db, 'test-platform-admin'),
      })
      await expect(readFile(documentPath(storageKey))).rejects.toMatchObject({ code: 'ENOENT' })

      const row = await db.centreRestore.findUniqueOrThrow({ where: { id: result.id } })
      expect(row.preRestoreSnapshotId).toEqual(expect.any(String))
      const pre = await db.centreSnapshot.findUniqueOrThrow({ where: { id: row.preRestoreSnapshotId ?? '' } })
      expect({ kind: pre.kind, status: pre.status }).toEqual({ kind: 'pre_restore', status: 'ready' })
      expect((await readManifest(pre.id)).counts.centre_photo).toBe((exported.centre_photo?.n ?? 0) + 1)
      const audit = await db.auditLogEntry.findMany({ where: { centreId: null, entityId: result.id } })
      expect(audit).toEqual([
        expect.objectContaining({
          actorKind: 'platform_admin',
          actorAccountId: await accountIdOf(db, 'test-platform-admin'),
          entityType: 'CentreRestore',
          newValues: { centreId: jih, snapshotId, status: 'running' },
        }),
      ])
      await reactivate(db, jih)
    })
  })

  describe('two databases: export jih in A, restore into B (absent there)', () => {
    let appB: INestApplication

    beforeAll(async () => {
      appB = await createTestApp()
    })

    afterAll(async () => {
      await appB.close()
    })

    it("recreates jih in B with the manifest's counts, its accounts and its document bytes", async () => {
      const { id: snapshotId } = await exportCentre(jih)
      const manifest = await readManifest(snapshotId)
      const logoKey = await logoStorageKey()
      const logo = await readFile(documentPath(logoKey))
      await rm(documentPath(logoKey)) // as if B ran on another machine: the bytes come from the archive

      const result = await restore(snapshotId, appB)
      expect(result).toEqual(expect.objectContaining({ centreId: jih, status: 'completed', failureCode: null }))

      const dbB = appB.get<ExtendedPrismaClient>(PRISMA_CLIENT)
      const countsB = await checksums(dbB, jih, { rekeyed: true })
      const catalog = await readCatalog(dbB)
      for (const table of catalog.tables) {
        expect({ table: table.name, n: countsB[table.name]?.n }).toEqual({
          table: table.name,
          n: manifest.counts[table.name],
        })
      }
      const centreB = await dbB.centre.findUniqueOrThrow({ where: { id: jih } })
      expect({ slug: centreB.slug, status: centreB.status }).toEqual({ slug: 'jih', status: 'suspended' })
      const admin = await dbB.userAccount.findUniqueOrThrow({
        where: { keycloakSubject: TEST_IDENTITIES['test-centre-admin'].subject },
      })
      const member = await inCentre(dbB, jih, (tx) =>
        tx.staffMember.findFirstOrThrow({ where: { userAccountId: admin.id } }),
      )
      expect(member.role).toBe('centre_admin')
      expect(sha256(await readFile(documentPath(logoKey)))).toBe(sha256(logo))
    })
  })

  describe('job lifecycle', () => {
    it('marks jobs still running at boot as failed INTERRUPTED', async () => {
      const snapshot = await db.centreSnapshot.create({ data: { centreId: sever, kind: 'manual' } })
      const restoreRow = await db.centreRestore.create({ data: { centreId: sever, snapshotId: snapshot.id } })
      await app.get(DataJobRunner).onApplicationBootstrap()
      const rows = [
        await db.centreSnapshot.findUniqueOrThrow({ where: { id: snapshot.id } }),
        await db.centreRestore.findUniqueOrThrow({ where: { id: restoreRow.id } }),
      ]
      expect(
        rows.map((r) => ({ status: r.status, failureCode: r.failureCode, finished: r.finishedAt !== null })),
      ).toEqual([
        { status: 'failed', failureCode: 'INTERRUPTED', finished: true },
        { status: 'failed', failureCode: 'INTERRUPTED', finished: true },
      ])
    })

    it('deletes expired archives and marks their rows expired when the next job starts', async () => {
      const { id } = await exportCentre(sever)
      await db.centreSnapshot.update({ where: { id }, data: { expiresAt: new Date(Date.now() - 1_000) } })
      await exportCentre(sever)
      expect((await db.centreSnapshot.findUniqueOrThrow({ where: { id } })).status).toBe('expired')
      await expect(readFile(archivePath(id))).rejects.toMatchObject({ code: 'ENOENT' })
      await expect(readFile(manifestPath(id))).rejects.toMatchObject({ code: 'ENOENT' })
      const res = await api().post(RESTORES_URL).set(asPlatform).send({ snapshotId: id })
      expect(res.body.code).toBe('SNAPSHOT_NOT_READY')
    })
  })
})
