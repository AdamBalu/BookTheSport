import { INestApplicationContext } from '@nestjs/common'

import { seedCentres } from '../../prisma/seed/centres.seed'
import { seedIdentities } from '../../prisma/seed/identities.seed'
import { ImportCliModule } from '../../src/import/cli/import-cli.module'
import { ImportDb } from '../../src/import/db/import-db.service'
import { BatchCounts } from '../../src/import/stage/batch-counts'
import { IMPORT_STEPS } from '../../src/import/steps/import-steps'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { createTestTaskContext } from '../create-app'
import { accountIdOf } from '../utils/auth.utils'
import { inCentre } from '../utils/centre.utils'
import { stagedRows } from '../utils/import.utils'
import {
  commitHarness,
  csv,
  customersCsv,
  freshCentre,
  loadableFixture,
  profileOf,
  writesOf,
} from '../utils/import-commit.utils'

const ONE_CUSTOMER = customersCsv({ id: 'K1', last_name: 'Modelová' })
const ACTIVITIES = 'id,name,slot_minutes,min_minutes,max_minutes,offered_minutes,horizon_days'

/** Data migration design §3.3, §3.4, plan M18, P1: stage A loads, adopts what is there, and lands for review. */
describe('Commit: configuration', () => {
  let context: INestApplicationContext
  let db: ExtendedPrismaClient
  let harness: ReturnType<typeof commitHarness>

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

  describe('the whole fixture', () => {
    it('lands every file: created activities, courts and groups archived, price lists draft, providers off', async () => {
      const centre = await freshCentre(db)
      const { batchId, result } = await harness.commitFolder(centre, harness.remember(loadableFixture()))

      expect(writesOf(result)).toBeGreaterThan(0)
      const stored = await inCentre(db, centre.id, (tx) => tx.importBatch.findUniqueOrThrow({ where: { id: batchId } }))
      const { manifest } = (stored.counts as unknown as BatchCounts).stage ?? {}
      if (!manifest) throw new Error('No manifest')
      const lines = await context.get(ImportDb).step(centre.id, async (tx) => {
        const found = []
        for (const step of IMPORT_STEPS) {
          found.push(
            ...(await step.verify(tx, {
              batchId,
              centreId: centre.id,
              sourceId: stored.sourceId,
              cutoverAt: stored.cutoverAt,
              manifest,
              defaultLanguage: 'cs',
              currency: 'CZK',
            })),
          )
        }
        return found
      })
      expect(lines.filter((line) => line.difference !== 0)).toEqual([])
      expect(lines.find((line) => line.file === 'customers')).toEqual(
        expect.objectContaining({ source: 319, expected: 319, found: 319 }),
      )
      await inCentre(db, centre.id, async (tx) => {
        const where = { centreId: centre.id }
        const activities = await tx.activity.findMany({ where })
        expect(activities.map((row) => row.name).sort()).toEqual(['Badminton', 'Squash', 'Tenis'])
        expect(activities.every((row) => row.archivedAt !== null)).toBe(true)
        const courts = await tx.resource.findMany({ where, include: { activities: true } })
        expect(courts).toHaveLength(10)
        expect(courts.every((row) => row.archivedAt !== null)).toBe(true)
        expect(courts.find((row) => row.name === 'Hala')?.activities).toHaveLength(2)
        const addOns = await tx.addOn.findMany({ where })
        expect(addOns).toHaveLength(3)
        expect(addOns.every((row) => row.archivedAt !== null)).toBe(true)
        const groups = await tx.customerGroup.findMany({ where: { ...where, joinRule: { not: 'automatic' } } })
        expect(groups).toHaveLength(5)
        expect(groups.every((row) => row.archivedAt !== null)).toBe(true)
        const lists = await tx.priceList.findMany({
          where,
          include: { rows: { include: { cells: true } }, surcharges: true },
          orderBy: { name: 'asc' },
        })
        expect(lists.map((row) => row.status)).toEqual(['draft', 'draft', 'draft'])
        const tenis = lists.find((row) => row.name === 'Tenis 2030')
        expect(tenis?.rows.map((row) => row.cells.length).sort()).toEqual([1, 2])
        expect(tenis?.surcharges).toEqual([
          expect.objectContaining({ name: 'Osvětlení', amountMinor: 6000, weekdays: [1, 2, 3, 4, 5, 6, 7] }),
        ])
        const providers = await tx.benefitProvider.findMany({ where, include: { coverage: true } })
        expect(providers).toEqual([expect.objectContaining({ name: 'Benefit Testov', enabled: false })])
        expect(providers[0]?.coverage).toHaveLength(2)
        expect(await tx.openingSchedule.count({ where })).toBe(2)
        expect(await tx.openingHours.count({ where })).toBe(8)
        expect(await tx.openingException.count({ where })).toBe(2)
        expect(await tx.resourceClosure.count({ where })).toBe(2)
        const settings = await tx.centreSettings.findUniqueOrThrow({ where: { centreId: centre.id } })
        expect(settings).toEqual(
          expect.objectContaining({
            lateCancelLimitCount: 3,
            lateCancelPeriodDays: 30,
            lateCancelDepositMinor: 10_000,
          }),
        )
        // The self-reference of the design: rows of one id are one target, and one ref.
        expect(await tx.externalRef.count({ where: { ...where, entityType: 'resource' } })).toBe(10)
      })
    }, 180_000)
  })

  describe('adopt by natural key', () => {
    it('maps old ids onto what the admin set up by hand and changes none of it', async () => {
      const centre = await freshCentre(db)
      const live = await inCentre(db, centre.id, async (tx) => {
        const activity = await tx.activity.create({
          data: {
            centreId: centre.id,
            name: 'Tenis',
            sortOrder: 7,
            slotMinutes: 30,
            minMinutes: 30,
            maxMinutes: 120,
            offeredMinutes: [30, 60],
            horizonDays: 21,
          },
        })
        const court = await tx.resource.create({
          data: {
            centreId: centre.id,
            name: 'Kurt 1',
            sortOrder: 1,
            indoor: true,
            activities: { create: { activityId: activity.id } },
          },
        })
        const group = await tx.customerGroup.create({
          data: { centreId: centre.id, name: 'Členové', sortOrder: 1, joinRule: 'manual', validityKind: 'permanent' },
        })
        return { activity, court, group }
      })

      await harness.commitFolder(
        centre,
        harness.folder({
          customers: ONE_CUSTOMER,
          activities: csv(ACTIVITIES, 'OLD-T,Tenis,60,60,120,60,14'),
          resources: csv('id,name,activity_id,indoor', 'OLD-K,Kurt 1,OLD-T,false'),
          customer_groups: csv('id,name', 'OLD-G,Členové'),
        }),
      )

      await inCentre(db, centre.id, async (tx) => {
        const activity = await tx.activity.findUniqueOrThrow({ where: { id: live.activity.id } })
        expect(activity).toEqual(expect.objectContaining({ slotMinutes: 30, horizonDays: 21, archivedAt: null }))
        expect(await tx.activity.count({ where: { centreId: centre.id } })).toBe(1)
        expect(await tx.resource.count({ where: { centreId: centre.id } })).toBe(1)
        expect((await tx.resource.findUniqueOrThrow({ where: { id: live.court.id } })).indoor).toBe(true)
        const refs = await tx.externalRef.findMany({
          where: { centreId: centre.id, entityType: { in: ['activity', 'resource', 'customer_group'] } },
          orderBy: { externalId: 'asc' },
        })
        expect(refs.map((ref) => [ref.externalId, ref.entityId])).toEqual([
          ['OLD-G', live.group.id],
          ['OLD-K', live.court.id],
          ['OLD-T', live.activity.id],
        ])
      })
    }, 120_000)

    it('a court of the same name under another activity is a different court', async () => {
      const centre = await freshCentre(db)
      await inCentre(db, centre.id, async (tx) => {
        const squash = await tx.activity.create({
          data: {
            centreId: centre.id,
            name: 'Squash',
            sortOrder: 1,
            slotMinutes: 30,
            minMinutes: 30,
            maxMinutes: 60,
            offeredMinutes: [30],
            horizonDays: 14,
          },
        })
        await tx.resource.create({
          data: {
            centreId: centre.id,
            name: 'Kurt 1',
            sortOrder: 1,
            indoor: true,
            activities: { create: { activityId: squash.id } },
          },
        })
      })

      await harness.commitFolder(
        centre,
        harness.folder({
          customers: ONE_CUSTOMER,
          activities: csv(ACTIVITIES, 'OLD-T,Tenis,60,60,120,60,14'),
          resources: csv('id,name,activity_id', 'OLD-K,Kurt 1,OLD-T'),
        }),
      )

      await inCentre(db, centre.id, async (tx) => {
        const courts = await tx.resource.findMany({ where: { centreId: centre.id }, orderBy: { archivedAt: 'asc' } })
        expect(courts).toHaveLength(2)
        expect(courts.filter((court) => court.archivedAt !== null)).toHaveLength(1)
      })
    }, 120_000)

    it('adopts an opening schedule, an exception and a closure of the same key, writing no second one', async () => {
      const centre = await freshCentre(db)
      await inCentre(db, centre.id, async (tx) => {
        await tx.openingSchedule.create({
          data: {
            centreId: centre.id,
            validFrom: new Date('2029-01-01'),
            hours: { create: { weekday: 1, opensMinute: 480, closesMinute: 1200 } },
          },
        })
        await tx.openingException.create({
          data: {
            centreId: centre.id,
            kind: 'closed_day',
            dateFrom: new Date('2030-04-22'),
            dateTo: new Date('2030-04-22'),
            reason: 'Svátek',
          },
        })
      })

      await harness.commitFolder(
        centre,
        harness.folder({
          customers: ONE_CUSTOMER,
          opening_hours: csv('id,valid_from,weekday,opens_at,closes_at', 'OH,2029-01-01,1,07:00,22:00'),
          opening_exceptions: csv(
            'id,kind,date_from,date_to,reason',
            'OE,public_holiday,2030-04-22,2030-04-22,Pondělí',
          ),
        }),
      )

      await inCentre(db, centre.id, async (tx) => {
        expect(await tx.openingSchedule.count({ where: { centreId: centre.id } })).toBe(1)
        expect(await tx.openingHours.findMany({ where: { centreId: centre.id } })).toEqual([
          expect.objectContaining({ opensMinute: 480, closesMinute: 1200 }),
        ])
        expect(await tx.openingException.findMany({ where: { centreId: centre.id } })).toEqual([
          expect.objectContaining({ reason: 'Svátek' }),
        ])
        expect(await tx.externalRef.count({ where: { centreId: centre.id, externalId: { in: ['OH', 'OE'] } } })).toBe(2)
      })
    }, 120_000)
  })

  describe('what a person deleted here (review L3)', () => {
    it('an exception or a closure soft-deleted on the same key is not adopted: a new one is written', async () => {
      const centre = await freshCentre(db)
      const config = {
        customers: ONE_CUSTOMER,
        activities: csv(ACTIVITIES, 'T,Tenis,60,60,120,60,14'),
        resources: csv('id,name,activity_id', 'K,Kurt 1,T'),
      }
      await harness.commitFolder(centre, harness.folder(config))
      await inCentre(db, centre.id, async (tx) => {
        const court = await tx.resource.findFirstOrThrow({ where: { centreId: centre.id } })
        await tx.openingException.create({
          data: {
            centreId: centre.id,
            kind: 'closed_day',
            dateFrom: new Date('2030-04-22'),
            dateTo: new Date('2030-04-22'),
            reason: 'Smazaná',
            deletedAt: new Date(),
          },
        })
        await tx.resourceClosure.create({
          data: {
            centreId: centre.id,
            resourceId: court.id,
            startsAt: new Date('2030-05-10T05:00:00.000Z'),
            endsAt: new Date('2030-05-10T06:00:00.000Z'),
            reasonKind: 'other',
            reason: 'Smazaná',
            deletedAt: new Date(),
          },
        })
      })

      await harness.commitFolder(
        centre,
        harness.folder({
          ...config,
          opening_exceptions: csv('id,kind,date_from,date_to,reason', 'OE,public_holiday,2030-04-22,2030-04-22,Svátek'),
          closures: csv(
            'id,resource_id,starts_at,ends_at,reason_kind,reason',
            'CL,K,2030-05-10T07:00,2030-05-10T08:00,other,Turnaj',
          ),
        }),
      )

      await inCentre(db, centre.id, async (tx) => {
        const live = { centreId: centre.id, deletedAt: null }
        expect(await tx.openingException.findMany({ where: live })).toEqual([
          expect.objectContaining({ reason: 'Svátek' }),
        ])
        expect(await tx.resourceClosure.findMany({ where: live })).toEqual([
          expect.objectContaining({ reason: 'Turnaj' }),
        ])
      })
    }, 120_000)
  })

  describe('validators at check (plan M18)', () => {
    const problemsAt = async (centreId: string, batchId: string, file: string) =>
      (await stagedRows(db, centreId, batchId)).filter((row) => row.file === file).flatMap((row) => row.problems ?? [])

    it('an invalid late-cancel rule blocks at check: the rule on with no deposit', async () => {
      const centre = await freshCentre(db)
      const { batchId, report } = await harness.prepare(
        centre,
        harness.folder({
          customers: ONE_CUSTOMER,
          centre_settings: csv('late_cancel_limit_count,late_cancel_deposit', '3,0'),
        }),
      )

      expect(report.blockerCount).toBe(1)
      expect(await problemsAt(centre.id, batchId, 'centre_settings')).toEqual([
        { code: 'CONFIG_INVALID', column: 'late_cancel_deposit', severity: 'blocker' },
      ])
    }, 60_000)

    it.each([
      ['hold_minutes,', 'hold_minutes', '4,'],
      ['max_courts_at_once,', 'max_courts_at_once', '9,'],
      ['reminder_lead_hours,', 'reminder_lead_hours', '169,'],
      ['anonymise_after_months,', 'anonymise_after_months', '11,'],
    ])(
      '%s out of range blocks',
      async (header, column, value) => {
        const centre = await freshCentre(db)
        const { batchId } = await harness.prepare(
          centre,
          harness.folder({
            customers: ONE_CUSTOMER,
            centre_settings: csv(`${header}check_in_mode`, `${value}off`),
          }),
        )
        expect(await problemsAt(centre.id, batchId, 'centre_settings')).toEqual([
          { code: 'CONFIG_INVALID', column, severity: 'blocker' },
        ])
      },
      60_000,
    )

    it('an activity that fails the catalogue CHECK blocks instead of failing a chunk', async () => {
      const centre = await freshCentre(db)
      const { batchId } = await harness.prepare(
        centre,
        harness.folder({
          customers: ONE_CUSTOMER,
          activities: csv(ACTIVITIES, 'BAD,Špatná,20,60,120,60,14'),
        }),
      )
      expect(await problemsAt(centre.id, batchId, 'activities')).toEqual([
        { code: 'SPORT_KEPT_CUSTOM', column: 'name', severity: 'warning' },
        { code: 'CONFIG_INVALID', column: 'slot_minutes', severity: 'blocker' },
      ])
    }, 60_000)

    it("a centre's default group can't be created from a file", async () => {
      const centre = await freshCentre(db)
      const { batchId } = await harness.prepare(
        centre,
        harness.folder({ customers: ONE_CUSTOMER, customer_groups: csv('id,name,join_rule', 'G,Všichni 2,automatic') }),
      )
      expect(await problemsAt(centre.id, batchId, 'customer_groups')).toEqual([
        { code: 'CONFIG_INVALID', column: 'join_rule', severity: 'blocker' },
      ])
    }, 60_000)

    it('a price list that fails validatePriceListBody stays behind with every row, accepted by count', async () => {
      const centre = await freshCentre(db)
      const header = 'id,activity_id,name,valid_from,unit,vat_bp,line_kind,weekdays,from_time,to_time,amount'
      const { batchId, report } = await harness.prepare(
        centre,
        harness.folder({
          customers: ONE_CUSTOMER,
          activities: csv(ACTIVITIES, 'T,Tenis,60,60,120,60,14'),
          price_lists: csv(
            header,
            'PL,T,Překryv,2030-01-01,per_hour,2100,price,1;2,07:00,12:00,100.00',
            'PL,T,Překryv,2030-01-01,per_hour,2100,price,2;3,11:00,14:00,120.00',
            'PL-OK,T,Správný,2030-01-01,per_hour,2100,price,1,07:00,12:00,100.00',
          ),
        }),
      )

      expect(report.blockerCount).toBe(0)
      expect(report.skipCount).toBe(2)
      expect(await problemsAt(centre.id, batchId, 'price_lists')).toEqual([
        { code: 'PRICE_LIST_INVALID', column: null, severity: 'skip' },
        { code: 'PRICE_LIST_INVALID', column: null, severity: 'skip' },
      ])
      await harness.commit({ batchId, reportSha8: report.reportSha8, acceptSkips: 2 })
      const lists = await inCentre(db, centre.id, (tx) => tx.priceList.findMany({ where: { centreId: centre.id } }))
      expect(lists.map((list) => list.name)).toEqual(['Správný'])
    }, 120_000)

    it("one bad row of a schedule takes the schedule with it: half a week is not the centre's hours", async () => {
      const centre = await freshCentre(db)
      const { batchId, report } = await harness.prepare(
        centre,
        harness.folder({
          customers: ONE_CUSTOMER,
          opening_hours: csv(
            'id,valid_from,weekday,opens_at,closes_at',
            'OH,2029-01-01,1,07:00,22:00',
            'OH,2029-01-01,2,22:00,07:00',
          ),
        }),
      )

      expect(report.skipCount).toBe(2)
      await harness.commit({ batchId, reportSha8: report.reportSha8, acceptSkips: 2 })
      expect(await inCentre(db, centre.id, (tx) => tx.openingSchedule.count({ where: { centreId: centre.id } }))).toBe(
        0,
      )
    }, 120_000)

    it('a closure overlapping a live one is a skip, not a failed chunk', async () => {
      const centre = await freshCentre(db)
      const courtId = await inCentre(db, centre.id, async (tx) => {
        const activity = await tx.activity.create({
          data: {
            centreId: centre.id,
            name: 'Tenis',
            sortOrder: 1,
            slotMinutes: 60,
            minMinutes: 60,
            maxMinutes: 120,
            offeredMinutes: [60],
            horizonDays: 14,
          },
        })
        const court = await tx.resource.create({
          data: {
            centreId: centre.id,
            name: 'Kurt 1',
            sortOrder: 1,
            indoor: false,
            activities: { create: { activityId: activity.id } },
          },
        })
        await tx.resourceClosure.create({
          data: {
            centreId: centre.id,
            resourceId: court.id,
            startsAt: new Date('2030-05-10T08:00:00Z'),
            endsAt: new Date('2030-05-10T20:00:00Z'),
            reasonKind: 'repair',
            reason: 'Oprava',
          },
        })
        return court.id
      })

      const { batchId, report } = await harness.prepare(
        centre,
        harness.folder({
          customers: ONE_CUSTOMER,
          activities: csv(ACTIVITIES, 'T,Tenis,60,60,120,60,14'),
          resources: csv('id,name,activity_id', 'K,Kurt 1,T'),
          closures: csv(
            'id,resource_id,starts_at,ends_at,reason_kind,reason',
            'CL,K,2030-05-10T07:00,2030-05-10T12:00,other,Turnaj',
          ),
        }),
      )

      expect(report.skipCount).toBe(1)
      await harness.commit({ batchId, reportSha8: report.reportSha8, acceptSkips: 1 })
      expect(await inCentre(db, centre.id, (tx) => tx.resourceClosure.count({ where: { resourceId: courtId } }))).toBe(
        1,
      )
    }, 120_000)
  })

  describe('settings', () => {
    it('are written while no admin has saved them, and ours win after a save', async () => {
      const centre = await freshCentre(db)
      const accountId = await accountIdOf(db, 'test-centre-admin')
      await harness.commitFolder(
        centre,
        harness.folder({ customers: ONE_CUSTOMER, centre_settings: csv('hold_minutes', '20') }),
      )
      const read = () =>
        inCentre(db, centre.id, (tx) => tx.centreSettings.findUniqueOrThrow({ where: { centreId: centre.id } }))
      expect((await read()).holdMinutes).toBe(20)

      await inCentre(db, centre.id, (tx) =>
        tx.centreSettings.update({ where: { centreId: centre.id }, data: { holdMinutes: 30, updatedBy: accountId } }),
      )
      const { batchId, report, result } = await harness.commitFolder(
        centre,
        harness.folder({ customers: ONE_CUSTOMER, centre_settings: csv('hold_minutes', '25') }),
      )

      expect(writesOf(result)).toBe(0)
      expect((await read()).holdMinutes).toBe(30)
      expect(report.warningCount).toBe(1)
      const [row] = (await stagedRows(db, centre.id, batchId)).filter(({ file }) => file === 'centre_settings')
      expect(row?.plan).toBe('unchanged')
    }, 180_000)

    it("the stamp of the platform admin who made the centre is not an admin's save, for settings or series", async () => {
      const centre = await freshCentre(db)
      const creator = await accountIdOf(db, 'test-platform-admin')
      await inCentre(db, centre.id, async (tx) => {
        await tx.centreSettings.update({ where: { centreId: centre.id }, data: { updatedBy: creator } })
        await tx.numberSeries.updateMany({ where: { centreId: centre.id }, data: { updatedBy: creator } })
      })
      const { report } = await harness.commitFolder(
        centre,
        harness.folder({
          customers: ONE_CUSTOMER,
          centre_settings: csv('hold_minutes', '25'),
          number_series: csv('kind,pattern,year,start_number', 'invoice,F{YYYY}{NNNNN},2030,812'),
        }),
      )
      expect(report.warningCount).toBe(0)
      await inCentre(db, centre.id, async (tx) => {
        expect((await tx.centreSettings.findUniqueOrThrow({ where: { centreId: centre.id } })).holdMinutes).toBe(25)
        expect(await tx.numberSeries.findFirstOrThrow({ where: { centreId: centre.id, kind: 'invoice' } })).toEqual(
          expect.objectContaining({ startNumber: 812, nextNumber: 812 }),
        )
      })
    }, 120_000)

    it('self check-in cannot stay on with the mode off', async () => {
      const centre = await freshCentre(db)
      await inCentre(db, centre.id, (tx) =>
        tx.centreSettings.update({ where: { centreId: centre.id }, data: { selfCheckInEnabled: true } }),
      )
      await harness.commitFolder(
        centre,
        harness.folder({ customers: ONE_CUSTOMER, centre_settings: csv('check_in_mode', 'off') }),
      )
      const settings = await inCentre(db, centre.id, (tx) =>
        tx.centreSettings.findUniqueOrThrow({ where: { centreId: centre.id } }),
      )
      expect(settings).toEqual(expect.objectContaining({ checkInMode: 'off', selfCheckInEnabled: false }))
    }, 120_000)
  })

  describe('company and number series (plan P1, design §7.6)', () => {
    const COMPANY = csv(
      'legal_name,address_line_1,address_line_2,country,vat_payer',
      'Testov s.r.o.,Vzorová 1,Testov,CZ,true',
    )
    const SERIES = (start: number) =>
      csv('kind,pattern,year,start_number', `invoice,F{YYYY}{NNNNN},2030,${String(start)}`)

    it('a series naming a year past the cutover blocks by row; the cutover year itself does not', async () => {
      const centre = await freshCentre(db)
      const { batchId, report } = await harness.prepare(
        centre,
        harness.folder({
          customers: ONE_CUSTOMER,
          number_series: csv(
            'kind,pattern,year,start_number',
            'receipt,U{YYYY}{NNNNN},2031,1',
            'invoice,F{YYYY}-{NNNN},2030,1',
            'credit_note,O{NNNN},2099,1',
          ),
        }),
      )
      expect(report.blockerCount).toBe(2)
      const rows = (await stagedRows(db, centre.id, batchId)).filter(({ file }) => file === 'number_series')
      expect(rows.map(({ external_id: id, problems }) => [id, problems])).toEqual([
        [
          'receipt',
          [expect.objectContaining({ code: 'SERIES_YEAR_PAST_CUTOVER', column: 'year', severity: 'blocker' })],
        ],
        ['invoice', null],
        [
          'credit_note',
          [expect.objectContaining({ code: 'SERIES_YEAR_PAST_CUTOVER', column: 'year', severity: 'blocker' })],
        ],
      ])
    }, 60_000)

    it('company and number_series load: an untouched series takes the source numbering', async () => {
      const centre = await freshCentre(db)
      await harness.commitFolder(
        centre,
        harness.folder({ customers: ONE_CUSTOMER, company: COMPANY, number_series: SERIES(812) }),
      )

      await inCentre(db, centre.id, async (tx) => {
        expect(await tx.centreCompany.findUniqueOrThrow({ where: { centreId: centre.id } })).toEqual(
          expect.objectContaining({
            legalName: 'Testov s.r.o.',
            addressLines: ['Vzorová 1', 'Testov'],
            vatPayer: true,
          }),
        )
        expect(await tx.numberSeries.findFirstOrThrow({ where: { centreId: centre.id, kind: 'invoice' } })).toEqual(
          expect.objectContaining({ pattern: 'F{YYYY}{NNNNN}', year: 2030, startNumber: 812, nextNumber: 812 }),
        )
      })
    }, 120_000)

    it('a company the admin entered stays', async () => {
      const centre = await freshCentre(db)
      await inCentre(db, centre.id, (tx) =>
        tx.centreCompany.create({
          data: { centreId: centre.id, legalName: 'Naše s.r.o.', addressLines: ['Naše 1'], country: 'CZ' },
        }),
      )
      await harness.commitFolder(centre, harness.folder({ customers: ONE_CUSTOMER, company: COMPANY }))
      expect(
        await inCentre(db, centre.id, (tx) => tx.centreCompany.findUniqueOrThrow({ where: { centreId: centre.id } })),
      ).toEqual(expect.objectContaining({ legalName: 'Naše s.r.o.' }))
    }, 120_000)

    it('nextNumber is never lowered, whatever the file says', async () => {
      const centre = await freshCentre(db)
      await inCentre(db, centre.id, (tx) =>
        tx.numberSeries.updateMany({ where: { centreId: centre.id, kind: 'invoice' }, data: { nextNumber: 900 } }),
      )
      await harness.commitFolder(centre, harness.folder({ customers: ONE_CUSTOMER, number_series: SERIES(812) }))
      const series = await inCentre(db, centre.id, (tx) =>
        tx.numberSeries.findFirstOrThrow({ where: { centreId: centre.id, kind: 'invoice' } }),
      )
      expect(series).toEqual(expect.objectContaining({ startNumber: 812, nextNumber: 900 }))
    }, 120_000)

    it('a series an admin touched stays as it is', async () => {
      const centre = await freshCentre(db)
      const accountId = await accountIdOf(db, 'test-centre-admin')
      await inCentre(db, centre.id, (tx) =>
        tx.numberSeries.updateMany({
          where: { centreId: centre.id, kind: 'invoice' },
          data: { pattern: 'X{NNNN}', updatedBy: accountId },
        }),
      )
      await harness.commitFolder(centre, harness.folder({ customers: ONE_CUSTOMER, number_series: SERIES(812) }))
      const series = await inCentre(db, centre.id, (tx) =>
        tx.numberSeries.findFirstOrThrow({ where: { centreId: centre.id, kind: 'invoice' } }),
      )
      expect(series).toEqual(expect.objectContaining({ pattern: 'X{NNNN}', startNumber: 1 }))
    }, 120_000)

    it('a pattern the series could not print blocks at check', async () => {
      const centre = await freshCentre(db)
      const { report } = await harness.prepare(
        centre,
        harness.folder({
          customers: ONE_CUSTOMER,
          number_series: csv('kind,pattern,year,start_number', 'invoice,F-bez-čísla,2030,1'),
        }),
      )
      expect(report.blockerCount).toBe(1)
    }, 60_000)
  })

  it('an imported customer proves the path reached stage B too', async () => {
    const centre = await freshCentre(db)
    await harness.commitFolder(centre, harness.folder({ customers: ONE_CUSTOMER }))
    const profile = await profileOf(db, centre.id, 'K1')
    expect(profile.people).toHaveLength(1)
  }, 120_000)
})
