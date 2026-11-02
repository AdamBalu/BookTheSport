import { INestApplication } from '@nestjs/common'
import { randomBytes } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { Prisma } from '../../generated/prisma'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { matchSportPreset, SPORT_ALIASES, sportNameKey } from '../../src/catalogue/presets/preset-match'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { createTestApp } from '../create-app'
import { SPORT_ALIASES_V1 } from '../fixtures/sport-aliases-v1'
import { ownerScript } from '../test-db'
import { inCentre, seedTestCentres } from '../utils/centre.utils'

const MIGRATIONS_DIR = join(__dirname, '..', '..', 'prisma', 'migrations')
const OLD_UPDATE = '2026-01-01T00:00:00.000Z'
const UPDATED_BY = 'a1b2c3d4-0000-4000-8000-0000000000ff'

/** How each alias with diacritics is written. The aliases missing here have none. */
const ACCENTED: Readonly<Record<string, string>> = {
  skvos: 'skvoš',
  squashove: 'squashové',
  squashovy: 'squashový',
  badmintonove: 'badmintonové',
  tenisove: 'tenisové',
  tenisovy: 'tenisový',
  padelove: 'padelové',
  'stolni tenis': 'stolní tenis',
  'stolni tennis': 'stolní tennis',
  odbijena: 'odbíjená',
  'plazovy volejbal': 'plážový volejbal',
  kosikova: 'košíková',
  kopana: 'kopaná',
  'mala kopana': 'malá kopaná',
  hazena: 'házená',
  kulecnik: 'kulečník',
  lezeni: 'lezení',
  'lezecka stena': 'lezecká stěna',
  'horolezecka stena': 'horolezecká stěna',
  'skupinove lekce': 'skupinové lekce',
  plavani: 'plavání',
  bazen: 'bazén',
  brusleni: 'bruslení',
  klusiste: 'klušiště',
  saunovani: 'saunování',
  virivka: 'vířivka',
  masaz: 'masáž',
  masaze: 'masáže',
}

/** Live rows of one centre, where names differing only by case would break `catalogue_activity_name_active_key`. */
const NAMED: readonly { name: string; expected: string | null }[] = [
  { name: 'Kurt na squash', expected: 'squash' },
  { name: 'SKVOŠ', expected: 'squash' },
  { name: 'Squash 2', expected: 'squash' },
  { name: 'Stolní tenis', expected: 'table_tennis' },
  { name: 'stolní  Tenis ', expected: 'table_tennis' },
  { name: 'Tenis – hala 2', expected: 'tennis' },
  { name: 'Sauna', expected: 'sauna' },
  { name: 'Beach tenis', expected: null },
  { name: 'Tenis a squash', expected: null },
  { name: 'Volejbal juniorky', expected: null },
  { name: 'Bedminton', expected: null },
  { name: 'Kurt 1', expected: null },
  { name: 'Hala', expected: null },
  { name: '   ', expected: null },
]

/** Names of other alphabets and shapes, for the SQL and TypeScript keys to agree on as well. */
const STRANGE_NAMES: readonly string[] = [
  'Łyžování',
  'Straße 2',
  'Ñandú_3',
  'Squash\t2',
  'Tenis\n',
  '🎾 Tenis',
  '2b',
  '',
]

interface Row {
  id: string
  centre_id: string
  name: string
  sport_preset: string | null
  custom_racket: boolean
  updated_at: string
  updated_by: string | null
  [column: string]: unknown
}

const backfillSql = (): string => {
  const dir = readdirSync(MIGRATIONS_DIR).find((name) => name.endsWith('_sport_presets_backfill'))
  if (dir === undefined) throw new Error('The backfill migration does not exist.')
  return readFileSync(join(MIGRATIONS_DIR, dir, 'migration.sql'), 'utf8')
}

/**
 * Design §6. The harness's session is a superuser on PGlite and on the dev PostgreSQL alike, and FORCE RLS binds neither:
 * run there, a backfill with no `set_config` loop would pass too. So the migration runs as a role made the table's owner,
 * with no BYPASSRLS, which is what forced RLS binds on a production cluster.
 */
describe('Sport presets backfill', () => {
  const role = `bts_backfill_spec_${randomBytes(4).toString('hex')}`
  const asBoundOwner = (sql: string) => `BEGIN; SET LOCAL ROLE ${role};\n${sql}\n;COMMIT;`

  let app: INestApplication
  let db: ExtendedPrismaClient
  let script: (sql: string) => Promise<void>
  const expected = new Map<string, string | null>()
  let before: Map<string, Row>
  let afterControl: Map<string, Row>
  let afterFirst: Map<string, Row>
  let afterSecond: Map<string, Row>

  const readRows = async (): Promise<Map<string, Row>> => {
    const rows = new Map<string, Row>()
    for (const centreId of Object.values(CENTRE_IDS)) {
      const found = await inCentre(
        db,
        centreId,
        (tx) => tx.$queryRaw<{ row: Row }[]>`SELECT to_jsonb(a) AS row FROM catalogue_activity a`,
      )
      for (const { row } of found) rows.set(row.id, row)
    }
    return rows
  }

  const insert = async (
    centreId: string,
    name: string,
    want: string | null,
    extra: Partial<Prisma.ActivityUncheckedCreateInput> = {},
  ): Promise<string> => {
    const { id } = await inCentre(db, centreId, (tx) =>
      tx.activity.create({
        data: {
          centreId,
          name,
          sortOrder: 0,
          slotMinutes: 30,
          minMinutes: 30,
          maxMinutes: 120,
          offeredMinutes: [60],
          horizonDays: 14,
          updatedAt: new Date(OLD_UPDATE),
          updatedBy: UPDATED_BY,
          ...extra,
        },
      }),
    )
    expected.set(id, want)
    return id
  }

  let bowlingNamedSquash: string
  let customRacketNamedTennis: string
  let archived: string
  let softDeleted: string
  let archivedUnmatched: string
  let minigolf: string

  beforeAll(async () => {
    app = await createTestApp()
    db = await seedTestCentres(app)
    script = ownerScript(app)
    await script(
      `CREATE ROLE ${role} NOLOGIN NOSUPERUSER NOBYPASSRLS;` +
        `ALTER TABLE catalogue_activity OWNER TO ${role};` +
        `GRANT SELECT ON centre TO ${role};` +
        `GRANT USAGE, CREATE ON SCHEMA public TO ${role};`,
    )

    // Jih and Sever each hold every alias, in forms that stay distinct within the centre (the live-name unique index).
    for (const [alias, preset] of SPORT_ALIASES_V1) {
      await insert(CENTRE_IDS.jih, alias, preset)
      await insert(CENTRE_IDS.sever, alias.toUpperCase(), preset)
      const written = ACCENTED[alias]
      if (written !== undefined) {
        await insert(CENTRE_IDS.jih, written.toUpperCase(), preset)
        await insert(CENTRE_IDS.sever, written, preset)
      }
    }

    for (const { name, expected: want } of NAMED) await insert(CENTRE_IDS.skript, name, want)
    minigolf = await insert(CENTRE_IDS.skript, 'Minigolf', null)
    bowlingNamedSquash = await insert(CENTRE_IDS.zapad, 'Squash', 'bowling', { sportPreset: 'bowling' })
    customRacketNamedTennis = await insert(CENTRE_IDS.zapad, 'Tennis', null, { customRacket: true })
    archived = await insert(CENTRE_IDS.zapad, 'Padel', 'padel', { archivedAt: new Date(OLD_UPDATE) })
    softDeleted = await insert(CENTRE_IDS.zapad, 'Florbal', 'floorball', { deletedAt: new Date(OLD_UPDATE) })
    archivedUnmatched = await insert(CENTRE_IDS.zapad, 'Lanové centrum', null, { archivedAt: new Date(OLD_UPDATE) })

    before = await readRows()
    const noLoop = backfillSql().replace(/^.*set_config\('app\.centre_id'.*$/m, '')
    expect(noLoop).not.toBe(backfillSql())
    await script(asBoundOwner(noLoop))
    afterControl = await readRows()
    await script(asBoundOwner(backfillSql()))
    afterFirst = await readRows()
    await script(asBoundOwner(backfillSql()))
    afterSecond = await readRows()
  }, 120_000)

  afterAll(async () => {
    await script(`REASSIGN OWNED BY ${role} TO CURRENT_USER; DROP OWNED BY ${role}; DROP ROLE ${role};`)
    await app.close()
  })

  describe('the role it ran as', () => {
    it('is what forced row level security binds, unlike the harness session', async () => {
      const [state] = await db.$queryRaw<
        { harness_superuser: string; rolsuper: boolean; rolbypassrls: boolean; owner: string; forced: boolean }[]
      >`
        SELECT current_setting('is_superuser') AS harness_superuser, r.rolsuper, r.rolbypassrls,
               c.relowner::regrole::text AS owner, c.relforcerowsecurity AS forced
        FROM pg_class c, pg_roles r
        WHERE c.oid = 'catalogue_activity'::regclass AND r.rolname = ${role}`
      expect(state).toEqual({
        harness_superuser: 'on',
        rolsuper: false,
        rolbypassrls: false,
        owner: role,
        forced: true,
      })
    })

    it('writes nothing without the per-centre set_config, so the runs below prove the loop', () => {
      expect(afterControl).toEqual(before)
    })
  })

  describe('the migration file', () => {
    it('holds exactly the frozen pairs', () => {
      const pairs = [...backfillSql().matchAll(/\('([a-z0-9 ]+)', '([a-z_]+)'\)/g)].map(
        ([, alias, preset]) => [alias, preset] as const,
      )
      expect(pairs).toEqual(SPORT_ALIASES_V1)
    })

    it('has every frozen pair still in the live table, which may only grow', () => {
      const live = SPORT_ALIASES as Readonly<Record<string, readonly string[]>>
      for (const [alias, preset] of SPORT_ALIASES_V1) expect(live[preset]).toContain(alias)
    })

    it('computes the same key as sportNameKey', async () => {
      const names = [...new Set([...[...before.values()].map(({ name }) => name), ...STRANGE_NAMES])]
      const createFunction = /CREATE FUNCTION sport_name_key[\s\S]*?\$fn\$;/.exec(backfillSql())?.[0]
      if (createFunction === undefined) throw new Error('The migration does not define sport_name_key.')
      const rollback = new Error('rollback')
      let keys: { name: string; key: string }[] = []
      await db
        .$transaction(async (tx) => {
          await tx.$executeRawUnsafe(createFunction)
          keys = await tx.$queryRaw<{ name: string; key: string }[]>`
            SELECT name, sport_name_key(name) AS key FROM unnest(${names}::text[]) AS name`
          throw rollback
        })
        .catch((err: unknown) => {
          if (err !== rollback) throw err
        })
      expect(keys).toHaveLength(names.length)
      expect(keys).toEqual(names.map((name) => ({ name, key: sportNameKey(name) })))
    })

    it('leaves no helper function behind', async () => {
      const found = await db.$queryRaw<{ helper: string | null }[]>`
        SELECT to_regprocedure('sport_name_key(text)')::text AS helper`
      expect(found).toEqual([{ helper: null }])
    })
  })

  describe('a row after it', () => {
    it('sits on the expected preset, in every centre, under forced row level security', () => {
      expect(afterFirst.size).toBe(expected.size)
      for (const [id, want] of expected) {
        expect({ name: afterFirst.get(id)?.name, preset: afterFirst.get(id)?.sport_preset }).toEqual({
          name: before.get(id)?.name,
          preset: want,
        })
      }
    })

    it('agrees with matchSportPreset: an exact match is a preset, a doubtful one or none stays custom', () => {
      const pinned = new Set([bowlingNamedSquash, customRacketNamedTennis])
      for (const row of afterFirst.values()) {
        if (pinned.has(row.id)) continue
        const match = matchSportPreset(row.name)
        expect({ name: row.name, preset: row.sport_preset }).toEqual({
          name: row.name,
          preset: match.kind === 'preset' ? match.preset : null,
        })
      }
    })

    it('reaches archived and soft-deleted rows', () => {
      expect(afterFirst.get(archived)?.sport_preset).toBe('padel')
      expect(afterFirst.get(softDeleted)?.sport_preset).toBe('floorball')
      expect(afterFirst.get(archivedUnmatched)?.sport_preset).toBeNull()
    })

    it('keeps a preset already chosen, whatever the name says', () => {
      expect(afterFirst.get(bowlingNamedSquash)?.sport_preset).toBe('bowling')
      expect(afterFirst.get(bowlingNamedSquash)?.updated_at).toBe(before.get(bowlingNamedSquash)?.updated_at)
    })

    it('leaves a custom racket sport custom, as a preset beside the mark would abort the deploy on its CHECK', () => {
      expect(afterFirst.get(customRacketNamedTennis)).toEqual(before.get(customRacketNamedTennis))
    })

    it('differs only in sport_preset and updated_at, and only where it matched', () => {
      for (const old of before.values()) {
        const row = afterFirst.get(old.id)
        expect({ ...row, sport_preset: null, updated_at: null }).toEqual({
          ...old,
          sport_preset: null,
          updated_at: null,
        })
        expect(row?.updated_by).toBe(UPDATED_BY)
        if (row?.sport_preset === old.sport_preset) expect(row.updated_at).toBe(old.updated_at)
        else expect(row?.updated_at).not.toBe(old.updated_at)
      }
      expect(afterFirst.get(minigolf)?.updated_at).toBe(before.get(minigolf)?.updated_at)
    })

    it('never gains a custom racket mark', () => {
      for (const [id, row] of afterFirst) expect(row.custom_racket).toBe(id === customRacketNamedTennis)
    })

    it('does not change on a second application', () => {
      expect(afterSecond).toEqual(afterFirst)
    })
  })
})
