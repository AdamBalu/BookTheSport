import { INestApplicationContext } from '@nestjs/common'
import { Workbook } from 'exceljs'
import { createHash } from 'node:crypto'

import { SportPreset } from '../../generated/prisma'
import { seedCentres } from '../../prisma/seed/centres.seed'
import { seedIdentities } from '../../prisma/seed/identities.seed'
import * as presetMatch from '../../src/catalogue/presets/preset-match'
import { ImportCliModule } from '../../src/import/cli/import-cli.module'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { createTestTaskContext } from '../create-app'
import { inCentre } from '../utils/centre.utils'
import { StagedRow, stagedRows } from '../utils/import.utils'
import { commitHarness, csv, customersCsv, FreshCentre, freshCentre, writesOf } from '../utils/import-commit.utils'

const SURNAME = 'Modelová'
const ONE_CUSTOMER = customersCsv({ id: 'K1', last_name: SURNAME })
const ACTIVITIES = 'id,name,sport,racket'
const RESOURCES = 'id,name,activity_id,surface,surface_name'
const ONE_ACTIVITY = csv(ACTIVITIES, 'A,Fun,custom,')
/** Each is one character to `char_length` and two to `String.length`. */
const astral = (count: number): string => '🎾'.repeat(count)

const warning = (code: string, column: string, args?: Record<string, string>) => ({
  code,
  column,
  severity: 'warning',
  ...(args ? { args } : {}),
})
const invalid = (column: string) => ({ code: 'CONFIG_INVALID', column, severity: 'blocker' })

/** Sport presets design §11: free text reaches a preset or a named surface, is reported, and never renames or rewrites. */
describe('Import: sport and surface presets', () => {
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
    jest.restoreAllMocks()
    harness.cleanup()
    await context.close()
  })

  const rowsOf = async (centre: FreshCentre, batchId: string, file: string): Promise<Map<string, StagedRow>> => {
    const rows = await stagedRows(db, centre.id, batchId)
    return new Map(rows.filter((row) => row.file === file).map((row) => [row.external_id ?? '', row]))
  }

  const liveActivity = (centre: FreshCentre, name: string, sportPreset: SportPreset | null, archivedAt?: Date) =>
    inCentre(db, centre.id, (tx) =>
      tx.activity.create({
        data: {
          centreId: centre.id,
          name,
          sortOrder: 1,
          slotMinutes: 60,
          minMinutes: 60,
          maxMinutes: 120,
          offeredMinutes: [60],
          horizonDays: 30,
          sportPreset,
          archivedAt: archivedAt ?? null,
        },
      }),
    )

  describe('sports', () => {
    it('reads each row as the design says, keeps every name as written, and lands archived', async () => {
      const centre = await freshCentre(db)
      const { batchId, report, result } = await harness.commitFolder(
        centre,
        harness.folder({
          customers: ONE_CUSTOMER,
          activities: csv(
            ACTIVITIES,
            'A1,Skvoš,,',
            'A2,Volejbal juniorky,,',
            'A3,Minigolf,,',
            'A4,Dráhy,bowling,',
            'A5,Tenis,custom,',
            'A6,Klub,custom,true',
            'A7,Kluziště,,',
            'A8,Volejbal juniorky B,,true',
            'A9,Tenis venku,tennis,false',
          ),
        }),
      )

      expect(report.blockerCount).toBe(0)
      const rows = await rowsOf(centre, batchId, 'activities')
      const problems = (id: string) => rows.get(id)?.problems ?? null
      expect(problems('A1')).toEqual([warning('SPORT_MATCHED', 'name', { preset: 'squash' })])
      expect(problems('A2')).toEqual([warning('SPORT_DOUBTFUL', 'name', { suggestion: 'volleyball' })])
      expect(problems('A3')).toEqual([warning('SPORT_KEPT_CUSTOM', 'name')])
      expect(problems('A4')).toBeNull()
      expect(problems('A5')).toBeNull()
      expect(problems('A6')).toBeNull()
      expect(problems('A7')).toEqual([warning('SPORT_MATCHED', 'name', { preset: 'ice_skating' })])
      expect(writesOf(result)).toBeGreaterThan(0)

      const stored = await inCentre(db, centre.id, (tx) =>
        tx.activity.findMany({ where: { centreId: centre.id }, orderBy: { sortOrder: 'asc' } }),
      )
      expect(stored.map((row) => [row.name, row.sportPreset, row.customRacket])).toEqual([
        ['Skvoš', 'squash', false],
        ['Volejbal juniorky', null, false],
        ['Minigolf', null, false],
        ['Dráhy', 'bowling', false],
        ['Tenis', null, false],
        ['Klub', null, true],
        ['Kluziště', 'ice_skating', false],
        ['Volejbal juniorky B', null, true],
        ['Tenis venku', 'tennis', false],
      ])
      expect(stored.every((row) => row.archivedAt !== null)).toBe(true)
    }, 180_000)

    it('blocks a racket mark beside a preset, from the sport column or from the name, by row and column', async () => {
      const centre = await freshCentre(db)
      const { batchId, report } = await harness.prepare(
        centre,
        harness.folder({
          customers: ONE_CUSTOMER,
          activities: csv(ACTIVITIES, 'A1,Dvorec,tennis,true', 'A2,Squash,,true', 'A3,Tenis,custom,true'),
        }),
      )

      expect(report.blockerCount).toBe(2)
      const rows = await rowsOf(centre, batchId, 'activities')
      expect(rows.get('A1')?.problems).toEqual([invalid('racket')])
      expect(rows.get('A1')?.plan).toBeNull()
      expect(rows.get('A2')?.problems).toEqual([
        warning('SPORT_MATCHED', 'name', { preset: 'squash' }),
        invalid('racket'),
      ])
      expect(rows.get('A3')?.problems).toBeNull()
    }, 120_000)

    it('refuses a sport outside the list, with no guess from the name on top', async () => {
      const centre = await freshCentre(db)
      const { batchId, report } = await harness.prepare(
        centre,
        harness.folder({ customers: ONE_CUSTOMER, activities: csv(ACTIVITIES, 'A1,Squash,Squash,') }),
      )

      expect(report.blockerCount).toBe(1)
      const rows = await rowsOf(centre, batchId, 'activities')
      expect(rows.get('A1')?.problems).toEqual([{ code: 'VALUE_NOT_ALLOWED', column: 'sport', severity: 'blocker' }])
    }, 120_000)
  })

  describe('surfaces', () => {
    it('lands each surface and name, up to 40 characters as char_length counts them', async () => {
      const centre = await freshCentre(db)
      const { batchId, report } = await harness.commitFolder(
        centre,
        harness.folder({
          customers: ONE_CUSTOMER,
          activities: ONE_ACTIVITY,
          resources: csv(
            RESOURCES,
            'R1,Antuka,A,antuka,',
            'R2,Klíč,A,clay,',
            'R3,Tartan,A,Tartan,',
            'R4,Prázdný,A,,',
            'R5,Jiný s názvem,A,other,Liteplast',
            'R6,Česky jiný,A,jiný,',
            'R7,Název vyhrává,A,Tartan,Liteplast',
            `R8,Dlouhý text,A,${astral(40)},`,
            `R9,Dlouhý název,A,other,${astral(40)}`,
            'R10,Dva sporty,A,Tartan,',
            'R10,Dva sporty,A,clay,',
          ),
        }),
      )

      expect(report.blockerCount).toBe(0)
      const rows = await rowsOf(centre, batchId, 'resources')
      expect(rows.get('R1')?.problems).toEqual([warning('SURFACE_MATCHED', 'surface', { surface: 'clay' })])
      expect(rows.get('R2')?.problems).toBeNull()
      expect(rows.get('R3')?.problems).toEqual([warning('SURFACE_KEPT_CUSTOM', 'surface')])
      expect(rows.get('R4')?.problems).toBeNull()
      expect(rows.get('R5')?.problems).toBeNull()

      const stored = await inCentre(
        db,
        centre.id,
        (tx) =>
          tx.$queryRaw<{ name: string; surface: string | null; surface_name: string | null; length: number | null }[]>`
          SELECT name, surface::text, surface_name, char_length(surface_name) AS length
          FROM catalogue_resource WHERE centre_id = ${centre.id}::uuid ORDER BY sort_order`,
      )
      expect(stored).toEqual([
        { name: 'Antuka', surface: 'clay', surface_name: null, length: null },
        { name: 'Klíč', surface: 'clay', surface_name: null, length: null },
        { name: 'Tartan', surface: 'other', surface_name: 'Tartan', length: 6 },
        { name: 'Prázdný', surface: null, surface_name: null, length: null },
        { name: 'Jiný s názvem', surface: 'other', surface_name: 'Liteplast', length: 9 },
        { name: 'Česky jiný', surface: 'other', surface_name: null, length: null },
        { name: 'Název vyhrává', surface: 'other', surface_name: 'Liteplast', length: 9 },
        { name: 'Dlouhý text', surface: 'other', surface_name: astral(40), length: 40 },
        { name: 'Dlouhý název', surface: 'other', surface_name: astral(40), length: 40 },
        { name: 'Dva sporty', surface: 'other', surface_name: 'Tartan', length: 6 },
      ])
    }, 180_000)

    it('blocks at check what the CHECK or the court dialog would refuse, by row and column', async () => {
      const centre = await freshCentre(db)
      const { batchId, report } = await harness.prepare(
        centre,
        harness.folder({
          customers: ONE_CUSTOMER,
          activities: ONE_ACTIVITY,
          resources: csv(
            RESOURCES,
            'R1,Kurt 1,A,clay,Liteplast',
            'R2,Kurt 2,A,,Liteplast',
            'R3,Kurt 3,A,other,<b>Tartan</b>',
            'R4,Kurt 4,A,<b>Tartan</b>,',
            'R5,Kurt 5,A,a>b,',
            `R6,Kurt 6,A,other,${astral(41)}`,
            `R7,Kurt 7,A,${astral(41)},`,
            'R8,Kurt 8,A,other,"Tar\ttan"',
            'R9,Kurt 9,A,antuka,Liteplast',
          ),
        }),
      )

      const rows = await rowsOf(centre, batchId, 'resources')
      const blockers = (id: string) => rows.get(id)?.problems?.filter((found) => found.severity === 'blocker')
      expect(blockers('R1')).toEqual([invalid('surface_name')])
      expect(blockers('R2')).toEqual([invalid('surface_name')])
      expect(blockers('R3')).toEqual([invalid('surface_name')])
      expect(blockers('R4')).toEqual([invalid('surface')])
      expect(blockers('R5')).toEqual([invalid('surface')])
      expect(blockers('R6')).toEqual([{ code: 'TEXT_TOO_LONG', column: 'surface_name', severity: 'blocker' }])
      expect(blockers('R7')).toEqual([{ code: 'TEXT_TOO_LONG', column: 'surface', severity: 'blocker' }])
      expect(blockers('R8')).toEqual([invalid('surface_name')])
      expect(blockers('R9')).toEqual([invalid('surface_name')])
      expect(report.blockerCount).toBe(9)
    }, 120_000)
  })

  describe('adoption stays by exact name', () => {
    it("keeps the admin's preset and a custom row as they are, and tells no one what a run won't do", async () => {
      const centre = await freshCentre(db)
      const squash = await liveActivity(centre, 'Squash', SportPreset.squash)
      const fun = await liveActivity(centre, 'Fun', null)
      const court = await inCentre(db, centre.id, (tx) =>
        tx.resource.create({
          data: {
            centreId: centre.id,
            name: 'Kurt 1',
            sortOrder: 1,
            surface: 'clay',
            indoor: false,
            activities: { create: { activityId: squash.id } },
          },
        }),
      )
      const { batchId, report } = await harness.commitFolder(
        centre,
        harness.folder({
          customers: ONE_CUSTOMER,
          activities: csv(ACTIVITIES, 'A1,Squash,custom,', 'A2,Fun,squash,'),
          resources: csv(RESOURCES, 'R1,Kurt 1,A1,Tartan,'),
        }),
      )

      expect(report.warningCount).toBe(0)
      const activities = await rowsOf(centre, batchId, 'activities')
      expect(activities.get('A1')?.plan).toBe('adopt')
      expect(activities.get('A2')?.plan).toBe('adopt')
      const resources = await rowsOf(centre, batchId, 'resources')
      expect(resources.get('R1')).toEqual(
        expect.objectContaining({ plan: 'adopt', target_id: court.id, problems: null }),
      )
      await inCentre(db, centre.id, async (tx) => {
        expect(await tx.activity.findUniqueOrThrow({ where: { id: squash.id } })).toEqual(squash)
        expect(await tx.activity.findUniqueOrThrow({ where: { id: fun.id } })).toEqual(fun)
        expect(await tx.resource.findUniqueOrThrow({ where: { id: court.id } })).toEqual(court)
      })
    }, 180_000)

    it('creates "Skvoš" beside a live "Squash" and says so; an archived one or an adopted row says nothing', async () => {
      const centre = await freshCentre(db)
      await liveActivity(centre, 'Squash', SportPreset.squash)
      await liveActivity(centre, 'Stará tenisová hala', SportPreset.tennis, new Date('2026-01-01T00:00:00Z'))
      const { batchId, report } = await harness.commitFolder(
        centre,
        harness.folder({
          customers: ONE_CUSTOMER,
          activities: csv(ACTIVITIES, 'A1,Skvoš,,', 'A2,Tenis,,', 'A3,Squash,,', 'A4,Hala,squash,'),
        }),
      )

      expect(report.warningCount).toBe(4)
      const rows = await rowsOf(centre, batchId, 'activities')
      expect(rows.get('A1')).toEqual(
        expect.objectContaining({
          plan: 'create',
          problems: [
            warning('SPORT_MATCHED', 'name', { preset: 'squash' }),
            warning('SPORT_ALSO_LIVE', 'sport', { preset: 'squash' }),
          ],
        }),
      )
      expect(rows.get('A2')?.problems).toEqual([warning('SPORT_MATCHED', 'name', { preset: 'tennis' })])
      expect(rows.get('A3')).toEqual(expect.objectContaining({ plan: 'adopt', problems: null }))
      expect(rows.get('A4')?.problems).toEqual([warning('SPORT_ALSO_LIVE', 'sport', { preset: 'squash' })])

      const skvos = await inCentre(db, centre.id, (tx) =>
        tx.activity.findFirstOrThrow({ where: { centreId: centre.id, name: 'Skvoš' } }),
      )
      expect(skvos.sportPreset).toBe('squash')
      expect(skvos.archivedAt).not.toBeNull()
    }, 180_000)
  })

  describe('a re-run', () => {
    const FILES = {
      customers: ONE_CUSTOMER,
      activities: csv(ACTIVITIES, 'A1,Skvoš,,', 'A2,Minigolf,,', 'A3,Klub,custom,true'),
      resources: csv(RESOURCES, 'R1,Kurt 1,A1,antuka,', 'R2,Kurt 2,A1,Tartan,'),
    }
    const state = (centre: FreshCentre) =>
      inCentre(db, centre.id, async (tx) => ({
        activities: await tx.activity.findMany({ where: { centreId: centre.id }, orderBy: { name: 'asc' } }),
        resources: await tx.resource.findMany({ where: { centreId: centre.id }, orderBy: { name: 'asc' } }),
      }))

    it("writes nothing, after an admin's edit too, and has nothing new to tell", async () => {
      const centre = await freshCentre(db)
      const first = await harness.commitFolder(centre, harness.folder(FILES))
      expect(writesOf(first.result)).toBeGreaterThan(0)
      await inCentre(db, centre.id, async (tx) => {
        await tx.activity.updateMany({
          where: { centreId: centre.id, name: 'Minigolf' },
          data: { sportPreset: SportPreset.bowling },
        })
        await tx.resource.updateMany({
          where: { centreId: centre.id, name: 'Kurt 2' },
          data: { surface: 'hard', surfaceName: null },
        })
      })
      const before = await state(centre)

      const second = await harness.commitFolder(centre, harness.folder(FILES))

      expect(writesOf(second.result)).toBe(0)
      expect(second.result.steps.filter((step) => step.inserted + step.updated + step.refs > 0)).toEqual([])
      expect(second.report.warningCount).toBe(0)
      for (const file of ['activities', 'resources']) {
        const rows = [...(await rowsOf(centre, second.batchId, file)).values()]
        expect(rows.map((row) => row.plan)).toEqual(rows.map(() => 'unchanged'))
      }
      expect(await state(centre)).toEqual(before)
    }, 240_000)

    it('a grown alias table makes no old row read as changed', async () => {
      const centre = await freshCentre(db)
      const first = await harness.commitFolder(centre, harness.folder(FILES))
      const firstRows = await rowsOf(centre, first.batchId, 'activities')
      const before = await state(centre)
      const real = presetMatch.matchSportPreset
      const grown = jest
        .spyOn(presetMatch, 'matchSportPreset')
        .mockImplementation((name) =>
          name === 'Minigolf' ? { kind: 'preset', preset: SportPreset.bowling } : real(name),
        )

      const second = await harness.commitFolder(centre, harness.folder(FILES))
      grown.mockRestore()

      const rows = await rowsOf(centre, second.batchId, 'activities')
      expect(rows.get('A2')?.normalized?._sport_preset).toBe(SportPreset.bowling)
      expect(firstRows.get('A2')?.normalized?._sport_preset).toBeUndefined()
      expect(rows.get('A2')?.checksum).toBe(firstRows.get('A2')?.checksum)
      expect(rows.get('A2')?.plan).toBe('unchanged')
      expect(writesOf(second.result)).toBe(0)
      expect(await state(centre)).toEqual(before)
    }, 240_000)

    it('the checksum holds only what the source said', async () => {
      const centre = await freshCentre(db)
      const { batchId } = await harness.prepare(centre, harness.folder(FILES))
      const [row] = [...(await rowsOf(centre, batchId, 'activities')).values()]
      const normalized = row?.normalized ?? {}
      expect(normalized._sport_preset).toBe('squash')
      const sourceOnly = Object.keys(normalized)
        .filter((key) => !key.startsWith('_'))
        .sort()
        .map((key) => [key, normalized[key]])
      expect(row?.checksum).toBe(createHash('sha256').update(JSON.stringify(sourceOnly)).digest('hex'))
    }, 120_000)
  })

  describe('the report', () => {
    it('groups all of it under the warning sheet, with no person and no free text, and needs no acceptance', async () => {
      const centre = await freshCentre(db)
      await liveActivity(centre, 'Squash', SportPreset.squash)
      const { report, result } = await harness.commitFolder(
        centre,
        harness.folder({
          customers: ONE_CUSTOMER,
          activities: csv(ACTIVITIES, 'A1,Skvoš,,', 'A2,Volejbal juniorky,,', 'A3,Minigolf,,', 'A4,Tenis,,'),
          resources: csv(RESOURCES, 'R1,Kurt 1,A1,antuka,', 'R2,Kurt 2,A1,Tajný Tartan,'),
        }),
      )

      expect(report.skipCount).toBe(0)
      expect(result.alreadyCommitted).toBe(false)
      const workbook = new Workbook()
      await workbook.xlsx.readFile(report.reportPath)
      const rows: string[][] = []
      workbook.getWorksheet('Upozornění')?.eachRow((row) => {
        const cells: string[] = []
        row.eachCell({ includeEmpty: true }, (cell) => cells.push(cell.text))
        rows.push(cells)
      })
      const heading = (code: string) => rows.find((row) => row[0] === code)
      expect(heading('SPORT_MATCHED')).toEqual([
        'SPORT_MATCHED',
        'Podle názvu patří k předvolbě sportu. Název zůstane, jak je. Nesedí to? Vyplňte sloupec sport.',
        '2',
      ])
      expect(heading('SPORT_DOUBTFUL')?.[2]).toBe('1')
      expect(heading('SPORT_KEPT_CUSTOM')?.[2]).toBe('1')
      expect(heading('SPORT_ALSO_LIVE')?.[2]).toBe('1')
      expect(heading('SURFACE_MATCHED')?.[2]).toBe('1')
      expect(heading('SURFACE_KEPT_CUSTOM')?.[2]).toBe('1')
      expect(rows).toContainEqual(['activities', '1', 'A1', 'name', 'squash'])
      expect(rows).toContainEqual(['activities', '2', 'A2', 'name', 'Možná volleyball'])
      expect(rows).toContainEqual(['resources', '1', 'R1', 'surface', 'clay'])

      const everything: string[] = []
      for (const sheet of workbook.worksheets) {
        sheet.eachRow((row) => {
          row.eachCell((cell) => everything.push(cell.text))
        })
      }
      for (const canary of [SURNAME, 'Tajný Tartan', 'Skvoš', 'Volejbal juniorky']) {
        expect(everything.join('\n')).not.toContain(canary)
      }
    }, 180_000)
  })
})
