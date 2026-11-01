import { INestApplication } from '@nestjs/common'
import { performance } from 'node:perf_hooks'
import request from 'supertest'

import { seedCatalogue } from '../../prisma/seed/catalogue.seed'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { CUSTOMERS_TAG } from '../../src/customer/config'
import { LIST_PATH, SEARCH_PATH } from '../../src/customer-desk/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { createCustomerTestApp } from '../customer/customer-app'
import { readPgSmokeRun } from '../pg-db'
import { getAuthHeader } from '../utils/auth.utils'
import { centreUrl, OwnerTx } from '../utils/centre.utils'

const { jih, sever, skript, zapad } = CENTRE_IDS
const SEARCH = centreUrl('jih', `/${CUSTOMERS_TAG}/${SEARCH_PATH}`)
const LIST = centreUrl('jih', `/${CUSTOMERS_TAG}/${LIST_PATH}`)
const PROFILES_PER_CENTRE = 50_000
const PAST_BOOKINGS = 130_000
const UPCOMING_BOOKINGS = 20_000
const WARM_UP = 20
const SEARCHES = 300
const LISTS = 60
/** NFR-1: p95 of the search at 50 000 customers (customers design §5.3); the list keeps the same budget (review M3). */
const BUDGET_MS = 300
const BULK_TX = { maxWait: 10_000, timeout: 600_000 }

/**
 * Czech surnames by frequency, in per mille of the population (the most common ≈ 2 %); the rest of the population
 * (≈ 61 %) gets a synthetic long tail, as real surname distributions have.
 */
const SURNAMES: readonly [string, number][] = [
  ['Nováková', 20],
  ['Novák', 18],
  ['Svobodová', 12],
  ['Svoboda', 11],
  ['Novotná', 11],
  ['Novotný', 10],
  ['Dvořáková', 10],
  ['Dvořák', 9],
  ['Černá', 8],
  ['Černý', 8],
  ['Procházková', 7],
  ['Procházka', 7],
  ['Kučerová', 7],
  ['Kučera', 7],
  ['Veselá', 6],
  ['Veselý', 6],
  ['Horáková', 6],
  ['Horák', 6],
  ['Němcová', 5],
  ['Němec', 5],
  ['Marková', 5],
  ['Marek', 5],
  ['Pokorná', 5],
  ['Pokorný', 5],
  ['Pospíšilová', 5],
  ['Pospíšil', 5],
  ['Hájková', 4],
  ['Hájek', 4],
  ['Králová', 4],
  ['Král', 4],
  ['Jelínková', 4],
  ['Jelínek', 4],
  ['Růžičková', 4],
  ['Růžička', 4],
  ['Benešová', 4],
  ['Beneš', 4],
  ['Fialová', 4],
  ['Fiala', 4],
  ['Sedláčková', 3],
  ['Sedláček', 3],
  ['Doležalová', 3],
  ['Doležal', 3],
  ['Zemanová', 3],
  ['Zeman', 3],
  ['Kolářová', 3],
  ['Kolář', 3],
  ['Navrátilová', 3],
  ['Navrátil', 3],
  ['Čermáková', 3],
  ['Čermák', 3],
  ['Vaňková', 3],
  ['Vaněk', 3],
  ['Urbanová', 3],
  ['Urban', 3],
  ['Blažková', 3],
  ['Blažek', 3],
  ['Křížová', 3],
  ['Kříž', 3],
  ['Kovářová', 2],
  ['Kovář', 2],
  ['Bartošová', 2],
  ['Bartoš', 2],
  ['Vlčková', 2],
  ['Vlček', 2],
  ['Poláková', 2],
  ['Polák', 2],
  ['Musilová', 2],
  ['Musil', 2],
  ['Kopecká', 2],
  ['Kopecký', 2],
  ['Šimková', 2],
  ['Šimek', 2],
  ['Konečná', 2],
  ['Konečný', 2],
  ['Malá', 2],
  ['Malý', 2],
  ['Holubová', 2],
  ['Holub', 2],
]
const TAIL_STEMS_A = ['Bra', 'Dlo', 'Hru', 'Kle', 'Mra', 'Ple', 'Sko', 'Tru', 'Vla', 'Zbo']
const TAIL_STEMS_B = ['dl', 'mk', 'rn', 'st', 'šk', 'ch', 'lb', 'nk', 'rb', 'žd']
const TAIL_SUFFIXES: readonly [string, string][] = [
  ['ík', 'íková'],
  ['ec', 'cová'],
  ['ák', 'áková'],
  ['an', 'anová'],
]
const FEMALE_NAMES: readonly [string, number][] = [
  ['Jana', 8],
  ['Marie', 7],
  ['Eva', 6],
  ['Hana', 5],
  ['Anna', 5],
  ['Lenka', 5],
  ['Kateřina', 5],
  ['Lucie', 4],
  ['Věra', 3],
  ['Alena', 3],
  ['Petra', 3],
  ['Veronika', 3],
  ['Jaroslava', 2],
  ['Tereza', 3],
  ['Martina', 3],
  ['Michaela', 2],
  ['Jitka', 2],
  ['Helena', 2],
  ['Ludmila', 2],
  ['Zdeňka', 2],
  ['Ivana', 2],
  ['Monika', 2],
  ['Eliška', 2],
  ['Zuzana', 2],
  ['Markéta', 2],
  ['Barbora', 2],
  ['Klára', 2],
  ['Adéla', 1],
  ['Natálie', 1],
]
const MALE_NAMES: readonly [string, number][] = [
  ['Jiří', 8],
  ['Jan', 8],
  ['Petr', 7],
  ['Josef', 5],
  ['Pavel', 5],
  ['Martin', 5],
  ['Tomáš', 5],
  ['Jaroslav', 4],
  ['Miroslav', 4],
  ['Zdeněk', 3],
  ['Václav', 3],
  ['Michal', 3],
  ['František', 3],
  ['Jakub', 3],
  ['Milan', 3],
  ['Karel', 3],
  ['Lukáš', 3],
  ['David', 3],
  ['Vladimír', 2],
  ['Ondřej', 2],
  ['Ladislav', 2],
  ['Roman', 2],
  ['Stanislav', 2],
  ['Marek', 2],
  ['Radek', 2],
  ['Daniel', 2],
  ['Vojtěch', 2],
  ['Filip', 2],
  ['Adam', 2],
]

/** The `i`-th element of `list`, wrapping around. */
function cycle<T>(list: readonly T[], i: number): T {
  const value = list[i % list.length]
  if (value === undefined) throw new Error('cycle() over an empty list.')
  return value
}

/** A weighted list as a flat array: each value repeated by its weight × `scale`, drawn by one uniform index. */
const expand = (weighted: readonly [string, number][], scale = 1): string[] =>
  weighted.flatMap(([value, weight]) => Array<string>(weight * scale).fill(value))

/** 10 000 slots: the frequent surnames by their per-mille weight, the long tail spread evenly over the remaining slots. */
function surnameSlots(): string[] {
  const frequent = expand(SURNAMES, 10)
  const tail = TAIL_STEMS_A.flatMap((a) =>
    TAIL_STEMS_B.flatMap((b) => TAIL_SUFFIXES.flatMap(([male, female]) => [`${a}${b}${male}`, `${a}${b}${female}`])),
  )
  const rest = 10_000 - frequent.length
  return [...frequent, ...Array.from({ length: rest }, (_, i) => cycle(tail, i))]
}

const percentile = (sorted: readonly number[], p: number): number =>
  sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)] ?? Number.NaN

const stats = (samples: readonly number[]) => {
  const sorted = [...samples].sort((a, b) => a - b)
  return { n: sorted.length, p50: percentile(sorted, 50), p95: percentile(sorted, 95), max: sorted.at(-1) ?? NaN }
}

const ms = (value: number) => `${value.toFixed(1)} ms`

interface PlanNode {
  'Node Type': string
  'Relation Name'?: string
  'Index Name'?: string
  'Index Cond'?: string
  Plans?: PlanNode[]
}

const flatten = (node: PlanNode): PlanNode[] => [node, ...(node.Plans ?? []).flatMap(flatten)]

/**
 * NFR-1 on real PostgreSQL (customers design §5.3): 50 000 customers at jih and 150 000 at the three other centres,
 * 150 000 jih bookings over the last 120 days and the next 14, generated by SQL with a fixed seed; then the timed
 * search over a fixed query mix, the list pages (review M3), and the plan of the name branch as `bts_customer_search`.
 * Runs only under `npm run test:e2e:pg`.
 */
describe('Customer search performance (NFR-1)', () => {
  if (!readPgSmokeRun()) throw new Error('test/pg/ runs only under `npm run test:e2e:pg`.')

  let app: INestApplication
  let db: ExtendedPrismaClient
  const samples = new Map<string, number[]>()
  let mix: [string, string][] = []

  /** The owner (a superuser on the dev cluster) in one long transaction with a centre set and a fixed random seed. */
  const bulk = <T>(centreId: string, fn: (tx: OwnerTx) => Promise<T>) =>
    db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.centre_id', ${centreId}, true)`
      await tx.$executeRaw`SELECT setseed(0.42)`
      return fn(tx)
    }, BULK_TX)

  const generateProfiles = (centreId: string, phoneBlock: string, surnames: string[]) =>
    bulk(centreId, async (tx) => {
      await tx.$executeRaw`
        CREATE TEMP TABLE vol ON COMMIT DROP AS
        SELECT g AS n, gen_random_uuid() AS id, s.last_name, random() AS r_phone, random() AS r_email,
          CASE WHEN right(s.last_name, 1) = 'á'
            THEN (${expand(FEMALE_NAMES)}::text[])[1 + floor(random() * ${expand(FEMALE_NAMES).length}::int)::int]
            ELSE (${expand(MALE_NAMES)}::text[])[1 + floor(random() * ${expand(MALE_NAMES).length}::int)::int]
          END AS first_name
        FROM generate_series(1, ${PROFILES_PER_CENTRE}::int) g
        CROSS JOIN LATERAL (
          SELECT (${surnames}::text[])[1 + floor(random() * ${surnames.length}::int + g * 0)::int] AS last_name
        ) s`
      await tx.$executeRaw`
        INSERT INTO customer_profile (id, centre_id, language, phone_e164, phone_raw, email_normalized, updated_at)
        SELECT id, ${centreId}::uuid, 'cs',
          CASE WHEN r_phone < 0.95 THEN ${phoneBlock} || lpad(n::text, 6, '0') END,
          CASE WHEN r_phone < 0.95 THEN ${phoneBlock} || lpad(n::text, 6, '0') END,
          CASE WHEN r_email < 0.6
            THEN app_search_fold(first_name) || '.' || app_search_fold(last_name) || '.' || n || '@example.invalid' END,
          now()
        FROM vol`
      await tx.$executeRaw`
        INSERT INTO customer_person (id, centre_id, customer_profile_id, relation, first_name, last_name, updated_at)
        SELECT gen_random_uuid(), ${centreId}::uuid, id, 'self', first_name, last_name, now() FROM vol`
    })

  const generateJihBookings = () =>
    bulk(jih, async (tx) => {
      await tx.$executeRaw`
        CREATE TEMP TABLE jp ON COMMIT DROP AS
        SELECT row_number() OVER (ORDER BY p.id) AS n, p.id AS profile_id, gen_random_uuid() AS order_id
        FROM customer_profile p WHERE p.centre_id = ${jih}::uuid`
      await tx.$executeRaw`
        CREATE TEMP TABLE jr ON COMMIT DROP AS
        SELECT row_number() OVER (ORDER BY r.resource_id) AS n, r.resource_id, r.activity_id
        FROM (SELECT DISTINCT ON (ra.resource_id) ra.resource_id, ra.activity_id FROM catalogue_resource_activity ra
          WHERE ra.centre_id = ${jih}::uuid ORDER BY ra.resource_id, ra.activity_id) r`
      await tx.$executeRaw`
        INSERT INTO sales_order (id, centre_id, customer_profile_id, currency, updated_at)
        SELECT order_id, ${jih}::uuid, profile_id, 'CZK', now() FROM jp`
      const [policyRow] = await tx.$queryRaw<{ policy: string }[]>`
        SELECT id AS policy FROM booking_cancellation_policy WHERE centre_id = ${jih}::uuid AND archived_at IS NULL LIMIT 1`
      const [pairsRow] = await tx.$queryRaw<{ pairs: number }[]>`SELECT count(*)::int AS pairs FROM jr`
      if (!policyRow || !pairsRow?.pairs) throw new Error('jih lacks a cancellation policy or a resource.')
      const { policy } = policyRow
      const { pairs } = pairsRow
      // Past: imported history (the exclusion constraint ignores it), started within the last 120 days.
      await tx.$executeRaw`
        INSERT INTO booking (id, centre_id, resource_id, activity_id, order_id, booker_profile_id, cancellation_policy_id,
          status, source, origin, starts_at, ends_at, qr_token, updated_at)
        SELECT gen_random_uuid(), ${jih}::uuid, r.resource_id, r.activity_id, p.order_id, p.profile_id, ${policy}::uuid,
          'completed', 'desk', 'imported_history', x.starts_at, x.starts_at + interval '1 hour',
          substr(md5('past' || g) || md5('qr' || g), 1, 43), now()
        FROM generate_series(1, ${PAST_BOOKINGS}::int) g
        CROSS JOIN LATERAL (SELECT date_trunc('minute', now() - random() * interval '120 days') AS starts_at,
          1 + floor(random() * ${PROFILES_PER_CENTRE}::int + g * 0)::int AS pn) x
        JOIN jp p ON p.n = x.pn
        JOIN jr r ON r.n = 1 + g % ${pairs}::int`
      // Upcoming: native and confirmed, one-minute slots per resource so the exclusion constraint holds, next 14 days.
      await tx.$executeRaw`
        INSERT INTO booking (id, centre_id, resource_id, activity_id, order_id, booker_profile_id, cancellation_policy_id,
          status, source, origin, starts_at, ends_at, qr_token, updated_at)
        SELECT gen_random_uuid(), ${jih}::uuid, r.resource_id, r.activity_id, p.order_id, p.profile_id, ${policy}::uuid,
          'confirmed_unpaid', 'online', 'native', x.starts_at, x.starts_at + interval '1 minute',
          substr(md5('next' || g) || md5('qr' || g), 1, 43), now()
        FROM generate_series(0, ${UPCOMING_BOOKINGS - 1}::int) g
        CROSS JOIN LATERAL (
          SELECT date_trunc('minute', now()) + interval '1 minute'
            * (1 + (g / ${pairs}::int) * floor(14 * 1440 * ${pairs}::int / ${UPCOMING_BOOKINGS}::numeric)) AS starts_at,
            1 + floor(random() * ${PROFILES_PER_CENTRE}::int + g * 0)::int AS pn) x
        JOIN jp p ON p.n = x.pn
        JOIN jr r ON r.n = 1 + g % ${pairs}::int`
    })

  beforeAll(async () => {
    ;({ app, db } = await createCustomerTestApp())
    await seedCatalogue(db)
    const surnames = surnameSlots()
    const started = performance.now()
    for (const [centreId, block] of [
      [jih, '+420790'],
      [sever, '+421790'],
      [skript, '+420791'],
      [zapad, '+420792'],
    ] as const) {
      await generateProfiles(centreId, block, surnames)
    }
    await generateJihBookings()
    await db.$executeRawUnsafe('ANALYZE')
    process.stdout.write(`\n  volume generated and analysed in ${ms(performance.now() - started)}\n`)

    // Real values for the identifier classes, read back from the volume.
    const [phone] = await db.$queryRaw<{ phone: string; number: string; email: string; first: string; last: string }[]>`
      SELECT p.phone_e164 AS phone, p.customer_number AS number, p.email_normalized AS email,
        s.first_name AS first, s.last_name AS last
      FROM customer_profile p JOIN customer_person s ON s.customer_profile_id = p.id
      WHERE p.centre_id = ${jih}::uuid AND p.phone_raw LIKE '+42079001234%' AND p.email_normalized IS NOT NULL
      ORDER BY p.phone_raw LIMIT 1`
    const [qr] = await db.$queryRaw<{ token: string }[]>`
      SELECT qr_token AS token FROM booking WHERE centre_id = ${jih}::uuid AND origin = 'native' LIMIT 1`
    if (!phone || !qr) throw new Error('The generated volume lacks the probe rows.')
    const national = phone.phone.slice(4)
    mix = [
      ['prefix-2', 'no'],
      ['prefix-2', 'sv'],
      ['prefix-2', 'ja'],
      ['prefix-2', 'dv'],
      ['fragment-3', 'nov'],
      ['fragment-3', 'ova'],
      ['fragment-3', 'ská'],
      ['fragment-3', 'ček'],
      ['full-name', `${phone.first} ${phone.last}`],
      ['full-name', 'Jana Nováková'],
      ['full-name-folded', 'jana novakova'],
      ['full-name-folded', 'jiri dvorak'],
      ['multi-token', 'petr no'],
      ['multi-token', 'nováková 790'],
      ['multi-token', 'ja sv 01'],
      ['phone-fragment', '790 012'],
      ['phone-fragment', '12345'],
      ['phone-full', phone.phone],
      ['phone-full', `${national.slice(0, 3)} ${national.slice(3, 6)} ${national.slice(6)}`],
      ['email-fragment', phone.email.slice(0, 12)],
      ['email-fragment', `${phone.email.split('@')[0]?.slice(-6) ?? ''}@exam`],
      ['customer-number', phone.number],
      ['customer-number', `00${phone.number}`],
      ['qr', qr.token],
      ['no-match', 'xqzw'],
      ['no-match', 'Zzyzx Qwerty'],
      ['no-match', '999 888 777'],
      ['no-match', 'nobody@nowhere.cz'],
      ['fragment-3', 'kov'],
      ['prefix-2', 'ma'],
    ]
  }, 900_000)

  afterAll(async () => {
    await app.close()
  })

  const timed = async (url: string, body: object): Promise<{ ms: number; body: { total: number } }> => {
    const start = performance.now()
    const res = await request(app.getHttpServer()).post(url).set(getAuthHeader('test-reception')).send(body).expect(200)
    return { ms: performance.now() - start, body: res.body as { total: number } }
  }

  it('generated the volume: 50 000 at jih, 150 000 elsewhere, 150 000 jih bookings', async () => {
    const counts = await db.$queryRaw<{ centre_id: string; profiles: number }[]>`
      SELECT centre_id::text, count(*)::int AS profiles FROM customer_profile GROUP BY centre_id`
    const profiles = Object.fromEntries(counts.map((row) => [row.centre_id, row.profiles]))
    for (const centreId of [jih, sever, skript, zapad]) {
      expect(profiles[centreId]).toBeGreaterThanOrEqual(PROFILES_PER_CENTRE)
    }
    expect(await db.booking.count({ where: { centreId: jih } })).toBeGreaterThanOrEqual(
      PAST_BOOKINGS + UPCOMING_BOOKINGS,
    )
  })

  it(`answers POST /customers/search with p95 < ${String(BUDGET_MS)} ms over the fixed query mix`, async () => {
    for (let i = 0; i < WARM_UP; i += 1) {
      const [, q] = cycle(mix, i)
      await timed(SEARCH, { q })
    }
    const totals = new Map<string, number>()
    for (let i = 0; i < SEARCHES; i += 1) {
      const [kind, q] = cycle(mix, i)
      const { ms: elapsed, body } = await timed(SEARCH, { q })
      samples.set(kind, [...(samples.get(kind) ?? []), elapsed])
      totals.set(q, body.total)
    }
    const lines = [...samples.entries()].map(([kind, values]) => {
      const s = stats(values)
      return `    ${kind.padEnd(18)} n=${String(s.n).padStart(3)}  p50 ${ms(s.p50)}  p95 ${ms(s.p95)}  max ${ms(s.max)}`
    })
    const overall = stats([...samples.values()].flat())
    process.stdout.write(
      `\n  POST /customers/search, ${String(SEARCHES)} requests at 50 000 customers:\n${lines.join('\n')}\n` +
        `    overall            n=${String(overall.n)}  p50 ${ms(overall.p50)}  p95 ${ms(overall.p95)}  max ${ms(overall.max)}\n` +
        `  totals: ${JSON.stringify(Object.fromEntries(totals))}\n`,
    )
    // The "common 3-character fragments" really are common.
    expect(totals.get('nov')).toBeGreaterThanOrEqual(1_000)
    expect(totals.get('ova')).toBeGreaterThanOrEqual(1_000)
    expect(totals.get('xqzw')).toBe(0)
    expect(overall.p95).toBeLessThan(BUDGET_MS)
  }, 600_000)

  it(`answers POST /customers/list with p95 < ${String(BUDGET_MS)} ms: pages and the total, no query (review M3)`, async () => {
    const live = await db.customerProfile.count({ where: { centreId: jih, mergedIntoId: null } })
    const pages = Math.ceil(live / 50)
    const plan = [0, 1, 2, 10, 100, Math.floor(pages / 2), pages - 1]
    const values: number[] = []
    for (let i = 0; i < LISTS; i += 1) {
      const pageNumber = cycle(plan, i)
      const { ms: elapsed, body } = await timed(LIST, { pageSize: 50, pageNumber })
      expect(body.total).toBeGreaterThanOrEqual(PROFILES_PER_CENTRE)
      values.push(elapsed)
    }
    const s = stats(values)
    process.stdout.write(
      `\n  POST /customers/list (no query, pageSize 50, pages ${plan.join(', ')}): n=${String(s.n)}  ` +
        `p50 ${ms(s.p50)}  p95 ${ms(s.p95)}  max ${ms(s.max)}\n`,
    )
    expect(s.p95).toBeLessThan(BUDGET_MS)
  }, 300_000)

  it(`pages POST /customers/list with a search at p95 < ${String(BUDGET_MS)} ms: first, deep and last pages`, async () => {
    const queries = ['no', 'ja', 'nov', 'ova', 'jana novakova', 'petr no', '790 012']
    const plan: { q: string; pageNumber: number }[] = []
    for (const q of queries) {
      const { body } = await timed(LIST, { q, pageSize: 50, pageNumber: 0 })
      const pages = Math.ceil(body.total / 50)
      for (const pageNumber of new Set([0, 1, Math.floor(pages / 2), Math.max(pages - 1, 0)]))
        plan.push({ q, pageNumber })
    }
    const values: number[] = []
    const byQuery = new Map<string, number[]>()
    for (let i = 0; i < LISTS * 2; i += 1) {
      const step = cycle(plan, i)
      const { ms: elapsed } = await timed(LIST, { ...step, pageSize: 50 })
      values.push(elapsed)
      byQuery.set(step.q, [...(byQuery.get(step.q) ?? []), elapsed])
    }
    const s = stats(values)
    const lines = [...byQuery.entries()].map(([q, list]) => {
      const row = stats(list)
      return `    ${q.padEnd(14)} n=${String(row.n).padStart(3)}  p50 ${ms(row.p50)}  p95 ${ms(row.p95)}  max ${ms(row.max)}`
    })
    process.stdout.write(
      `\n  POST /customers/list (search, pageSize 50, first, deep and last pages): n=${String(s.n)}  ` +
        `p50 ${ms(s.p50)}  p95 ${ms(s.p95)}  max ${ms(s.max)}\n${lines.join('\n')}\n`,
    )
    expect(s.p95).toBeLessThan(BUDGET_MS)
  }, 300_000)

  it('answers a page past the end of a search with the total, at the same budget', async () => {
    const values: number[] = []
    for (let i = 0; i < 20; i += 1) {
      const { ms: elapsed, body } = await timed(LIST, { q: 'nov', pageSize: 50, pageNumber: 5_000 })
      expect(body.total).toBeGreaterThan(0)
      values.push(elapsed)
    }
    const s = stats(values)
    process.stdout.write(
      `\n  POST /customers/list (search, past the end): n=${String(s.n)}  p50 ${ms(s.p50)}  p95 ${ms(s.p95)}\n`,
    )
    expect(s.p95).toBeLessThan(BUDGET_MS)
  }, 120_000)

  it('serves the name branch from customer_person_search_trgm with the LIKE as its index condition', async () => {
    const plan = await db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.centre_id', ${jih}, true)`
      await tx.$executeRawUnsafe('SET LOCAL ROLE bts_customer_search')
      // The function's body is planned generically (PostgreSQL < 18): force the same for the probe.
      await tx.$executeRawUnsafe('SET LOCAL plan_cache_mode = force_generic_plan')
      await tx.$executeRawUnsafe(`
        PREPARE name_branch(text) AS
        SELECT s.customer_profile_id FROM customer_person s
        WHERE s.centre_id = NULLIF(current_setting('app.centre_id', true), '')::uuid AND s.relation = 'self'
          AND s.search_name LIKE '%' || app_search_fold($1) || '%'`)
      const [row] = await tx.$queryRawUnsafe<{ 'QUERY PLAN': [{ Plan: PlanNode }] }[]>(
        `EXPLAIN (FORMAT JSON) EXECUTE name_branch('nov')`,
      )
      await tx.$executeRawUnsafe('DEALLOCATE name_branch')
      if (!row) throw new Error('EXPLAIN returned nothing.')
      return row['QUERY PLAN'][0].Plan
    })
    const nodes = flatten(plan)
    process.stdout.write(
      `\n  name branch plan: ${nodes.map((node) => `${node['Node Type']}${node['Index Name'] ? ` ${node['Index Name']}` : ''}`).join(' > ')}\n`,
    )
    const trigram = nodes.find((node) => node['Index Name'] === 'customer_person_search_trgm')
    expect(trigram?.['Index Cond']).toMatch(/~~/)
    expect(
      nodes.filter((node) => node['Node Type'] === 'Seq Scan' && node['Relation Name'] === 'customer_person'),
    ).toEqual([])
  })
})
