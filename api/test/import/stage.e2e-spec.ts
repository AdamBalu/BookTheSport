import { INestApplicationContext } from '@nestjs/common'
import { ClsService } from 'nestjs-cls'
import { createHash, randomUUID } from 'node:crypto'
import { appendFileSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { seedDefaultBookingRules } from '../../prisma/seed/booking.seed'
import { CATALOGUE_IDS, seedCatalogue } from '../../prisma/seed/catalogue.seed'
import { CENTRE_IDS, seedCentres } from '../../prisma/seed/centres.seed'
import { seedIdentities } from '../../prisma/seed/identities.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { AppConfigService } from '../../src/config/app-config.service'
import { ImportCliModule } from '../../src/import/cli/import-cli.module'
import { ImportCliTask } from '../../src/import/cli/import-cli.task'
import { ImportFileStore } from '../../src/import/files/import-file.store'
import { BatchCounts } from '../../src/import/stage/batch-counts'
import { StageService } from '../../src/import/stage/stage.service'
import { StagingWriter } from '../../src/import/stage/staging-writer'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { plainVoucherCodeHash } from '../../src/products/vouchers/voucher-code'
import { createTestTaskContext } from '../create-app'
import { accountIdOf } from '../utils/auth.utils'
import { ownerBooking } from '../utils/booking.utils'
import { inCentre } from '../utils/centre.utils'
import { CANONICAL_DIR, fixtureCopy, liveTableCounts, removeFolder } from '../utils/import.utils'
import { createSupportGrant, deleteSupportGrants, SupportGrantShape } from '../utils/support.utils'
import { testVoucherCodeHash } from '../utils/voucher.utils'

const JIH = CENTRE_IDS.jih
const SEVER = CENTRE_IDS.sever
/** Nothing seeded here: no customer, no booking. */
const NEVER_OPENED = CENTRE_IDS.vychod
/** The fixture's own `manifest.sourceLabel`. */
const SOURCE = 'stara-evidence-testov'
/** From the fixture: a name, an e-mail and a phone that must not leave the database or the encrypted file. */
const CANARIES = ['Božena', 'bozena.modelova.1@example.com', '700 000 001']
const CUSTOMERS_HEADER = 'id,last_name'
const HOUR = 3_600_000

/** Data migration design §5.2, §8.5, plan P4, P12: `stage` writes staging, the encrypted files and the batch, and no live row. */
describe('The import stage', () => {
  let context: INestApplicationContext
  let db: ExtendedPrismaClient
  let grantee: string
  const folders: string[] = []

  const inCls = <T>(fn: () => Promise<T>): Promise<T> => context.get(ClsService).run(fn)
  const stage = (grantId: string, dir: string = CANONICAL_DIR, centreSlug = 'sever', sourceLabel = SOURCE) =>
    inCls(() => context.get(StageService).run({ centreSlug, sourceLabel, grantId, dir }))
  const liveGrant = (shape: SupportGrantShape = 'active', centreId: string = SEVER) =>
    createSupportGrant(db, shape, { centreId })
  const copy = (): string => {
    const dir = fixtureCopy()
    folders.push(dir)
    return dir
  }
  /** A folder of one small customers file. */
  const smallFolder = (customers: string): string => {
    const dir = copy()
    for (const name of readdirSync(dir)) {
      if (name !== 'manifest.json') rmSync(join(dir, name))
    }
    writeFileSync(join(dir, 'customers.csv'), customers)
    return dir
  }
  const staged = (centreId: string, batchId: string) =>
    inCentre(
      db,
      centreId,
      (tx) =>
        tx.$queryRaw<
          {
            batch_id: string
            centre_id: string
            entity_type: string
            seq: number
            file: string
            row_no: number
            external_id: string | null
            raw: Record<string, string>
            target_id: string
            normalized: unknown
            plan: string | null
          }[]
        >`SELECT batch_id, centre_id, entity_type, seq, file, row_no, external_id, raw, target_id, normalized, plan
        FROM import_staging."row" WHERE batch_id = ${batchId}::uuid ORDER BY entity_type, seq`,
    )
  const storeFolders = (): string[] => readdirSync(context.get(AppConfigService).importStoreDir)
  const stagedCount = (centreId: string) =>
    inCentre(db, centreId, async (tx) => {
      const [row] = await tx.$queryRaw<{ count: number }[]>`
        SELECT count(*)::int AS count FROM import_staging."row" WHERE centre_id = ${centreId}::uuid`
      return row?.count ?? 0
    })
  const batchCount = (centreId: string) => inCentre(db, centreId, (tx) => tx.importBatch.count({ where: { centreId } }))
  const statusOf = async (id: string) =>
    (await db.centre.findUniqueOrThrow({ where: { id }, select: { status: true } })).status
  const setStatus = (id: string, status: 'active' | 'suspended' | 'prelive') =>
    db.centre.update({ where: { id }, data: { status, suspendedAt: status === 'suspended' ? new Date() : null } })
  const batchOf = (centreId: string, id: string) =>
    inCentre(db, centreId, (tx) => tx.importBatch.findUniqueOrThrow({ where: { id } }))
  const countsOf = async (centreId: string, id: string): Promise<BatchCounts> =>
    (await batchOf(centreId, id)).counts as unknown as BatchCounts
  const storedBytes = async (batchId: string, storeId: string): Promise<Buffer> => {
    const parts: Buffer[] = []
    for await (const part of context.get(ImportFileStore).read(batchId, storeId)) parts.push(part)
    return Buffer.concat(parts)
  }

  beforeAll(async () => {
    ;({ context, db } = await createTestTaskContext(ImportCliModule))
    await seedCentres(db)
    await seedIdentities(db)
    await seedCatalogue(db)
    await seedDefaultBookingRules(db)
    grantee = await accountIdOf(db, 'test-platform-admin')
    await setStatus(SEVER, 'prelive')
    await setStatus(JIH, 'prelive')
  }, 120_000)

  afterEach(async () => {
    jest.restoreAllMocks()
    for (const centreId of [JIH, SEVER, NEVER_OPENED])
      await inCentre(db, centreId, async (tx) => {
        await tx.$executeRaw`DELETE FROM import_staging."row"`
        await tx.importBatch.deleteMany({ where: { centreId } })
        await tx.importSource.deleteMany({ where: { centreId } })
        await tx.$executeRaw`DELETE FROM audit_log_entry WHERE entity_type IN ('ImportBatch', 'Centre')`
      })
    await deleteSupportGrants(db)
    await setStatus(SEVER, 'prelive')
    await setStatus(JIH, 'prelive')
    await setStatus(NEVER_OPENED, 'active')
    folders.splice(0).forEach(removeFolder)
  })

  afterAll(async () => {
    await context.close()
  })

  describe('what it writes', () => {
    it('every row tagged with centre and batch', async () => {
      const { batchId, counts } = await stage(await liveGrant())
      const rows = await staged(SEVER, batchId)

      expect(rows.length).toBeGreaterThan(5_000)
      expect(rows.filter((row) => row.centre_id !== SEVER || row.batch_id !== batchId)).toEqual([])
      expect(rows.length).toBe(Object.values(counts).reduce((sum, count) => sum + count, 0))
      expect(rows.filter((row) => row.normalized !== null || row.plan !== null)).toEqual([])
      expect(new Set(rows.map((row) => row.target_id)).size).toBe(rows.length)
      expect(await stagedCount(JIH)).toBe(0)
    })

    it('counts per file match the fixture, and every row reads as in its file', async () => {
      const { batchId, counts } = await stage(await liveGrant())
      const expected = JSON.parse(readFileSync(join(CANONICAL_DIR, '../expected/rows.json'), 'utf8')) as typeof counts
      expect(counts).toEqual(expected)

      const rows = await staged(SEVER, batchId)
      const customers = rows.filter((row) => row.file === 'customers')
      expect(customers[0]).toMatchObject({
        entity_type: 'customer_profile',
        seq: 1,
        row_no: 1,
        external_id: 'K00001',
        raw: { id: 'K00001', first_name: 'Božena', language: 'cs' },
      })
      expect(customers[0]?.raw).not.toHaveProperty('customer_number')
      const membership = rows.find((row) => row.file === 'group_memberships')
      expect(membership?.external_id).toContain('|')
    })

    it('no row of a live table changes', async () => {
      const grantId = await liveGrant()
      const before = await liveTableCounts(db, SEVER)
      await stage(grantId)
      expect(await liveTableCounts(db, SEVER)).toEqual(before)
    })

    it('records the batch: grant, grantee, cutover and a source found by its label', async () => {
      const grantId = await liveGrant()
      const first = await stage(grantId)
      const second = await stage(grantId)

      const batch = await batchOf(SEVER, first.batchId)
      expect(batch).toMatchObject({
        status: 'staged',
        supportGrantId: grantId,
        startedByAccountId: grantee,
        cutoverAt: new Date('2030-03-23T21:00:00.000Z'),
      })
      expect((await batchOf(SEVER, second.batchId)).sourceId).toBe(batch.sourceId)
      expect(await inCentre(db, SEVER, (tx) => tx.importSource.count())).toBe(1)
      expect((await countsOf(SEVER, first.batchId)).stage?.manifest.fullExport).toBe(true)
    })

    it('a local cutover reads on the centre’s clock', async () => {
      const dir = copy()
      const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) as Record<string, unknown>
      writeFileSync(join(dir, 'manifest.json'), JSON.stringify({ ...manifest, cutoverAt: '2030-07-01T22:00' }))
      const { batchId } = await stage(await liveGrant(), dir)
      expect((await batchOf(SEVER, batchId)).cutoverAt).toEqual(new Date('2030-07-01T20:00:00.000Z'))
    })

    it('a cutover in the hour a clock change skips is refused', async () => {
      const dir = copy()
      const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) as Record<string, unknown>
      writeFileSync(join(dir, 'manifest.json'), JSON.stringify({ ...manifest, cutoverAt: '2030-03-31T02:30' }))
      await expect(stage(await liveGrant(), dir)).rejects.toMatchObject({ code: 'MANIFEST_REFUSED' })
      expect(await batchCount(SEVER)).toBe(0)
    })

    it('writes one entry that reads as created, with counts only', async () => {
      const { batchId, counts } = await stage(await liveGrant())
      const entries = await inCentre(db, SEVER, (tx) =>
        tx.auditLogEntry.findMany({
          where: { entityType: 'ImportBatch', entityId: batchId },
          select: { centreId: true, actorKind: true, actorAccountId: true, oldValues: true, newValues: true },
        }),
      )
      expect(entries).toEqual([
        {
          centreId: SEVER,
          actorKind: 'import',
          actorAccountId: grantee,
          oldValues: null,
          newValues: { action: 'stage', ...counts },
        },
      ])
    })
  })

  describe('the centre', () => {
    const stageNew = async () => stage(await liveGrant('active', NEVER_OPENED), CANONICAL_DIR, 'vychod')

    it('active and never opened becomes prelive, with an audit entry', async () => {
      const result = await stageNew()

      expect(result).toMatchObject({ movedToPrelive: true, centreStatus: 'prelive' })
      expect(await statusOf(NEVER_OPENED)).toBe('prelive')
      const entries = await inCentre(db, NEVER_OPENED, (tx) =>
        tx.auditLogEntry.findMany({
          where: { entityType: 'Centre', entityId: NEVER_OPENED },
          select: { actorKind: true, actorAccountId: true, oldValues: true, newValues: true },
        }),
      )
      expect(entries).toEqual([
        {
          actorKind: 'import',
          actorAccountId: grantee,
          oldValues: { status: 'active' },
          newValues: { status: 'prelive' },
        },
      ])
    })

    describe('active with traces of being open (review M4)', () => {
      const refused = async (grantId: string) => {
        const before = await batchCount(SEVER)
        await expect(stage(grantId)).rejects.toMatchObject({ code: 'CENTRE_OPEN' })
        expect(await statusOf(SEVER)).toBe('active')
        expect(await batchCount(SEVER)).toBe(before)
        expect(await stagedCount(SEVER)).toBe(0)
      }

      it('customers and no bookings: refused, so nobody gets a 503, and nothing is written', async () => {
        await setStatus(SEVER, 'active')
        await refused(await liveGrant())
      })

      it('bookings: refused as well', async () => {
        await setStatus(SEVER, 'active')
        const { bookingId } = await inCentre(db, SEVER, (tx) =>
          ownerBooking(tx, {
            centreId: SEVER,
            profileId: PEOPLE_IDS.severCustomer,
            activityId: CATALOGUE_IDS.activities.severTennis,
            resourceId: CATALOGUE_IDS.resources.severCourt1,
            startsAt: new Date(Date.now() + 24 * HOUR),
            endsAt: new Date(Date.now() + 25 * HOUR),
            currency: 'EUR',
            status: 'confirmed_unpaid',
          }),
        )
        try {
          await refused(await liveGrant())
        } finally {
          await inCentre(db, SEVER, async (tx) => {
            const { orderId } = await tx.booking.findUniqueOrThrow({ where: { id: bookingId } })
            await tx.bookingEvent.deleteMany({ where: { bookingId } })
            await tx.booking.delete({ where: { id: bookingId } })
            await tx.order.delete({ where: { id: orderId } })
          })
        }
      })

      it('the forward fix the design keeps: suspended first, the same stage goes through and it stays suspended', async () => {
        await setStatus(SEVER, 'suspended')
        const result = await stage(await liveGrant())
        expect(result).toMatchObject({ movedToPrelive: false, centreStatus: 'suspended' })
      })

      it('a first booking made between the refusal and the end of the stage does not move the centre', async () => {
        const grantId = await liveGrant('active', NEVER_OPENED)
        const store = context.get(ImportFileStore)
        const put = store.put.bind(store)
        let once = true
        jest.spyOn(store, 'put').mockImplementation(async (...args) => {
          if (once) {
            once = false
            await inCentre(db, NEVER_OPENED, (tx) =>
              tx.customerProfile.create({
                data: { id: randomUUID(), centreId: NEVER_OPENED, customerNumber: 'M4-TEST', language: 'cs' },
              }),
            )
          }
          return put(...args)
        })
        try {
          const result = await stage(grantId, CANONICAL_DIR, 'vychod')
          expect(result).toMatchObject({ movedToPrelive: false, centreStatus: 'active' })
        } finally {
          await inCentre(db, NEVER_OPENED, (tx) =>
            tx.customerProfile.deleteMany({ where: { customerNumber: 'M4-TEST' } }),
          )
        }
      })
    })

    it.each(['suspended', 'prelive'] as const)('a %s centre stays %s', async (status) => {
      await setStatus(SEVER, status)
      const result = await stage(await liveGrant())
      expect(result).toMatchObject({ movedToPrelive: false, centreStatus: status })
    })

    it('says so on the console: the message of plan P12', async () => {
      const stdout = jest.spyOn(process.stdout, 'write').mockReturnValue(true)
      const grant = await liveGrant('active', NEVER_OPENED)
      await inCls(() =>
        context.get(ImportCliTask).execute({
          command: 'stage',
          flags: { centre: 'vychod', source: SOURCE, grant, dir: CANONICAL_DIR },
        }),
      )
      expect(stdout).toHaveBeenCalledWith(
        'The centre is now prelive. The change reaches the public site within a minute.\n',
      )
      expect(stdout).toHaveBeenCalledWith('customers: 327 rows\n')
    })
  })

  describe('refusals', () => {
    it.each<SupportGrantShape>(['pending', 'expired', 'revoked', 'declined'])(
      'refused with a %s grant, and nothing stored',
      async (shape) => {
        await expect(stage(await liveGrant(shape))).rejects.toMatchObject({ code: 'GRANT_NOT_LIVE' })
        expect(await batchCount(SEVER)).toBe(0)
      },
    )

    it('refused without a grant', async () => {
      await expect(stage('not-a-grant')).rejects.toMatchObject({ code: 'GRANT_NOT_LIVE' })
      expect(await batchCount(SEVER)).toBe(0)
      expect(await statusOf(SEVER)).toBe('prelive')
    })

    it('refused with another centre’s grant', async () => {
      const grant = await liveGrant('active', JIH)
      await expect(stage(grant)).rejects.toMatchObject({ code: 'GRANT_NOT_LIVE' })
    })

    it('refused for a slug no centre has', async () => {
      await expect(stage(await liveGrant(), CANONICAL_DIR, 'nikde')).rejects.toMatchObject({ code: 'CENTRE_NOT_FOUND' })
    })

    it('a CSV with an unknown column stores nothing', async () => {
      const dir = smallFolder(`${CUSTOMERS_HEADER},password_hash\nK1,Tester,secret\n`)
      const grant = await liveGrant()
      const foldersBefore = storeFolders()

      await expect(stage(grant, dir)).rejects.toMatchObject({
        code: 'CSV_REFUSED',
        message: 'customers.csv: COLUMN_UNKNOWN in column 3.',
      })
      expect(await batchCount(SEVER)).toBe(0)
      expect(await stagedCount(SEVER)).toBe(0)
      expect(storeFolders()).toEqual(foldersBefore)
      expect(await statusOf(SEVER)).toBe('prelive')
    })

    it('a bad file late in the folder stops the first file too', async () => {
      const dir = copy()
      appendFileSync(join(dir, 'past_payments.csv'), 'a row of the wrong width\n')
      await expect(stage(await liveGrant(), dir)).rejects.toMatchObject({ code: 'FILE_UNREADABLE' })
      expect(await batchCount(SEVER)).toBe(0)
      expect(await stagedCount(SEVER)).toBe(0)
    })

    it('a file the format does not know is refused', async () => {
      const dir = copy()
      writeFileSync(join(dir, 'hesla.csv'), 'id\n1\n')
      await expect(stage(await liveGrant(), dir)).rejects.toMatchObject({
        code: 'FILE_SET_REFUSED',
        message: 'FILE_UNKNOWN: hesla.csv.',
      })
    })

    it('review L1: a --source the manifest does not name is refused before anything is written', async () => {
      const before = await batchCount(SEVER)
      await expect(stage(await liveGrant(), CANONICAL_DIR, 'sever', 'stara-evidence-testv')).rejects.toMatchObject({
        code: 'SOURCE_MISMATCH',
      })
      expect(await batchCount(SEVER)).toBe(before)
      const sources = await inCentre(db, SEVER, (tx) =>
        tx.importSource.count({ where: { centreId: SEVER, label: 'stara-evidence-testv' } }),
      )
      expect(sources).toBe(0)
    })

    it('a folder without customers is refused', async () => {
      const dir = copy()
      rmSync(join(dir, 'customers.csv'))
      await expect(stage(await liveGrant(), dir)).rejects.toMatchObject({
        code: 'FILE_SET_REFUSED',
        message: 'FILE_MISSING: customers.csv.',
      })
    })

    it('a manifest with an unknown field is refused', async () => {
      const dir = copy()
      const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) as Record<string, unknown>
      writeFileSync(join(dir, 'manifest.json'), JSON.stringify({ ...manifest, extra: 1 }))
      await expect(stage(await liveGrant(), dir)).rejects.toMatchObject({
        code: 'MANIFEST_REFUSED',
        message: 'MANIFEST_FIELD_UNKNOWN: extra.',
      })
    })

    it('a file that is not UTF-8 is refused, not stored garbled', async () => {
      const dir = smallFolder('')
      writeFileSync(
        join(dir, 'customers.csv'),
        Buffer.concat([Buffer.from(`${CUSTOMERS_HEADER}\nK1,`), Buffer.from([0x8a, 0xe9]), Buffer.from('\n')]),
      )
      await expect(stage(await liveGrant(), dir)).rejects.toMatchObject({ code: 'FILE_UNREADABLE' })
      expect(await batchCount(SEVER)).toBe(0)
    })

    it('a symbolic link in the folder is refused', async () => {
      const dir = smallFolder(`${CUSTOMERS_HEADER}\nK1,Tester\n`)
      try {
        symlinkSync(join(dir, 'customers.csv'), join(dir, 'visits.csv'))
      } catch {
        // Windows without the privilege: the refusal of a directory below covers the same branch.
        mkdirSync(join(dir, 'visits.csv'))
      }
      await expect(stage(await liveGrant(), dir)).rejects.toMatchObject({
        code: 'FILE_SET_REFUSED',
        message: 'FILE_NOT_PLAIN: visits.csv.',
      })
    })

    it('an archived source takes no new batch: its tombstones are gone', async () => {
      const first = await stage(await liveGrant())
      const { sourceId } = await batchOf(SEVER, first.batchId)
      await inCentre(db, SEVER, (tx) =>
        tx.importSource.update({ where: { id: sourceId }, data: { archivedAt: new Date() } }),
      )
      await expect(stage(await liveGrant())).rejects.toMatchObject({ code: 'SOURCE_ARCHIVED' })
    })

    it('a stage that fails half way takes its batch, rows and files away', async () => {
      const writer = context.get(StagingWriter)
      const load = jest.spyOn(writer, 'load')
      load.mockImplementationOnce(StagingWriter.prototype.load.bind(writer))
      load.mockRejectedValueOnce(new Error('connection lost'))
      const foldersBefore = storeFolders()

      await expect(stage(await liveGrant('active', NEVER_OPENED), CANONICAL_DIR, 'vychod')).rejects.toThrow(
        'connection lost',
      )

      expect(await batchCount(NEVER_OPENED)).toBe(0)
      expect(await stagedCount(NEVER_OPENED)).toBe(0)
      expect(storeFolders()).toEqual(foldersBefore)
      expect(await statusOf(NEVER_OPENED)).toBe('active')
    })

    it('a grant revoked during the load stops it before the batch counts as staged', async () => {
      const grant = await liveGrant()
      const writer = context.get(StagingWriter)
      const load = StagingWriter.prototype.load.bind(writer)
      jest.spyOn(writer, 'load').mockImplementationOnce(async (...args) => {
        await inCentre(db, SEVER, (tx) =>
          tx.supportGrant.update({ where: { id: grant }, data: { revokedAt: new Date() } }),
        )
        return load(...args)
      })
      await expect(stage(grant)).rejects.toMatchObject({ code: 'GRANT_NOT_LIVE' })
      expect(await batchCount(SEVER)).toBe(0)
      expect(await stagedCount(SEVER)).toBe(0)
    })
  })

  describe('the stored file', () => {
    it('is encrypted and round-trips', async () => {
      const { batchId } = await stage(await liveGrant())
      const { files = [] } = (await countsOf(SEVER, batchId)).stage ?? {}
      const stored = files.find((file) => file.name === 'customers.csv')
      if (!stored) throw new Error('customers.csv was not stored')
      const plain = readFileSync(join(CANONICAL_DIR, 'customers.csv'))

      const onDisk = readFileSync(
        join(context.get(AppConfigService).importStoreDir, batchId, `${stored.storeId}.snapshot`),
      )
      for (const canary of CANARIES) expect(onDisk.includes(canary)).toBe(false)
      expect(onDisk.length).toBeGreaterThan(100)

      expect((await storedBytes(batchId, stored.storeId)).equals(plain)).toBe(true)
      expect(stored).toMatchObject({
        bytes: plain.length,
        sha256: createHash('sha256').update(plain).digest('hex'),
      })
      expect(files.map((file) => file.name)).toContain('manifest.json')
    })

    it('a tampered byte fails when it is read', async () => {
      const { batchId } = await stage(await liveGrant())
      const stored = (await countsOf(SEVER, batchId)).stage?.files.find((file) => file.name === 'customers.csv')
      if (!stored) throw new Error('customers.csv was not stored')
      const path = join(context.get(AppConfigService).importStoreDir, batchId, `${stored.storeId}.snapshot`)
      const bytes = readFileSync(path)
      bytes[bytes.length - 40] = (bytes[bytes.length - 40] ?? 0) ^ 0xff
      writeFileSync(path, bytes)
      await expect(storedBytes(batchId, stored.storeId)).rejects.toThrow()
    })

    it('a PDF of billing_pdfs is stored beside the files', async () => {
      const dir = copy()
      mkdirSync(join(dir, 'billing_pdfs'))
      writeFileSync(join(dir, 'billing_pdfs', 'doklad-1.pdf'), '%PDF-1.4 not really')
      const { batchId } = await stage(await liveGrant(), dir)
      const names = (await countsOf(SEVER, batchId)).stage?.files.map((file) => file.name)
      expect(names).toContain('billing_pdfs/doklad-1.pdf')
    })
  })

  describe('values', () => {
    it('no value in the log', async () => {
      const written: string[] = []
      const capture = (chunk: unknown): boolean => {
        written.push(String(chunk))
        return true
      }
      jest.spyOn(process.stdout, 'write').mockImplementation(capture)
      jest.spyOn(process.stderr, 'write').mockImplementation(capture)
      const grant = await liveGrant()
      await inCls(() =>
        context.get(ImportCliTask).execute({
          command: 'stage',
          flags: { centre: 'sever', source: SOURCE, grant, dir: CANONICAL_DIR },
        }),
      )
      jest.restoreAllMocks()
      expect(written.join('')).toContain('customers: 327 rows')
      for (const canary of CANARIES) expect(written.join('')).not.toContain(canary)
    })

    it('a refusal does not echo a header that was somebody’s data', async () => {
      const dir = smallFolder('id,Božena Modelová\nK1,x\n')
      const refusal = await stage(await liveGrant(), dir).catch((err: unknown) => err as Error)
      expect((refusal as Error).message).toBe('customers.csv: COLUMN_UNKNOWN in column 2.')
    })

    it('CSV injection-like and =1+1 ids stored as text', async () => {
      const dir = smallFolder(`${CUSTOMERS_HEADER}\n=1+1,<b>x</b>\n"'; DROP TABLE booking; --",Tester\n`)
      const { batchId } = await stage(await liveGrant(), dir)
      expect((await staged(SEVER, batchId)).map((row) => [row.external_id, row.raw.last_name])).toEqual([
        ['=1+1', '<b>x</b>'],
        ["'; DROP TABLE booking; --", 'Tester'],
      ])
    })

    it('a NUL reaches staging as a control character, for its row’s problem at check', async () => {
      const dir = smallFolder(`${CUSTOMERS_HEADER}\nK1,Ne\0vada\nK2,Tester\n`)
      const { batchId } = await stage(await liveGrant(), dir)
      expect((await staged(SEVER, batchId)).map((row) => row.raw.last_name)).toEqual(['Ne\u0001vada', 'Tester'])
    })

    it('a voucher code never reaches staging, in no column, and the row keeps what check needs', async () => {
      const dir = smallFolder(`${CUSTOMERS_HEADER}\nK1,Tester\n`)
      writeFileSync(
        join(dir, 'gift_vouchers.csv'),
        [
          'id,product_id,code,face_value,remaining_value,valid_until',
          'V1,P,Tajny-Kod-0001-ABCD,100.00,50.00,',
          'V2,P,TAJNY12,100.00,50.00,',
          ',P,Tajny-Bez-Id-0001-AB,100.00,50.00,',
          'V4,P,TAJN1,100.00,50.00,',
          'V5,P,TAJNY-1234,100.00,50.00,',
          '',
        ].join('\n'),
      )
      const { batchId } = await stage(await liveGrant(), dir)
      const rows = (await staged(SEVER, batchId)).filter((row) => row.file === 'gift_vouchers')
      expect(JSON.stringify(rows)).not.toMatch(/tajn/i)
      expect(rows.map((row) => row.raw)).toEqual([
        {
          id: 'V1',
          product_id: 'P',
          code: '*',
          code_hash: testVoucherCodeHash('Tajny-Kod-0001-ABCD'),
          code_last4: 'ABCD',
          face_value: '100.00',
          remaining_value: '50.00',
        },
        {
          id: 'V2',
          product_id: 'P',
          code: '*',
          code_hash: testVoucherCodeHash('TAJNY12'),
          code_problem: 'VOUCHER_CODE_WEAK',
          face_value: '100.00',
          remaining_value: '50.00',
        },
        {
          product_id: 'P',
          code: '*',
          code_hash: testVoucherCodeHash('Tajny-Bez-Id-0001-AB'),
          code_last4: '01AB',
          face_value: '100.00',
          remaining_value: '50.00',
        },
        {
          id: 'V4',
          product_id: 'P',
          code: '*',
          code_problem: 'VOUCHER_CODE_SHORT',
          face_value: '100.00',
          remaining_value: '50.00',
        },
        {
          id: 'V5',
          product_id: 'P',
          code: '*',
          code_hash: testVoucherCodeHash('TAJNY-1234'),
          code_last4: '1234',
          code_problem: 'VOUCHER_CODE_WEAK',
          face_value: '100.00',
          remaining_value: '50.00',
        },
      ])
      // Review 2, finding 3: what staging keeps is keyed; the plain hash a short code could be read back from is nowhere.
      for (const code of ['Tajny-Kod-0001-ABCD', 'TAJNY12', 'Tajny-Bez-Id-0001-AB', 'TAJNY-1234'])
        expect(JSON.stringify(rows)).not.toContain(plainVoucherCodeHash(code))
    })

    it('an empty cell is absent, and a BOM is tolerated', async () => {
      const dir = smallFolder(`\uFEFFid,first_name,last_name\nK1,,Tester\n`)
      const { batchId } = await stage(await liveGrant(), dir)
      expect((await staged(SEVER, batchId)).map((row) => row.raw)).toEqual([{ id: 'K1', last_name: 'Tester' }])
    })

    it('a file with no id takes its natural key as the external id', async () => {
      const { batchId } = await stage(await liveGrant())
      const rows = await staged(SEVER, batchId)
      expect(rows.find((row) => row.file === 'credit_balances')?.external_id).toBe(
        rows.find((row) => row.file === 'credit_balances')?.raw.customer_id,
      )
      expect(rows.find((row) => row.file === 'consents')?.external_id).toBeNull()
    })
  })
})
