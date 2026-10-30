import { createPrismaClient, ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { CENTRE_IDS } from './centres.seed'
import { inCentre, Tx } from './customers.seed'

/**
 * `npm run seed:volume` (customers design §10.2, architect's call 23): the search volume for the NFR-1 evidence, opt-in
 * and never part of `npm run seed`, so the default seed keeps the drawn counts. 50 000 synthetic desk profiles with
 * self persons at jih and as many at each other seeded centre, one `generate_series` statement per table and centre
 * with fixed ids (`c30000<centre>-0000-4000-8000-<index>`, persons `c31000<centre>-…`) and `ON CONFLICT DO NOTHING`, so a
 * rerun adds nothing. `npm run seed:volume -- --remove` deletes them by id range (not atomic: rerun it after a failure). Runs as the schema owner, like the seed.
 */

/** Allowlist, as the demo seed: production, stage, an unset or a mistyped ENV never get synthetic customers. */
const VOLUME_ENVS: readonly string[] = ['development', 'test', 'local']
const PROFILES_PER_CENTRE = 50_000

/** Per centre: the id byte and the phone block (`<prefix>000000`–`<prefix>049999`); jih's has no seeded number. */
const CENTRES: readonly { centreId: string; idByte: string; phonePrefix: string }[] = [
  { centreId: CENTRE_IDS.jih, idByte: '00', phonePrefix: '+420790' },
  { centreId: CENTRE_IDS.sever, idByte: '01', phonePrefix: '+421790' },
  { centreId: CENTRE_IDS.skript, idByte: '02', phonePrefix: '+420791' },
  { centreId: CENTRE_IDS.zapad, idByte: '03', phonePrefix: '+420792' },
]

/**
 * Czech surnames (masculine, feminine) by falling frequency. None folds to a string containing `nov`, `cern`, `svobod`
 * or `dvor`, so the seeded Novák, Černý, Svobodová and Dvořák counts stay exact with the volume loaded.
 */
const SURNAMES: readonly [string, string][] = [
  ['Procházka', 'Procházková'],
  ['Kučera', 'Kučerová'],
  ['Veselý', 'Veselá'],
  ['Horák', 'Horáková'],
  ['Němec', 'Němcová'],
  ['Pokorný', 'Pokorná'],
  ['Marek', 'Marková'],
  ['Pospíšil', 'Pospíšilová'],
  ['Hájek', 'Hájková'],
  ['Jelínek', 'Jelínková'],
  ['Král', 'Králová'],
  ['Růžička', 'Růžičková'],
  ['Beneš', 'Benešová'],
  ['Fiala', 'Fialová'],
  ['Sedláček', 'Sedláčková'],
  ['Doležal', 'Doležalová'],
  ['Krejčí', 'Krejčí'],
  ['Kolář', 'Kolářová'],
  ['Navrátil', 'Navrátilová'],
  ['Čermák', 'Čermáková'],
  ['Vaněk', 'Vaňková'],
  ['Kohout', 'Kohoutová'],
  ['Blažek', 'Blažková'],
  ['Kříž', 'Křížová'],
  ['Kovář', 'Kovářová'],
  ['Bartoš', 'Bartošová'],
  ['Vlček', 'Vlčková'],
  ['Polák', 'Poláková'],
  ['Musil', 'Musilová'],
  ['Kopecký', 'Kopecká'],
  ['Šimek', 'Šimková'],
  ['Konečný', 'Konečná'],
  ['Malý', 'Malá'],
  ['Holub', 'Holubová'],
  ['Štěpánek', 'Štěpánková'],
  ['Kadlec', 'Kadlecová'],
  ['Staněk', 'Staňková'],
  ['Říha', 'Říhová'],
  ['Tichý', 'Tichá'],
  ['Mach', 'Machová'],
  ['Kratochvíl', 'Kratochvílová'],
  ['Bláha', 'Bláhová'],
  ['Šťastný', 'Šťastná'],
  ['Lukáš', 'Lukášová'],
  ['Moravec', 'Moravcová'],
  ['Hrubý', 'Hrubá'],
  ['Pešek', 'Pešková'],
  ['Matějka', 'Matějková'],
  ['Sýkora', 'Sýkorová'],
  ['Valenta', 'Valentová'],
  ['Hudec', 'Hudcová'],
  ['Hronek', 'Hronková'],
  ['Hladík', 'Hladíková'],
  ['Kubíček', 'Kubíčková'],
  ['Ševčík', 'Ševčíková'],
  ['Zelenka', 'Zelenková'],
  ['Bureš', 'Burešová'],
  ['Mareš', 'Marešová'],
  ['Brož', 'Brožová'],
  ['Adámek', 'Adámková'],
]
const MALE_FIRST: readonly string[] = [
  'Jan',
  'Petr',
  'Josef',
  'Pavel',
  'Martin',
  'Tomáš',
  'Jaroslav',
  'Miroslav',
  'Zdeněk',
  'Václav',
  'Michal',
  'František',
  'Jakub',
  'Milan',
  'Karel',
  'Lukáš',
  'David',
  'Vladimír',
  'Ondřej',
  'Jiří',
]
const FEMALE_FIRST: readonly string[] = [
  'Jana',
  'Marie',
  'Eva',
  'Hana',
  'Anna',
  'Lenka',
  'Kateřina',
  'Lucie',
  'Věra',
  'Alena',
  'Petra',
  'Veronika',
  'Jaroslava',
  'Tereza',
  'Martina',
  'Michaela',
  'Jitka',
  'Helena',
  'Ludmila',
  'Zdeňka',
]

/**
 * Each name repeated by its weight, so a uniform pick draws realistic frequencies: surname weights fall from 20 to 13
 * (Σ ≈ 990, the most common ≈ 2 %), first names from 10 to 5.
 */
const weighted = (names: readonly string[], top: number, bottom: number): string[] =>
  names.flatMap((name, i) =>
    Array.from<string>({ length: Math.round(top - ((top - bottom) * i) / (names.length - 1)) }).fill(name),
  )
const MALE_LAST = weighted(
  SURNAMES.map(([male]) => male),
  20,
  13,
)
const FEMALE_LAST = weighted(
  SURNAMES.map(([, female]) => female),
  20,
  13,
)
const MALE_GIVEN = weighted(MALE_FIRST, 10, 5)
const FEMALE_GIVEN = weighted(FEMALE_FIRST, 10, 5)

const idRange = (prefix: string, idByte: string): [string, string] => [
  `${prefix}${idByte}-0000-4000-8000-000000000000`,
  `${prefix}${idByte}-0000-4000-8000-ffffffffffff`,
]

/** Generating or deleting 50 000 rows with their indexes takes far longer than the 30 s the demo seed allows. */
const VOLUME_TX_TIMEOUT_MS = 300_000

/**
 * One centre's profiles and self persons. Index n (1…50 000): customer number 900000 + n, outside what
 * `customer_number_seq` (from 100000) hands out, which the volume leaves untouched; a phone for 95 % (n % 20 ≠ 0); `zakaznik.<n>@example.invalid` for 60 % (n % 5 < 3);
 * men for odd n, women for even, names drawn by a multiplicative hash of n.
 */
async function insertCentre(tx: Tx, centre: (typeof CENTRES)[number], language: string): Promise<number> {
  const { centreId, idByte, phonePrefix } = centre
  const profilePrefix = `c30000${idByte}-0000-4000-8000-`
  const personPrefix = `c31000${idByte}-0000-4000-8000-`
  const profiles = await tx.$executeRaw`
    INSERT INTO customer_profile (id, centre_id, customer_number, email_normalized, phone_e164, phone_raw, language, updated_at)
    SELECT (${profilePrefix} || lpad(n::text, 12, '0'))::uuid, ${centreId}::uuid, (900000 + n)::text,
           CASE WHEN n % 5 < 3 THEN 'zakaznik.' || n || '@example.invalid' END,
           CASE WHEN n % 20 <> 0 THEN ${phonePrefix} || lpad((n - 1)::text, 6, '0') END,
           CASE WHEN n % 20 <> 0 THEN ${phonePrefix} || lpad((n - 1)::text, 6, '0') END,
           ${language}::language, now()
    FROM generate_series(1, ${PROFILES_PER_CENTRE}) AS n
    ON CONFLICT DO NOTHING`
  await tx.$executeRaw`
    INSERT INTO customer_person (id, centre_id, customer_profile_id, first_name, last_name, updated_at)
    SELECT (${personPrefix} || lpad(n::text, 12, '0'))::uuid, ${centreId}::uuid,
           (${profilePrefix} || lpad(n::text, 12, '0'))::uuid,
           CASE WHEN n % 2 = 1
             THEN (${MALE_GIVEN}::text[])[1 + (n::bigint * 40503 % 65521) % ${MALE_GIVEN.length}]
             ELSE (${FEMALE_GIVEN}::text[])[1 + (n::bigint * 40503 % 65521) % ${FEMALE_GIVEN.length}] END,
           CASE WHEN n % 2 = 1
             THEN (${MALE_LAST}::text[])[1 + (n::bigint * 2654435761 % 4294967291) % ${MALE_LAST.length}]
             ELSE (${FEMALE_LAST}::text[])[1 + (n::bigint * 2654435761 % 4294967291) % ${FEMALE_LAST.length}] END,
           now()
    FROM generate_series(1, ${PROFILES_PER_CENTRE}) AS n
    ON CONFLICT DO NOTHING`
  return profiles
}

/**
 * Removal, step 1: one centre's synthetic self persons and the rows a desk session may have attached to its synthetic
 * profiles (card views, notes, memberships, dismissals). A synthetic profile that got a booking or an order stops the
 * removal in step 2.
 */
async function removeAttached(tx: Tx, centre: (typeof CENTRES)[number]): Promise<void> {
  const [lo, hi] = idRange('c30000', centre.idByte)
  const [personLo, personHi] = idRange('c31000', centre.idByte)
  await tx.$executeRaw`DELETE FROM audit_personal_data_access WHERE customer_profile_id BETWEEN ${lo}::uuid AND ${hi}::uuid`
  await tx.$executeRaw`DELETE FROM customer_note WHERE customer_profile_id BETWEEN ${lo}::uuid AND ${hi}::uuid`
  await tx.$executeRaw`DELETE FROM pricing_group_membership WHERE customer_profile_id BETWEEN ${lo}::uuid AND ${hi}::uuid`
  await tx.$executeRaw`
    DELETE FROM customer_duplicate_dismissal
    WHERE profile_a_id BETWEEN ${lo}::uuid AND ${hi}::uuid OR profile_b_id BETWEEN ${lo}::uuid AND ${hi}::uuid`
  await tx.$executeRaw`DELETE FROM customer_person WHERE id BETWEEN ${personLo}::uuid AND ${personHi}::uuid`
}

/** Removal, step 2 (after `VACUUM customer_person`): the centre's synthetic profiles. */
async function removeProfiles(tx: Tx, centre: (typeof CENTRES)[number]): Promise<number> {
  const [lo, hi] = idRange('c30000', centre.idByte)
  return tx.$executeRaw`DELETE FROM customer_profile WHERE id BETWEEN ${lo}::uuid AND ${hi}::uuid`
}

async function liveProfiles(client: ExtendedPrismaClient, centreId: string): Promise<number> {
  return inCentre(client, centreId, (tx) => tx.customerProfile.count({ where: { centreId, mergedIntoId: null } }))
}

async function volume(): Promise<void> {
  const env = process.env.ENV ?? ''
  if (!VOLUME_ENVS.includes(env)) {
    throw new Error(`The volume seed runs only with ENV in ${VOLUME_ENVS.join(', ')}; got '${env}'.`)
  }
  const url = process.env.MIGRATION_DATABASE_URL
  if (!url) {
    throw new Error(
      'MIGRATION_DATABASE_URL is not set; the volume seed runs as the schema owner (see api/.example.env).',
    )
  }
  const remove = process.argv.includes('--remove')
  const client = createPrismaClient({ url })
  const started = Date.now()
  try {
    const summary: string[] = []
    if (remove) {
      for (const centre of CENTRES)
        await inCentre(client, centre.centreId, (tx) => removeAttached(tx, centre), VOLUME_TX_TIMEOUT_MS)
      // `customer_person` has no index on its profile key, so each profile delete's foreign-key check scans the table:
      // vacuumed of the 200 000 dead persons first, the removal takes about a minute instead of seven.
      await client.$executeRaw`VACUUM customer_person`
    }
    for (const centre of CENTRES) {
      const { defaultLanguage } = await client.centre.findUniqueOrThrow({
        where: { id: centre.centreId },
        select: { defaultLanguage: true },
      })
      const changed = await inCentre(
        client,
        centre.centreId,
        (tx) => (remove ? removeProfiles(tx, centre) : insertCentre(tx, centre, defaultLanguage)),
        VOLUME_TX_TIMEOUT_MS,
      )
      const live = await liveProfiles(client, centre.centreId)
      summary.push(
        `${centre.centreId} ${remove ? 'removed' : 'added'} ${String(changed)}, live profiles ${String(live)}`,
      )
    }
    // Fresh statistics, so the planner sees the volume (or its absence) at once.
    await client.$executeRaw`ANALYZE customer_profile`
    await client.$executeRaw`ANALYZE customer_person`
    const seconds = ((Date.now() - started) / 1000).toFixed(1)
    process.stdout.write(`Volume seed ${remove ? 'removed' : 'loaded'} in ${seconds} s:\n${summary.join('\n')}\n`)
  } finally {
    await client.$disconnect()
  }
}

volume().catch((err: unknown) => {
  process.stderr.write(`Volume seed failed: ${err instanceof Error ? err.message : String(err)}\n`)
  process.exitCode = 1
})
