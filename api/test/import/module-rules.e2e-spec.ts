import { INestApplicationContext } from '@nestjs/common'
import { Workbook } from 'exceljs'

import { seedCentres } from '../../prisma/seed/centres.seed'
import { seedIdentities } from '../../prisma/seed/identities.seed'
import { MODULE_RULES } from '../../src/import/check/module-rules'
import { ImportCliModule } from '../../src/import/cli/import-cli.module'
import { FORMAT_FILES } from '../../src/import/format/format'
import { buildSheets } from '../../src/import/report/sheets'
import { ModuleLiveKindEnum } from '../../src/platform/centres/module-live.port'
import { ModuleLiveReader } from '../../src/platform/centres/module-live.reader'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { CentreModuleColumns, CentreModuleEnum } from '../../src/tenancy/centre-modules'
import { createTestTaskContext } from '../create-app'
import { inCentre } from '../utils/centre.utils'
import { StagedRow, stagedRows } from '../utils/import.utils'
import {
  bookingsCsv,
  commitHarness,
  csv,
  customersCsv,
  FreshCentre,
  freshCentre,
  writesOf,
} from '../utils/import-commit.utils'

const SURNAME = 'Modelová'
const ACTIVITIES = csv('id,name,sport,racket', 'A,Fun,custom,')
const RESOURCES = csv('id,name,activity_id,surface,surface_name', 'R,Kurt,A,clay,')
const CUSTOMERS = customersCsv(
  { id: 'K1', last_name: SURNAME, email: 'bozena.modelova@example.com' },
  { id: 'K2', last_name: 'Druhá' },
  { id: 'K3', last_name: 'Třetí' },
)

const booking = (id: string, day: string, status: string, amount: string, paid: string) => ({
  id,
  customer_id: 'K1',
  resource_id: 'R',
  activity_id: 'A',
  starts_at: `${day}T10:00`,
  ends_at: `${day}T11:00`,
  status,
  amount,
  paid_amount: paid,
})

/** One row of each kind §12's table tells apart, for every file it names and a few it doesn't. */
const EVERY_FILE = {
  customers: CUSTOMERS,
  activities: ACTIVITIES,
  resources: RESOURCES,
  bookings: bookingsCsv(
    booking('B-UPCOMING', '2030-04-01', 'upcoming', '100.00', '0.00'),
    booking('B-SHORT', '2029-03-01', 'played', '100.00', '50.00'),
    booking('B-PAID', '2029-03-02', 'played', '100.00', '100.00'),
    booking('B-CANCELLED', '2029-03-03', 'cancelled', '100.00', '0.00'),
  ),
  products: csv(
    'id,kind,name,price,currency,vat_bp,validity_months,period_months,group_id,activity_id,uses',
    'PR-PASS,pass,Deset vstupů,2600.00,CZK,2100,12,,,A,10',
    'PR-MEMBER,membership,Členství,1000.00,CZK,2100,,12,G-MEMBER,,',
    'PR-VOUCHER,gift_voucher,Poukaz,1000.00,CZK,0,12,,,,',
  ),
  passes: csv(
    'id,product_id,customer_id,activity_id,valid_from,valid_until,uses_total,uses_remaining,minutes_per_use',
    'P-LIVE,PR-PASS,K1,A,2029-10-01,2030-09-30,10,8,60',
    'P-OPEN,PR-PASS,K1,A,2029-10-01,,10,8,60',
    'P-USED,PR-PASS,K2,A,2029-10-01,2030-09-30,10,0,60',
    'P-ENDED,PR-PASS,K3,A,2029-10-01,2029-12-31,10,8,60',
  ),
  memberships: csv(
    'id,product_id,customer_id,valid_from,valid_until',
    'M-LIVE,PR-MEMBER,K1,2029-09-01,2030-08-31',
    'M-OPEN,PR-MEMBER,K2,2029-09-01,2031-08-31',
    'M-ENDED,PR-MEMBER,K3,2029-09-01,2029-12-31',
  ),
  gift_vouchers: csv(
    'id,product_id,code,face_value,remaining_value,valid_until',
    'V-LIVE,PR-VOUCHER,KOD-POUKAZ-0001-ABC,1000.00,250.00,2030-12-31',
    'V-USED,PR-VOUCHER,KOD-POUKAZ-0002-ABC,1000.00,0.00,2030-12-31',
    'V-ENDED,PR-VOUCHER,KOD-POUKAZ-0003-ABC,1000.00,250.00,2029-12-31',
  ),
  credit_balances: csv('customer_id,balance,as_of', 'K1,350.00,2030-03-23', 'K2,0.00,2030-03-23'),
  debts: csv(
    'id,customer_id,booking_id,amount,currency,due_at,kind,label',
    'D-1,K3,,575.00,CZK,2030-02-28T23:59,charge,Nezaplaceno',
  ),
  discount_codes: csv(
    'id,code,percent_bp,valid_from,valid_to,uses_remaining',
    'DC-1,KOD-JARO,1000,2030-03-01,2030-05-31,40',
  ),
  benefit_providers: csv('id,name,mark,activity_id,minutes_per_card', 'BEN-A,Benefit,BT,A,60'),
  add_ons: csv(
    'id,activity_id,name,price,currency,unit,online_enabled,sort_order,vat_bp',
    'AO-1,A,Raketa,80.00,CZK,per_booking,true,1,2100',
  ),
  closures: csv(
    'id,resource_id,starts_at,ends_at,reason_kind,reason',
    'CL-1,R,2030-05-10T07:00,2030-05-11T22:00,repair,Oprava',
  ),
  price_lists: csv(
    'id,activity_id,name,valid_from,valid_to,unit,vat_bp,line_kind,weekdays,from_time,to_time,group_id,amount,currency,surcharge_name,surcharge_unit',
    'PL-1,A,Tenis 2030,2030-01-01,,per_hour,2100,price,1;2;3;4;5,07:00,22:00,,320.00,CZK,,',
  ),
  customer_groups: csv(
    'id,name,sort_order,join_rule,validity_kind,valid_until_date,valid_until_month_day',
    'G-DOC,Studenti,1,desk_verified,document,,',
    'G-OTHER,Klub,2,manual,permanent,,',
    'G-MEMBER,Členové,3,membership,permanent,,',
  ),
  group_memberships: csv(
    'customer_id,group_id,valid_from,valid_until',
    'K1,G-DOC,2029-09-01,2030-09-01',
    'K2,G-OTHER,2029-09-01,',
  ),
  visits: csv('id,customer_id,booking_id,day,checked_in_at', 'NV-1,K1,,2029-03-01,2029-03-01T10:05'),
  consents: csv('customer_id,kind,granted,given_at', 'K1,terms,true,2027-10-11T08:14'),
  customer_notes: csv('id,customer_id,text,created_at', 'N-1,K1,Vrací se po zranění,2029-09-01T10:00'),
  past_payments: csv(
    'id,customer_id,order_id,booking_id,paid_at,amount,currency,method_label,reference',
    'PP-1,K1,,B-PAID,2029-03-02T12:00,100.00,CZK,,',
  ),
}

const LIVE = 'MODULE_OFF_LIVE'
const HISTORY = 'MODULE_OFF_HISTORY'
const CONFIG = 'MODULE_OFF_CONFIG'

/** What the file's rows say about modules, by `file:id`: `code module`. */
const moduleCodes = (rows: readonly StagedRow[]): Record<string, string> =>
  Object.fromEntries(
    rows.flatMap((row) =>
      (row.problems ?? [])
        .filter(({ code }) => code.startsWith('MODULE_OFF'))
        .map(({ code, args }) => [
          `${row.file}:${row.raw.id ?? row.raw.customer_id ?? String(row.seq)}`,
          `${code} ${args?.module ?? ''}`,
        ]),
    ),
  )

/** Centre modules design §12: what `check` says a module set means for a file, and that `commit` holds it to that set. */
describe('Import: what an off module means', () => {
  let context: INestApplicationContext
  let db: ExtendedPrismaClient
  let harness: ReturnType<typeof commitHarness>

  /** Written raw, as the plan says: no route, and §3's two CHECKs still hold. */
  const setFlags = (centre: FreshCentre, flags: Partial<CentreModuleColumns>) =>
    db.centre.update({ where: { id: centre.id }, data: flags })

  const staged = (centre: FreshCentre, batchId: string) => stagedRows(db, centre.id, batchId)

  beforeAll(async () => {
    ;({ context, db } = await createTestTaskContext(ImportCliModule))
    await seedCentres(db)
    await seedIdentities(db)
    harness = commitHarness(context, db)
  }, 120_000)

  afterAll(async () => {
    harness.cleanup()
    await context.close()
  })

  it('every rule names a file of the format', () => {
    const files = FORMAT_FILES.map(({ file }) => file)
    expect(MODULE_RULES.filter(({ file }) => !files.includes(file))).toEqual([])
  })

  it('with every module on, no file says anything, and the check stamps an empty set', async () => {
    const centre = await freshCentre(db)
    const { batchId, report } = await harness.prepare(centre, harness.folder(EVERY_FILE))
    expect(moduleCodes(await staged(centre, batchId))).toEqual({})
    const batch = await db.importBatch.findUniqueOrThrow({ where: { id: batchId } })
    expect((batch.counts as { check: { modulesOff: string[] } }).check.modulesOff).toEqual([])
    expect(report.reportSha8).toHaveLength(8)
  }, 60_000)

  it.each<[string, Partial<CentreModuleColumns>, Record<string, string>]>([
    [
      'Rezervace, with benefit cards, which need it',
      { moduleReservations: false, moduleBenefitCards: false },
      {
        'bookings:B-UPCOMING': `${LIVE} reservations`,
        'bookings:B-SHORT': `${LIVE} reservations`,
        'bookings:B-PAID': `${HISTORY} reservations`,
        'bookings:B-CANCELLED': `${HISTORY} reservations`,
        'debts:D-1': `${LIVE} reservations`,
        'resources:R': `${CONFIG} reservations`,
        'add_ons:AO-1': `${CONFIG} reservations`,
        'closures:CL-1': `${CONFIG} reservations`,
        'price_lists:PL-1': `${CONFIG} reservations`,
        'benefit_providers:BEN-A': `${CONFIG} benefitCards`,
      },
    ],
    [
      'Permanentky',
      { modulePasses: false },
      {
        'passes:P-LIVE': `${LIVE} passes`,
        'passes:P-OPEN': `${LIVE} passes`,
        'passes:P-USED': `${HISTORY} passes`,
        'passes:P-ENDED': `${HISTORY} passes`,
        'memberships:M-LIVE': `${LIVE} passes`,
        'memberships:M-OPEN': `${LIVE} passes`,
        'memberships:M-ENDED': `${HISTORY} passes`,
        'products:PR-PASS': `${CONFIG} passes`,
        'products:PR-MEMBER': `${CONFIG} passes`,
      },
    ],
    [
      'Poukazy',
      { moduleVouchers: false },
      {
        'gift_vouchers:V-LIVE': `${LIVE} vouchers`,
        'gift_vouchers:V-USED': `${HISTORY} vouchers`,
        'gift_vouchers:V-ENDED': `${HISTORY} vouchers`,
        'products:PR-VOUCHER': `${CONFIG} vouchers`,
        'discount_codes:DC-1': `${CONFIG} vouchers`,
      },
    ],
    ['Kredit', { moduleCredit: false }, { 'credit_balances:K1': `${LIVE} credit` }],
    ['Benefitní karty', { moduleBenefitCards: false }, { 'benefit_providers:BEN-A': `${CONFIG} benefitCards` }],
    ['Studentský status', { moduleStudentStatus: false }, { 'group_memberships:K1': `${HISTORY} studentStatus` }],
    [
      'Online platby and Check-in have no file; benefit cards go with Check-in',
      { moduleOnlinePayments: false, moduleCheckIn: false, moduleBenefitCards: false },
      { 'benefit_providers:BEN-A': `${CONFIG} benefitCards` },
    ],
  ])(
    '%s: each row by §12, and the rest of the export untouched',
    async (_name, flags, expected) => {
      const centre = await freshCentre(db)
      await setFlags(centre, flags)
      const { batchId } = await harness.prepare(centre, harness.folder(EVERY_FILE))
      expect(moduleCodes(await staged(centre, batchId))).toEqual(expected)
    },
    60_000,
  )

  it('customers and visits say nothing with everything that can be off, off', async () => {
    const centre = await freshCentre(db)
    await setFlags(centre, {
      moduleReservations: false,
      moduleVouchers: false,
      moduleCredit: false,
      moduleOnlinePayments: false,
      moduleStudentStatus: false,
      moduleBenefitCards: false,
      moduleCheckIn: false,
    })
    const dir = harness.folder({
      customers: CUSTOMERS,
      visits: EVERY_FILE.visits,
      consents: EVERY_FILE.consents,
      customer_notes: EVERY_FILE.customer_notes,
    })
    const { batchId, report } = await harness.prepare(centre, dir)
    expect(moduleCodes(await staged(centre, batchId))).toEqual({})
    expect(report.blockerCount).toBe(0)
  }, 60_000)

  it('an open-money row is never a skip: it blocks, and commit refuses', async () => {
    const centre = await freshCentre(db)
    await setFlags(centre, { moduleCredit: false })
    const dir = harness.folder({ customers: CUSTOMERS, credit_balances: EVERY_FILE.credit_balances })
    const { batchId, report } = await harness.prepare(centre, dir)
    expect(report).toMatchObject({ blockerCount: 1, skipCount: 0 })
    const rows = await staged(centre, batchId)
    expect(rows.find(({ file, raw }) => file === 'credit_balances' && raw.customer_id === 'K1')).toMatchObject({
      plan: null,
      problems: [{ code: LIVE, column: null, severity: 'blocker', args: { module: 'credit' } }],
    })
    await expect(
      harness.commit({ batchId, reportSha8: report.reportSha8, acceptSkips: report.skipCount }),
    ).rejects.toMatchObject({ code: 'BLOCKERS' })
  }, 60_000)

  it('a row that stays out says nothing about a module: a skip, an unpaid hold, a person erased here', async () => {
    const centre = await freshCentre(db)
    await setFlags(centre, { moduleReservations: false, moduleBenefitCards: false, moduleCredit: false })
    const { batchId } = await harness.prepare(
      centre,
      harness.folder({
        customers: CUSTOMERS,
        activities: ACTIVITIES,
        resources: RESOURCES,
        bookings: bookingsCsv(
          { ...booking('B-NOBODY', '2029-03-01', 'played', '100.00', '100.00'), customer_id: 'NEZNAMY' },
          booking('B-HOLD', '2029-03-02', 'on_hold', '100.00', '0.00'),
          booking('B-PAID', '2029-03-03', 'played', '100.00', '100.00'),
        ),
        credit_balances: csv('customer_id,balance,as_of', 'K2,350.00,2030-03-23'),
      }),
    )
    await inCentre(db, centre.id, async (tx) => {
      const { id: sourceId } = await tx.importSource.findFirstOrThrow({ where: { centreId: centre.id } })
      await tx.importTombstone.create({
        data: {
          centreId: centre.id,
          sourceId,
          kind: 'external_id',
          hash: harness.tombstone(centre.id, sourceId, 'K2'),
        },
      })
    })
    const report = await harness.check({ batchId, outDir: harness.outDir })
    expect(moduleCodes(await staged(centre, batchId))).toEqual({
      'resources:R': `${CONFIG} reservations`,
      'bookings:B-PAID': `${HISTORY} reservations`,
    })
    expect(report).toMatchObject({ blockerCount: 0, skipCount: 2 })
  }, 60_000)

  describe('the report', () => {
    const readSheets = async (path: string) => {
      const workbook = new Workbook()
      await workbook.xlsx.readFile(path)
      return workbook.worksheets.map((sheet) => {
        const rows: string[][] = []
        sheet.eachRow((row) => {
          const cells: string[] = []
          row.eachCell({ includeEmpty: true }, (cell) => cells.push(typeof cell.value === 'string' ? cell.value : ''))
          rows.push(cells)
        })
        return { name: sheet.name, rows }
      })
    }

    it('fix sheet with file, row and source id, no person; sheet 6 a line per module with rows', async () => {
      const centre = await freshCentre(db)
      await setFlags(centre, { moduleCredit: false, moduleVouchers: false, moduleOnlinePayments: false })
      const dir = harness.folder({
        customers: CUSTOMERS,
        credit_balances: EVERY_FILE.credit_balances,
        discount_codes: EVERY_FILE.discount_codes,
      })
      const { report } = await harness.prepare(centre, dir)
      const sheets = await readSheets(report.reportPath)
      const fix = sheets.find(({ name }) => name === 'Co opravit')?.rows ?? []
      expect(fix[0]).toEqual([
        LIVE,
        'Modul Kredit je v tomto centru vypnutý, ale tyto řádky jsou živé. Zapněte ho v konzoli, nebo je vyřešte ve starém systému.',
        '1',
      ])
      expect(fix[2]).toEqual(['credit_balances', '1', 'K1', '', ''])
      const notes = sheets.find(({ name }) => name === 'Upozornění')?.rows ?? []
      expect(notes).toContainEqual([
        CONFIG,
        'Modul Poukazy a slevové kódy je vypnutý. Nastavení se přenese a zůstane skryté.',
        '1',
      ])
      const after = sheets.find(({ name }) => name === 'Po spuštění')?.rows ?? []
      expect(after.slice(-2)).toEqual([
        ['Modul Poukazy a slevové kódy je vypnutý: řádků, kterých se to týká', '1'],
        ['Modul Kredit je vypnutý: řádků, kterých se to týká', '1'],
      ])
      // Online platby is off too, with no rows: nothing to say.
      expect(after.flat().join(' ')).not.toContain('Online platby')
      const text = JSON.stringify(sheets)
      for (const canary of [SURNAME, 'bozena.modelova@example.com', 'KOD-JARO']) expect(text).not.toContain(canary)
    }, 60_000)

    it('two modules under one code are two headings, in the report language', () => {
      const problem = (module: CentreModuleEnum, id: string) => ({
        code: LIVE as 'MODULE_OFF_LIVE',
        column: null,
        severity: 'blocker' as const,
        args: { module },
        file: 'debts',
        row: 1,
        id,
      })
      const [, fix] = buildSheets(
        {
          entities: [],
          problems: [problem(CentreModuleEnum.CREDIT, 'K1'), problem(CentreModuleEnum.RESERVATIONS, 'D-1')],
          money: [],
          afterGoLive: {
            remindersFirstDay: 0,
            studentNoticesFortnight: 0,
            anonymisedFirstNight: 0,
            refusedForDebt: 0,
            samePhonePairs: 0,
            noEmail: 0,
          },
          erasedCount: 0,
        },
        'en',
      )
      expect(fix?.rows.filter(([code]) => code === LIVE).map(([, heading]) => heading)).toEqual([
        'Module Credit is off at this centre, but these rows are live. Turn it on in the console, or settle them in the old system.',
        'Module Reservations is off at this centre, but these rows are live. Turn it on in the console, or settle them in the old system.',
      ])
    })
  })

  it('switched on and checked again, it commits; imported future rows then count as live, history does not', async () => {
    const centre = await freshCentre(db)
    await setFlags(centre, { moduleReservations: false, moduleBenefitCards: false })
    const dir = harness.folder({
      customers: CUSTOMERS,
      activities: ACTIVITIES,
      resources: RESOURCES,
      bookings: bookingsCsv(
        booking('B-UPCOMING', '2030-04-01', 'upcoming', '100.00', '100.00'),
        booking('B-PAID', '2029-03-02', 'played', '100.00', '100.00'),
      ),
    })
    const { batchId, report: blocked } = await harness.prepare(centre, dir)
    expect(blocked.blockerCount).toBe(1)

    await setFlags(centre, { moduleReservations: true, moduleBenefitCards: true })
    const report = await harness.check({ batchId, outDir: harness.outDir })
    expect(report.blockerCount).toBe(0)
    expect(report.reportSha8).not.toBe(blocked.reportSha8)
    const result = await harness.commit({ batchId, reportSha8: report.reportSha8, acceptSkips: report.skipCount })
    expect(writesOf(result)).toBeGreaterThan(0)

    await inCentre(db, centre.id, async (tx) => {
      expect(await tx.booking.count({ where: { centreId: centre.id } })).toBe(2)
    })
    const live = await harness.inCls(() =>
      context.get(ModuleLiveReader).moduleLiveOf(centre.id, CentreModuleEnum.RESERVATIONS),
    )
    expect(live).toEqual([{ kind: ModuleLiveKindEnum.UPCOMING_BOOKINGS, count: 1 }])
  }, 120_000)
})
