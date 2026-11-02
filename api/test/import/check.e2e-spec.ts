import { INestApplicationContext } from '@nestjs/common'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { seedDefaultBookingRules } from '../../prisma/seed/booking.seed'
import { CATALOGUE_IDS, seedCatalogue } from '../../prisma/seed/catalogue.seed'
import { CENTRE_IDS, seedCentres } from '../../prisma/seed/centres.seed'
import { seedIdentities } from '../../prisma/seed/identities.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { CheckProblem } from '../../src/import/check/codes'
import { ImportCliModule } from '../../src/import/cli/import-cli.module'
import { FORMAT_FILES } from '../../src/import/format/format'
import { MESSAGES } from '../../src/import/report/messages'
import { BatchCounts } from '../../src/import/stage/batch-counts'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { createTestTaskContext } from '../create-app'
import { ownerBooking } from '../utils/booking.utils'
import { inCentre } from '../utils/centre.utils'
import {
  changeManifest,
  DEFECTS_PATH,
  EXPECTED_DIR,
  fixtureCopy,
  folderOf,
  importHarness,
  liveTableCounts,
  removeFolder,
  StagedRow,
  stagedRows,
} from '../utils/import.utils'
import { createSupportGrant, deleteSupportGrants, SupportGrantShape } from '../utils/support.utils'

const JIH = CENTRE_IDS.jih
const SEVER = CENTRE_IDS.sever
const CUTOVER = '2030-03-23T22:00:00+01:00'
const HEADER = 'id,first_name,last_name,email,phone,customer_number,last_visit_at,anonymised_at'
const BOOKING_HEADER = 'id,customer_id,resource_id,activity_id,starts_at,ends_at,status,amount,paid_amount'
const OUT_DIR = mkdtempSync(join(tmpdir(), 'bts-report-'))

interface Defect {
  code: string
  severity: string
  layer: string
  file: string
  row: number
  id: string
  column: string
}

const readDefects = (): Defect[] =>
  (readFileSync(DEFECTS_PATH, 'utf8').split('## Defects')[1]?.split('## Not rows')[0] ?? '')
    .split('\n')
    .filter((line) => line.startsWith('| ') && !line.startsWith('| Code') && !line.startsWith('| ---'))
    .map((line) => {
      const [code = '', severity = '', layer = '', file = '', row = '', id = '', column = ''] = line
        .split('|')
        .slice(1)
        .map((cell) => cell.trim())
      return { code, severity, layer, file, row: Number(row), id, column }
    })

const problemsOf = (rows: readonly StagedRow[]): (CheckProblem & { file: string; row: number })[] =>
  rows.flatMap((row) => (row.problems ?? []).map((problem) => ({ ...problem, file: row.file, row: row.row_no })))

const keyOf = (problem: { code: string; severity: string; file: string; row: number; column: string | null }): string =>
  [problem.file, problem.row, problem.code, problem.severity, problem.column ?? ''].join(' ')

const line = (cells: Record<string, string>): string =>
  HEADER.split(',')
    .map((column) => cells[column] ?? '')
    .join(',')

const customers = (...rows: Record<string, string>[]): string => [HEADER, ...rows.map(line)].join('\n') + '\n'

const bookings = (...rows: string[]): string => [BOOKING_HEADER, ...rows].join('\n') + '\n'

/** Data migration design §5.2, §5.3, §6, §10, §17.2: `check` finds every problem, plans every row, and leaves live data alone. */
describe('The import check', () => {
  let context: INestApplicationContext
  let db: ExtendedPrismaClient
  let harness: ReturnType<typeof importHarness>
  let staffId: string
  const folders: string[] = []

  const grant = (shape: SupportGrantShape = 'active', centreId: string = JIH) =>
    createSupportGrant(db, shape, { centreId })
  const remember = (dir: string): string => {
    folders.push(dir)
    return dir
  }
  /** Stage and check one folder at jih, with a real acting staff member. */
  const run = async (dir: string, sourceLabel = 'fake') => {
    changeManifest(dir, { actingStaffMemberId: staffId })
    const grantId = await grant()
    const { batchId } = await harness.stage({ centreSlug: 'jih', grantId, dir, sourceLabel })
    const result = await harness.check({ batchId, outDir: OUT_DIR })
    return { batchId, grantId, result, rows: await stagedRows(db, JIH, batchId) }
  }
  const small = (files: Readonly<Record<string, string>>, manifest: Readonly<Record<string, unknown>> = {}) =>
    remember(folderOf(files, { cutoverAt: CUTOVER, ...manifest }))
  const sourceIdOf = async (batchId: string): Promise<string> =>
    (await inCentre(db, JIH, (tx) => tx.importBatch.findUniqueOrThrow({ where: { id: batchId } }))).sourceId
  const batchOf = (batchId: string) =>
    inCentre(db, JIH, (tx) => tx.importBatch.findUniqueOrThrow({ where: { id: batchId } }))
  const row = (rows: readonly StagedRow[], file: string, id: string): StagedRow => {
    const found = rows.find((candidate) => candidate.file === file && candidate.external_id === id)
    if (!found) throw new Error(`No row ${file} ${id}`)
    return found
  }
  const codesOf = (found: StagedRow): string[] => (found.problems ?? []).map((problem) => problem.code)
  const liveProfile = (fields: { emailNormalized?: string; customerNumber?: string; userAccountId?: string }) =>
    inCentre(db, JIH, async (tx) => {
      const profile = await tx.customerProfile.create({ data: { centreId: JIH, language: 'cs', ...fields } })
      return profile.id
    })
  const plantRef = (
    sourceId: string,
    batchId: string,
    fields: {
      entityType: 'customer_profile' | 'booking' | 'activity' | 'gift_voucher'
      externalId: string
      entityId: string
      checksum: string
    },
  ) =>
    inCentre(db, JIH, (tx) =>
      tx.externalRef.create({ data: { centreId: JIH, sourceId, lastBatchId: batchId, ...fields } }),
    )
  const plantTombstone = (sourceId: string, hash: string, kind: 'external_id' | 'email') =>
    inCentre(db, JIH, (tx) => tx.importTombstone.create({ data: { centreId: JIH, sourceId, hash, kind } }))

  beforeAll(async () => {
    ;({ context, db } = await createTestTaskContext(ImportCliModule))
    harness = importHarness(context)
    await seedCentres(db)
    await seedIdentities(db)
    await db.centre.update({ where: { id: JIH }, data: { status: 'prelive' } })
    await seedCatalogue(db)
    await seedDefaultBookingRules(db)
    const staff = await inCentre(db, JIH, (tx) =>
      tx.staffMember.findFirstOrThrow({ where: { centreId: JIH, role: 'centre_admin', deactivatedAt: null } }),
    )
    staffId = staff.id
  }, 120_000)

  afterEach(async () => {
    jest.restoreAllMocks()
    await inCentre(db, JIH, async (tx) => {
      await tx.$executeRaw`DELETE FROM import_staging."row" WHERE centre_id = ${JIH}::uuid`
      await tx.externalRef.deleteMany({ where: { centreId: JIH } })
      await tx.importTombstone.deleteMany({ where: { centreId: JIH } })
      await tx.importBatch.deleteMany({ where: { centreId: JIH } })
      await tx.importSource.deleteMany({ where: { centreId: JIH } })
      await tx.document.deleteMany({ where: { centreId: JIH, kind: 'import_report' } })
      await tx.customerProfile.deleteMany({
        where: {
          centreId: JIH,
          id: { notIn: Object.values(PEOPLE_IDS) },
          bookings: { none: {} },
          people: { none: {} },
        },
      })
    })
    await deleteSupportGrants(db)
    await db.centre.update({ where: { id: JIH }, data: { status: 'prelive' } })
    folders.splice(0).forEach(removeFolder)
  })

  afterAll(async () => {
    removeFolder(OUT_DIR)
    await context.close()
  })

  describe('the fixture', () => {
    /** K-SMAZANA is erased and K-CISLO-OBSAZENO's number taken: the two `live` rows of defects.md. */
    const liveDefects = async (dir: string) => {
      const firstGrant = await grant()
      changeManifest(dir, { actingStaffMemberId: staffId })
      await liveProfile({ customerNumber: '100002' })
      const { batchId } = await harness.stage({ centreSlug: 'jih', grantId: firstGrant, dir })
      const sourceId = await sourceIdOf(batchId)
      await plantTombstone(sourceId, harness.tombstone(JIH, sourceId, 'K-SMAZANA'), 'external_id')
      return { batchId, result: await harness.check({ batchId, outDir: OUT_DIR }) }
    }

    it('every code: severity, row, copy, as defects.md says', async () => {
      const dir = remember(fixtureCopy())
      const { batchId, result } = await liveDefects(dir)
      const rows = await stagedRows(db, JIH, batchId)
      const defects = readDefects().filter((defect) => defect.code !== 'ROW_ERASED_HERE')

      const found = problemsOf(rows)
      const expected = defects.map((defect) =>
        keyOf({ ...defect, column: defect.column === '' ? null : defect.column }),
      )
      /** Rows of "Cases that load" with their own warning, and what a defect's own row brings along. */
      const alongside = (key: string): boolean =>
        /^customers \d+ CUSTOMER_DUPLICATE_MERGED warning email$/.test(key) ||
        /^customers (301|302) EMAIL_SHARED_DIFFERENT_NAMES warning email$/.test(key)
      expect(
        found
          .map(keyOf)
          .filter((key) => !expected.includes(key) && !alongside(key))
          .sort(),
      ).toEqual([])
      expect(expected.filter((key) => !found.map(keyOf).includes(key)).sort()).toEqual([])

      for (const { code } of found) {
        expect(MESSAGES[code].cs.length).toBeGreaterThan(0)
        expect(MESSAGES[code].en.length).toBeGreaterThan(0)
      }
      expect(result.blockerCount).toBeGreaterThan(0)
      expect(row(rows, 'customers', 'K-SMAZANA').plan).toBe('tombstoned')
      expect(row(rows, 'bookings', 'R-SMAZANA').plan).toBe('tombstoned')
    }, 120_000)

    it('names no code still to be named', () => {
      expect(readDefects().filter((defect) => defect.code.startsWith('TBD_'))).toEqual([])
      const declared = new Set(Object.keys(MESSAGES))
      expect(readDefects().filter((defect) => !declared.has(defect.code) && defect.code !== 'ROW_ERASED_HERE')).toEqual(
        [],
      )
    })

    it('no live table changes', async () => {
      const dir = remember(fixtureCopy())
      changeManifest(dir, { actingStaffMemberId: staffId })
      const grantId = await grant()
      const before = await liveTableCounts(db, JIH)
      const { batchId } = await harness.stage({ centreSlug: 'jih', grantId, dir })
      await harness.check({ batchId, outDir: OUT_DIR })
      await harness.check({ batchId, outDir: OUT_DIR })
      expect(await liveTableCounts(db, JIH)).toEqual(before)
    }, 120_000)

    it('report sha stable: a second check of the same batch answers the same', async () => {
      const { batchId, result } = await run(remember(fixtureCopy()))
      const second = await harness.check({ batchId, outDir: OUT_DIR })
      expect(second.reportSha8).toBe(result.reportSha8)
      expect(second.skipCount).toBe(result.skipCount)
      expect(second.blockerCount).toBe(result.blockerCount)
    }, 120_000)

    it('class M can never be a skip', async () => {
      const { rows } = await run(remember(fixtureCopy()))
      const classM = FORMAT_FILES.filter((file) => file.importClass === 'M').map((file) => file.file)
      expect(
        problemsOf(rows).filter((problem) => classM.includes(problem.file) && problem.severity === 'skip'),
      ).toEqual([])
    }, 120_000)

    it('open money is never a skip', async () => {
      const { rows } = await run(remember(fixtureCopy()))
      const money = ['credit_balances', 'debts', 'gift_vouchers']
      expect(problemsOf(rows).filter((problem) => money.includes(problem.file) && problem.severity === 'skip')).toEqual(
        [],
      )
      const futurePaid = rows.filter(
        (candidate) =>
          candidate.file === 'bookings' &&
          candidate.normalized?._future === true &&
          candidate.normalized.status === 'upcoming' &&
          Number(candidate.normalized.paid_amount ?? 0) > 0,
      )
      expect(futurePaid.length).toBeGreaterThan(0)
      expect(futurePaid.filter((candidate) => candidate.plan === 'skip')).toEqual([])
    }, 120_000)

    it('voucher codes absent from staging after check', async () => {
      const { rows } = await run(remember(fixtureCopy()))
      const vouchers = rows.filter((candidate) => candidate.file === 'gift_vouchers')
      expect(vouchers.length).toBe(10)
      expect(JSON.stringify(vouchers)).not.toContain('FAKE-POUKAZ')
      expect(vouchers[0]?.normalized?.code_hash).toMatch(/^[0-9a-f]{64}$/)
      expect(vouchers[0]?.normalized?.code_last4).toBe('4601')
    }, 120_000)

    it('a second check still knows the code by its hash', async () => {
      const { batchId, rows } = await run(remember(fixtureCopy()))
      await harness.check({ batchId, outDir: OUT_DIR })
      const again = await stagedRows(db, JIH, batchId)
      const voucher = (list: StagedRow[]) => row(list, 'gift_vouchers', 'V-1')
      expect(voucher(again).normalized?.code_hash).toBe(voucher(rows).normalized?.code_hash)
      expect(voucher(again).checksum).toBe(voucher(rows).checksum)
      expect(voucher(again).problems).toBeNull()
    }, 120_000)

    it('a pending file with rows reports its totals and a warning', async () => {
      const { batchId } = await run(remember(fixtureCopy()))
      const counts = (await batchOf(batchId)).counts as unknown as BatchCounts
      const entities = counts.check?.entities ?? []
      expect(entities.find((line) => line.file === 'credit_balances')?.rows).toBe(42)
      const report = await inCentre(db, JIH, (tx) => tx.importBatch.findUniqueOrThrow({ where: { id: batchId } }))
      expect(report.status).toBe('dry_run_reported')
      expect(report.reportSha256).toMatch(/^[0-9a-f]{64}$/)
      expect(report.checkedAt).not.toBeNull()
      expect(counts.check?.schemaFingerprint).toMatch(/^[0-9a-f]+$/)
    }, 120_000)

    it('expected/check-summary.json holds: rows per file and what the plan does with them', async () => {
      const dir = remember(fixtureCopy())
      const { batchId, result } = await liveDefects(dir)
      const counts = (await batchOf(batchId)).counts as unknown as BatchCounts
      const expected = JSON.parse(readFileSync(join(EXPECTED_DIR, 'check-summary.json'), 'utf8')) as unknown
      const actual = {
        blockers: result.blockerCount,
        skips: result.skipCount,
        warnings: result.warningCount,
        erased: counts.check?.erasedCount,
        entities: counts.check?.entities,
      }
      expect(actual).toEqual(expected)
    }, 120_000)
  })

  describe('row rules', () => {
    it('DST: a missing local time blocks, an ambiguous one warns and takes the first', async () => {
      const { rows } = await run(
        small({
          customers: customers({ id: 'K1', last_name: 'Tester' }),
          bookings: bookings(
            `B-1,K1,KURT,AKT,2030-03-31T02:30,2030-03-31T03:30,upcoming,100.00,0.00`,
            `B-2,K1,KURT,AKT,2030-10-27T02:30,2030-10-27T03:30,upcoming,100.00,0.00`,
            `B-3,K1,KURT,AKT,2030-06-01T10:00,2030-06-01T11:00,upcoming,100.00,0.00`,
          ),
          resources: 'id,name,activity_id,sort_order\nKURT,Kurt,AKT,1\n',
          activities: 'id,name\nAKT,Aktivita\n',
        }),
      )
      expect(codesOf(row(rows, 'bookings', 'B-1'))).toContain('LOCAL_TIME_MISSING')
      const missing = row(rows, 'bookings', 'B-1').problems?.find((problem) => problem.code === 'LOCAL_TIME_MISSING')
      expect(missing).toMatchObject({ severity: 'blocker', column: 'starts_at' })
      const ambiguous = row(rows, 'bookings', 'B-2')
      expect(ambiguous.problems?.find((problem) => problem.code === 'LOCAL_TIME_AMBIGUOUS')).toMatchObject({
        severity: 'warning',
        column: 'starts_at',
      })
      // 02:30 twice that night: the first is on summer time.
      expect(ambiguous.normalized?.starts_at).toBe('2030-10-27T00:30:00.000Z')
      expect(row(rows, 'bookings', 'B-3').normalized?.starts_at).toBe('2030-06-01T08:00:00.000Z')
    })

    it('a NUL from the file is the row’s own problem', async () => {
      const { rows } = await run(small({ customers: `${HEADER}\nK1,Ne\0vada,Tester,,,,,\n` }))
      expect(row(rows, 'customers', 'K1').problems).toEqual([
        { code: 'TEXT_INVALID', column: 'first_name', severity: 'blocker' },
      ])
    })

    it('an anonymised row needs no name and brings no contact', async () => {
      const { rows } = await run(
        small({
          customers: customers({
            id: 'K1',
            email: 'pryc@example.com',
            phone: '+420700000111',
            anonymised_at: '2029-01-01T10:00',
          }),
        }),
      )
      const found = row(rows, 'customers', 'K1')
      expect(found.problems).toBeNull()
      expect(found.normalized).not.toHaveProperty('email')
      expect(found.normalized).not.toHaveProperty('phone')
      expect(found.plan).toBe('create')
    })

    it('a phone and an e-mail read by the desk’s own rules', async () => {
      const { rows } = await run(
        small({
          customers: customers(
            { id: 'K1', last_name: 'A', email: ' Jana@Example.COM ', phone: '700 000 111' },
            { id: 'K2', last_name: 'B', email: 'x?bcc=y@example.com', phone: '123' },
          ),
        }),
      )
      expect(row(rows, 'customers', 'K1').normalized).toMatchObject({
        email: 'jana@example.com',
        phone: '+420700000111',
        phone_raw: '700 000 111',
      })
      expect(row(rows, 'customers', 'K1').problems).toBeNull()
      const bad = row(rows, 'customers', 'K2')
      expect(codesOf(bad).sort()).toEqual(['EMAIL_INVALID', 'PHONE_INVALID'])
      expect(bad.normalized).not.toHaveProperty('email')
      expect(bad.normalized).not.toHaveProperty('phone')
      expect(bad.plan).toBe('create')
    })

    it('a paid booking on hold blocks, an unpaid one is a skip', async () => {
      const { rows } = await run(
        small({
          customers: customers({ id: 'K1', last_name: 'Tester' }),
          activities: 'id,name\nAKT,Aktivita\n',
          resources: 'id,name,activity_id,sort_order\nKURT,Kurt,AKT,1\n',
          bookings: bookings(
            `B-1,K1,KURT,AKT,2030-06-01T10:00,2030-06-01T11:00,on_hold,100.00,50.00`,
            `B-2,K1,KURT,AKT,2030-06-02T10:00,2030-06-02T11:00,on_hold,100.00,`,
          ),
        }),
      )
      expect(row(rows, 'bookings', 'B-1').problems).toEqual([
        { code: 'HOLD_NOT_MOVED', column: 'status', severity: 'blocker' },
      ])
      expect(row(rows, 'bookings', 'B-1').plan).toBeNull()
      expect(row(rows, 'bookings', 'B-2').plan).toBe('skip')
    })
  })

  describe('what was paid against the amount (review M3)', () => {
    const paying = (status: string, day: string, amount: string, paid: string) =>
      small({
        customers: customers({ id: 'K1', last_name: 'Tester' }),
        activities: 'id,name\nAKT,Aktivita\n',
        resources: 'id,name,activity_id,sort_order\nKURT,Kurt,AKT,1\n',
        bookings: bookings(`B-1,K1,KURT,AKT,${day}T10:00,${day}T11:00,${status},${amount},${paid}`),
      })

    it('more paid than a future booking costs blocks: nothing would hold the difference', async () => {
      const { rows } = await run(paying('upcoming', '2030-06-01', '100.00', '100.01'))
      expect(row(rows, 'bookings', 'B-1').problems).toEqual([
        { code: 'PAID_ABOVE_AMOUNT', column: 'paid_amount', severity: 'blocker' },
      ])
      expect(row(rows, 'bookings', 'B-1').plan).toBeNull()
    })

    it.each(['played', 'no_show'])(
      'a %s booking is history: the row does not move, and it is counted',
      async (status) => {
        const { rows, result } = await run(paying(status, '2020-06-01', '100.00', '150.00'))
        expect(row(rows, 'bookings', 'B-1').problems).toEqual([
          { code: 'PAID_ABOVE_AMOUNT', column: 'paid_amount', severity: 'skip' },
        ])
        expect(row(rows, 'bookings', 'B-1').plan).toBe('skip')
        expect(result.skipCount).toBe(1)
      },
    )

    it('a cancelled booking can be true: the amount came down and the money has not gone back yet', async () => {
      const { rows } = await run(paying('cancelled', '2020-06-01', '0.00', '150.00'))
      expect(row(rows, 'bookings', 'B-1').problems).toBeNull()
      expect(row(rows, 'bookings', 'B-1').plan).toBe('create')
    })

    it('paid in full, and paid in part, are nothing to say', async () => {
      const full = await run(paying('upcoming', '2030-06-01', '100.00', '100.00'))
      expect(row(full.rows, 'bookings', 'B-1').problems).toBeNull()
      const part = await run(paying('upcoming', '2030-06-01', '100.00', '0.00'))
      expect(row(part.rows, 'bookings', 'B-1').problems).toBeNull()
    })
  })

  describe('across rows', () => {
    it('a family mailbox: the latest visitor keeps the e-mail, the others load with none', async () => {
      const { rows } = await run(
        small({
          customers: customers(
            {
              id: 'A',
              first_name: 'Jana',
              last_name: 'Nová',
              email: 'dum@example.com',
              last_visit_at: '2029-01-01T10:00',
            },
            {
              id: 'B',
              first_name: 'Petr',
              last_name: 'Nový',
              email: 'dum@example.com',
              last_visit_at: '2030-01-01T10:00',
            },
          ),
        }),
      )
      expect(row(rows, 'customers', 'B').normalized?.email).toBe('dum@example.com')
      expect(row(rows, 'customers', 'A').normalized).not.toHaveProperty('email')
      expect(row(rows, 'customers', 'A').problems?.[0]).toMatchObject({
        code: 'EMAIL_SHARED_DIFFERENT_NAMES',
        severity: 'warning',
        args: { row: '2' },
      })
      expect(row(rows, 'customers', 'A').plan).toBe('create')
      expect(row(rows, 'customers', 'B').plan).toBe('create')
    })

    it('one person twice: one target, values from the latest visit, gaps filled', async () => {
      const { rows } = await run(
        small({
          customers: customers(
            {
              id: 'A',
              first_name: 'Jana',
              last_name: 'NOVÁ',
              email: 'jana@example.com',
              phone: '+420700000222',
              last_visit_at: '2029-01-01T10:00',
            },
            {
              id: 'B',
              first_name: 'jana',
              last_name: 'Nova',
              email: 'JANA@example.com',
              last_visit_at: '2030-01-01T10:00',
            },
          ),
        }),
      )
      const first = row(rows, 'customers', 'B')
      const second = row(rows, 'customers', 'A')
      expect(first.plan).toBe('create')
      expect(first.normalized).toMatchObject({ first_name: 'jana', phone: '+420700000222', email: 'jana@example.com' })
      expect(second.plan).toBe('adopt')
      expect(second.target_id).toBe(first.target_id)
      expect(second.normalized).toMatchObject({ _duplicate_of: 'B' })
      expect(second.normalized).not.toHaveProperty('email')
      expect(codesOf(second)).toEqual(['CUSTOMER_DUPLICATE_MERGED'])
    })

    it('one name with two phones is two people', async () => {
      const { rows } = await run(
        small({
          customers: customers(
            {
              id: 'A',
              last_name: 'Nová',
              email: 'jana@example.com',
              phone: '+420700000222',
              last_visit_at: '2030-01-01T10:00',
            },
            {
              id: 'B',
              last_name: 'Nová',
              email: 'jana@example.com',
              phone: '+420700000333',
              last_visit_at: '2029-01-01T10:00',
            },
          ),
        }),
      )
      expect(codesOf(row(rows, 'customers', 'B'))).toEqual(['EMAIL_SHARED_DIFFERENT_NAMES'])
      expect(row(rows, 'customers', 'A').target_id).not.toBe(row(rows, 'customers', 'B').target_id)
    })

    it('a phone never matches: two people, two profiles, and the pair is counted', async () => {
      const { batchId, rows } = await run(
        small({
          customers: customers(
            { id: 'A', last_name: 'Nová', phone: '+420700000222' },
            { id: 'B', last_name: 'Starý', phone: '+420700000222' },
          ),
        }),
      )
      expect(row(rows, 'customers', 'A').problems).toBeNull()
      expect(row(rows, 'customers', 'A').target_id).not.toBe(row(rows, 'customers', 'B').target_id)
      expect((await batchOf(batchId)).status).toBe('dry_run_reported')
    })

    it('an id twice in a file that allows no repeat blocks, by class', async () => {
      const { rows } = await run(
        small({
          customers: customers({ id: 'K1', last_name: 'A' }, { id: 'K1', last_name: 'B' }),
          customer_notes: 'id,customer_id,text\nN1,K1,x\nN1,K1,y\n',
        }),
      )
      expect(rows.filter((found) => found.file === 'customers').map(codesOf)).toEqual([
        ['ID_REPEATED'],
        ['ID_REPEATED'],
      ])
      expect(rows.find((found) => found.file === 'customer_notes')?.plan).toBe('skip')
    })

    it('one id on two rows of a court means one target', async () => {
      const { rows } = await run(
        small({
          customers: customers({ id: 'K1', last_name: 'A' }),
          activities: 'id,name\nA1,Jedna\nA2,Dva\n',
          resources: 'id,name,activity_id,sort_order\nHALA,Hala,A1,1\nHALA,Hala,A2,1\n',
        }),
      )
      const hall = rows.filter((found) => found.file === 'resources')
      expect(hall[0]?.target_id).toBe(hall[1]?.target_id)
      expect(hall.map(codesOf)).toEqual([[], []])
    })

    it('a file naming another centre’s uuid finds nothing', async () => {
      const { rows } = await run(
        small({
          customers: customers({ id: 'K1', last_name: 'Tester' }),
          activities: 'id,name\nAKT,Aktivita\n',
          resources: 'id,name,activity_id,sort_order\nKURT,Kurt,AKT,1\n',
          bookings: bookings(
            `B-1,K1,${CATALOGUE_IDS.resources.severCourt1},AKT,2030-06-01T10:00,2030-06-01T11:00,upcoming,100.00,0.00`,
            `B-2,${PEOPLE_IDS.severCustomer},KURT,AKT,2030-06-02T10:00,2030-06-02T11:00,upcoming,100.00,0.00`,
          ),
        }),
      )
      expect(row(rows, 'bookings', 'B-1').problems?.[0]).toMatchObject({
        code: 'RESOURCE_UNKNOWN',
        severity: 'blocker',
        args: { id: CATALOGUE_IDS.resources.severCourt1 },
      })
      expect(row(rows, 'bookings', 'B-2').problems?.[0]).toMatchObject({
        code: 'CUSTOMER_UNKNOWN',
        severity: 'blocker',
      })
    })

    it('a row pointing at a row that will not load follows it', async () => {
      const { rows } = await run(
        small({
          customers: customers({ id: 'K1', last_name: 'Tester' }),
          activities: 'id,name\nAKT,Aktivita\n',
          resources: 'id,name,activity_id,sort_order\nKURT,Kurt,AKT,1\n',
          bookings: bookings(`B-1,K1,KURT,AKT,2029-06-02T10:00,2029-06-02T11:00,on_hold,100.00,`),
          visits: 'id,customer_id,booking_id,day\nV1,K1,B-1,2029-06-02\n',
        }),
      )
      expect(row(rows, 'visits', 'V1').plan).toBe('skip')
      expect(row(rows, 'visits', 'V1').problems?.[0]).toMatchObject({ code: 'REFERENCE_UNKNOWN', severity: 'skip' })
    })
  })

  describe('the plan', () => {
    it('a matching e-mail on a live profile is adopted; a number of its own is no conflict', async () => {
      const profileId = await liveProfile({ emailNormalized: 'jana@example.com', customerNumber: '777' })
      const { rows } = await run(
        small({
          customers: customers({ id: 'K1', last_name: 'Nová', email: 'jana@example.com', customer_number: '777' }),
        }),
      )
      expect(row(rows, 'customers', 'K1')).toMatchObject({ plan: 'adopt', target_id: profileId, problems: null })
    })

    it('a live number held by someone else blocks', async () => {
      await liveProfile({ customerNumber: '778' })
      const { result, rows } = await run(
        small({ customers: customers({ id: 'K1', last_name: 'A', customer_number: '778' }) }),
      )
      expect(codesOf(row(rows, 'customers', 'K1'))).toEqual(['CUSTOMER_NUMBER_TAKEN'])
      expect(row(rows, 'customers', 'K1').plan).toBeNull()
      expect(result.blockerCount).toBe(1)
    })

    it('a phone matches no live profile', async () => {
      await inCentre(db, JIH, (tx) =>
        tx.customerProfile.create({ data: { centreId: JIH, language: 'cs', phoneE164: '+420700000444' } }),
      )
      const { rows } = await run(small({ customers: customers({ id: 'K1', last_name: 'A', phone: '+420700000444' }) }))
      expect(row(rows, 'customers', 'K1').plan).toBe('create')
    })

    it('config: adopt by name, else create', async () => {
      const { rows } = await run(
        small({
          customers: customers({ id: 'K1', last_name: 'A' }),
          activities: 'id,name\nS,Squash\nN,Novinka\n',
        }),
      )
      expect(row(rows, 'activities', 'S')).toMatchObject({ plan: 'adopt', target_id: CATALOGUE_IDS.activities.squash })
      expect(row(rows, 'activities', 'N').plan).toBe('create')
    })

    it('a future overlap with a live booking blocks; history does not', async () => {
      const startsAt = new Date('2030-06-01T08:00:00.000Z')
      const { bookingId } = await inCentre(db, JIH, (tx) =>
        ownerBooking(tx, {
          centreId: JIH,
          profileId: PEOPLE_IDS.jihCustomer,
          activityId: CATALOGUE_IDS.activities.squash,
          resourceId: CATALOGUE_IDS.resources.squashKurt4,
          startsAt,
          endsAt: new Date(startsAt.getTime() + 3_600_000),
          status: 'confirmed_unpaid',
        }),
      )
      try {
        const kurt = await inCentre(db, JIH, (tx) =>
          tx.resource.findUniqueOrThrow({ where: { id: CATALOGUE_IDS.resources.squashKurt4 } }),
        )
        const { rows } = await run(
          small({
            customers: customers({ id: 'K1', last_name: 'A' }),
            activities: 'id,name\nS,Squash\n',
            resources: `id,name,activity_id,sort_order\nKURT,${kurt.name},S,1\n`,
            bookings: bookings(
              `B-1,K1,KURT,S,2030-06-01T10:30,2030-06-01T11:30,upcoming,100.00,0.00`,
              `R-1,K1,KURT,S,2020-06-01T10:30,2020-06-01T11:30,played,100.00,`,
            ),
          }),
        )
        expect(codesOf(row(rows, 'bookings', 'B-1'))).toEqual(['BOOKING_OVERLAP_LIVE'])
        expect(row(rows, 'bookings', 'R-1').problems).toBeNull()
      } finally {
        await inCentre(db, JIH, async (tx) => {
          const { orderId } = await tx.booking.findUniqueOrThrow({ where: { id: bookingId } })
          await tx.bookingEvent.deleteMany({ where: { bookingId } })
          await tx.booking.delete({ where: { id: bookingId } })
          await tx.order.delete({ where: { id: orderId } })
        })
      }
    })

    describe('a second load', () => {
      const load = (extra: Record<string, string> = {}) =>
        small({ customers: customers({ id: 'K1', last_name: 'Nová', ...extra }) })

      it('same checksum: unchanged, and the target is the ref’s', async () => {
        const first = await run(load())
        const sourceId = await sourceIdOf(first.batchId)
        const profileId = await liveProfile({})
        await plantRef(sourceId, first.batchId, {
          entityType: 'customer_profile',
          externalId: 'K1',
          entityId: profileId,
          checksum: row(first.rows, 'customers', 'K1').checksum ?? '',
        })
        const second = await run(load())
        expect(row(second.rows, 'customers', 'K1')).toMatchObject({ plan: 'unchanged', target_id: profileId })
      })

      it('changed, profile untouched: update', async () => {
        const first = await run(load())
        const sourceId = await sourceIdOf(first.batchId)
        const profileId = await liveProfile({})
        await plantRef(sourceId, first.batchId, {
          entityType: 'customer_profile',
          externalId: 'K1',
          entityId: profileId,
          checksum: 'old',
        })
        const second = await run(load())
        expect(row(second.rows, 'customers', 'K1')).toMatchObject({ plan: 'update', problems: null })
      })

      it('changed, profile edited by staff: ours wins, reported', async () => {
        const first = await run(load())
        const sourceId = await sourceIdOf(first.batchId)
        const profileId = await liveProfile({})
        await inCentre(db, JIH, (tx) =>
          tx.customerProfile.update({ where: { id: profileId }, data: { updatedBy: PEOPLE_IDS.jihCustomer } }),
        )
        await plantRef(sourceId, first.batchId, {
          entityType: 'customer_profile',
          externalId: 'K1',
          entityId: profileId,
          checksum: 'old',
        })
        const second = await run(load())
        expect(codesOf(row(second.rows, 'customers', 'K1'))).toEqual(['PROFILE_OURS_WINS'])
        expect(row(second.rows, 'customers', 'K1').plan).toBe('update')
      })

      it('a merged target is followed to its survivor', async () => {
        const first = await run(load())
        const sourceId = await sourceIdOf(first.batchId)
        const survivor = await liveProfile({})
        const merged = await liveProfile({})
        await inCentre(db, JIH, (tx) =>
          tx.customerProfile.update({ where: { id: merged }, data: { mergedIntoId: survivor, mergedAt: new Date() } }),
        )
        await plantRef(sourceId, first.batchId, {
          entityType: 'customer_profile',
          externalId: 'K1',
          entityId: merged,
          checksum: row(first.rows, 'customers', 'K1').checksum ?? '',
        })
        const second = await run(load())
        expect(row(second.rows, 'customers', 'K1').target_id).toBe(survivor)
      })

      it('changed config: ours wins, reported', async () => {
        const first = await run(
          small({ customers: customers({ id: 'K1', last_name: 'A' }), activities: 'id,name\nS,Squash\n' }),
        )
        const sourceId = await sourceIdOf(first.batchId)
        await plantRef(sourceId, first.batchId, {
          entityType: 'activity',
          externalId: 'S',
          entityId: CATALOGUE_IDS.activities.squash,
          checksum: 'old',
        })
        const second = await run(
          small({ customers: customers({ id: 'K1', last_name: 'A' }), activities: 'id,name\nS,Squash\n' }),
        )
        expect(row(second.rows, 'activities', 'S')).toMatchObject({ plan: 'unchanged' })
        expect(codesOf(row(second.rows, 'activities', 'S'))).toEqual(['CONFIG_OURS_WINS'])
      })

      // Credit and debts have their delta rule (money.e2e-spec). I16 replaces this for vouchers and passes.
      it('a changed voucher with a ref blocks until its card allows a delta', async () => {
        const money = () =>
          small({
            customers: customers({ id: 'K1', last_name: 'A' }),
            products: 'id,kind,name,price,vat_bp\nP1,gift_voucher,Poukaz,100.00,2100\n',
            gift_vouchers: 'id,product_id,code,face_value,remaining_value\nV1,P1,KOD-1,100.00,50.00\n',
          })
        const first = await run(money())
        const sourceId = await sourceIdOf(first.batchId)
        await plantRef(sourceId, first.batchId, {
          entityType: 'gift_voucher',
          externalId: 'V1',
          entityId: PEOPLE_IDS.jihCustomer,
          checksum: 'old',
        })
        const second = await run(money())
        expect(codesOf(row(second.rows, 'gift_vouchers', 'V1'))).toContain('MONEY_CHANGED_AFTER_LOAD')
      })

      it('a ref missing from a full export is reported; a partial export infers nothing', async () => {
        const first = await run(load())
        const sourceId = await sourceIdOf(first.batchId)
        const profileId = await liveProfile({})
        await plantRef(sourceId, first.batchId, {
          entityType: 'customer_profile',
          externalId: 'K-PRYC',
          entityId: profileId,
          checksum: 'old',
        })
        const full = await run(small({ customers: customers({ id: 'K1', last_name: 'Nová' }) }, { fullExport: true }))
        const fullCounts = (await batchOf(full.batchId)).counts as unknown as BatchCounts
        expect(fullCounts.check?.warningCount).toBeGreaterThanOrEqual(1)
        const partial = await run(
          small({ customers: customers({ id: 'K1', last_name: 'Nová' }) }, { fullExport: false }),
        )
        expect(partial.result.warningCount).toBe(full.result.warningCount - 1)
      })
    })

    describe('someone erased here', () => {
      const withBooking = () =>
        small({
          customers: customers(
            { id: 'K1', last_name: 'Nová', email: 'pryc@example.com' },
            { id: 'K2', last_name: 'Jiná' },
          ),
          activities: 'id,name\nAKT,Aktivita\n',
          resources: 'id,name,activity_id,sort_order\nKURT,Kurt,AKT,1\n',
          bookings: bookings(`B-1,K1,KURT,AKT,2030-06-01T10:00,2030-06-01T11:00,upcoming,100.00,100.00`),
          credit_balances: 'customer_id,balance,as_of\nK1,250.00,2030-03-23\n',
        })

      it('not back by id, and their rows follow with no line of their own', async () => {
        const first = await run(withBooking())
        const sourceId = await sourceIdOf(first.batchId)
        await plantTombstone(sourceId, harness.tombstone(JIH, sourceId, 'K1'), 'external_id')
        const { rows, result } = await run(withBooking())
        expect(row(rows, 'customers', 'K1')).toMatchObject({ plan: 'tombstoned', problems: null, normalized: {} })
        expect(row(rows, 'bookings', 'B-1').plan).toBe('tombstoned')
        expect(row(rows, 'credit_balances', 'K1').plan).toBe('tombstoned')
        expect(row(rows, 'customers', 'K2').plan).toBe('create')
        expect(result.skipCount).toBe(0)
      })

      it('not back by e-mail under a new id', async () => {
        const first = await run(withBooking())
        const sourceId = await sourceIdOf(first.batchId)
        await plantTombstone(sourceId, harness.tombstone(JIH, sourceId, 'pryc@example.com'), 'email')
        const { rows } = await run(
          small({ customers: customers({ id: 'NOVE-ID', last_name: 'Nová', email: 'pryc@example.com' }) }),
        )
        expect(row(rows, 'customers', 'NOVE-ID').plan).toBe('tombstoned')
      })

      it('not back by e-mail under a new source label', async () => {
        const first = await run(withBooking())
        const sourceId = await sourceIdOf(first.batchId)
        await plantTombstone(sourceId, harness.tombstone(JIH, sourceId, 'pryc@example.com'), 'email')
        const { rows } = await run(
          small({ customers: customers({ id: 'K9', last_name: 'Nová', email: 'pryc@example.com' }) }),
          'jiny-export',
        )
        expect(row(rows, 'customers', 'K9').plan).toBe('tombstoned')
      })

      it('an archived source no longer holds anyone out', async () => {
        const first = await run(withBooking())
        const sourceId = await sourceIdOf(first.batchId)
        await plantTombstone(sourceId, harness.tombstone(JIH, sourceId, 'pryc@example.com'), 'email')
        await inCentre(db, JIH, (tx) =>
          tx.importSource.update({ where: { id: sourceId }, data: { archivedAt: new Date() } }),
        )
        const { rows } = await run(
          small({ customers: customers({ id: 'K9', last_name: 'Nová', email: 'pryc@example.com' }) }),
          'jiny-export',
        )
        expect(row(rows, 'customers', 'K9').plan).toBe('create')
      })

      it('an erased person’s credit is one figure', async () => {
        const first = await run(withBooking())
        const sourceId = await sourceIdOf(first.batchId)
        await plantTombstone(sourceId, harness.tombstone(JIH, sourceId, 'K1'), 'external_id')
        const { batchId } = await run(withBooking())
        expect(((await batchOf(batchId)).counts as unknown as BatchCounts).check?.erasedCount).toBe(1)
      })
    })
  })

  describe('the batch', () => {
    it('an acting staff member of another centre blocks', async () => {
      const dir = small({ customers: customers({ id: 'K1', last_name: 'A' }) })
      const other = await inCentre(db, SEVER, (tx) => tx.staffMember.findFirstOrThrow({ where: { centreId: SEVER } }))
      const grantId = await grant()
      changeManifest(dir, { actingStaffMemberId: other.id })
      const { batchId } = await harness.stage({ centreSlug: 'jih', grantId, dir })
      const result = await harness.check({ batchId, outDir: OUT_DIR })
      expect(result.blockerCount).toBe(1)
    })

    it.each(['expired', 'revoked'] as const)('refuses when the batch’s grant is %s', async (shape) => {
      const { batchId, grantId } = await run(small({ customers: customers({ id: 'K1', last_name: 'A' }) }))
      const changes = {
        expired: { validUntil: new Date(Date.now() - 1000) },
        revoked: { revokedAt: new Date() },
      }[shape]
      await inCentre(db, JIH, (tx) => tx.supportGrant.update({ where: { id: grantId }, data: changes }))
      await expect(harness.check({ batchId, outDir: OUT_DIR })).rejects.toMatchObject({ code: 'GRANT_NOT_LIVE' })
    })

    describe('--grant', () => {
      const entries = (batchId: string) =>
        inCentre(db, JIH, (tx) =>
          tx.auditLogEntry.findMany({
            where: { entityType: 'ImportBatch', entityId: batchId },
            orderBy: { createdAt: 'asc' },
            select: { oldValues: true, newValues: true, actorKind: true },
          }),
        )

      it('continues on a new live grant, replaces the batch’s, audited', async () => {
        const { batchId, grantId } = await run(small({ customers: customers({ id: 'K1', last_name: 'A' }) }))
        await inCentre(db, JIH, (tx) =>
          tx.supportGrant.update({ where: { id: grantId }, data: { revokedAt: new Date() } }),
        )
        const next = await grant()

        await harness.check({ batchId, grantId: next, outDir: OUT_DIR })

        expect((await batchOf(batchId)).supportGrantId).toBe(next)
        expect(await entries(batchId)).toContainEqual({
          actorKind: 'import',
          oldValues: { action: null, supportGrantId: grantId },
          newValues: { action: 'grant_replaced', supportGrantId: next },
        })
        await harness.check({ batchId, outDir: OUT_DIR })
      })

      it('the grant the batch holds, given again, changes nothing', async () => {
        const { batchId, grantId } = await run(small({ customers: customers({ id: 'K1', last_name: 'A' }) }))
        await harness.check({ batchId, grantId, outDir: OUT_DIR })
        expect(
          (await entries(batchId)).filter((entry) => JSON.stringify(entry.newValues).includes('grant_replaced')),
        ).toEqual([])
      })

      it.each<[string, SupportGrantShape, string]>([
        ['a revoked grant', 'revoked', JIH],
        ['another centre’s grant', 'active', SEVER],
      ])('refuses %s, and the batch keeps its own', async (_name, shape, centreId) => {
        const { batchId, grantId } = await run(small({ customers: customers({ id: 'K1', last_name: 'A' }) }))
        const other = await grant(shape, centreId)
        await expect(harness.check({ batchId, grantId: other, outDir: OUT_DIR })).rejects.toMatchObject({
          code: 'GRANT_NOT_LIVE',
        })
        expect((await batchOf(batchId)).supportGrantId).toBe(grantId)
      })
    })

    it.each(['committing', 'committed'] as const)('refuses a batch that is %s', async (status) => {
      const { batchId } = await run(small({ customers: customers({ id: 'K1', last_name: 'A' }) }))
      await inCentre(db, JIH, (tx) => tx.importBatch.update({ where: { id: batchId }, data: { status } }))
      await expect(harness.check({ batchId, outDir: OUT_DIR })).rejects.toMatchObject({ code: 'BATCH_NOT_CHECKABLE' })
    })

    it.each(['failed', 'reverted'] as const)('accepts a batch that is %s (plan P16)', async (status) => {
      const { batchId } = await run(small({ customers: customers({ id: 'K1', last_name: 'A' }) }))
      await inCentre(db, JIH, (tx) => tx.importBatch.update({ where: { id: batchId }, data: { status } }))
      await harness.check({ batchId, outDir: OUT_DIR })
      expect((await batchOf(batchId)).status).toBe('dry_run_reported')
    })

    it('refuses a batch whose stage never finished', async () => {
      const { batchId } = await run(small({ customers: customers({ id: 'K1', last_name: 'A' }) }))
      await inCentre(db, JIH, (tx) => tx.importBatch.update({ where: { id: batchId }, data: { counts: {} } }))
      await expect(harness.check({ batchId, outDir: OUT_DIR })).rejects.toMatchObject({ code: 'BATCH_INCOMPLETE' })
    })

    it('refuses a batch that was purged', async () => {
      const { batchId } = await run(small({ customers: customers({ id: 'K1', last_name: 'A' }) }))
      await inCentre(db, JIH, (tx) => tx.importBatch.update({ where: { id: batchId }, data: { purgedAt: new Date() } }))
      await expect(harness.check({ batchId, outDir: OUT_DIR })).rejects.toMatchObject({ code: 'BATCH_PURGED' })
    })

    it.each([
      ['unknown', '00000000-0000-4000-8000-00000000dead'],
      ['malformed', 'not-a-uuid'],
    ])('refuses a batch id that is %s', async (_name, batchId) => {
      await expect(harness.check({ batchId, outDir: OUT_DIR })).rejects.toMatchObject({ code: 'BATCH_NOT_FOUND' })
    })

    it('writes one entry per run, counts only, reading as a change', async () => {
      const { batchId, result } = await run(small({ customers: customers({ id: 'K1', last_name: 'A' }) }))
      const found = await inCentre(db, JIH, (tx) =>
        tx.auditLogEntry.findMany({
          where: { entityType: 'ImportBatch', entityId: batchId, oldValues: { not: 'null' } },
          select: { newValues: true, actorKind: true },
        }),
      )
      expect(found).toContainEqual({
        actorKind: 'import',
        newValues: {
          action: 'check',
          blockers: result.blockerCount,
          skips: result.skipCount,
          warnings: result.warningCount,
        },
      })
    })

    it('a re-check drops what an earlier check adopted', async () => {
      const profileId = await liveProfile({ emailNormalized: 'jana@example.com' })
      const { batchId, rows } = await run(
        small({ customers: customers({ id: 'K1', last_name: 'Nová', email: 'jana@example.com' }) }),
      )
      expect(row(rows, 'customers', 'K1').target_id).toBe(profileId)
      await inCentre(db, JIH, (tx) => tx.customerProfile.delete({ where: { id: profileId } }))
      await harness.check({ batchId, outDir: OUT_DIR })
      const again = row(await stagedRows(db, JIH, batchId), 'customers', 'K1')
      expect(again.plan).toBe('create')
      expect(again.target_id).not.toBe(profileId)
    })
  })
})
