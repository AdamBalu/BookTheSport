import { CentreStatus, Currency, Language } from '../../generated/prisma'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { CentreModuleColumns } from '../../src/tenancy/centre-modules'

/** Fixed ids, so the seed is idempotent and tests and the web can address the centres directly. */
export const CENTRE_IDS = {
  jih: 'a1b2c3d4-0000-4000-8000-000000000001',
  sever: 'a1b2c3d4-0000-4000-8000-000000000002',
  skript: 'a1b2c3d4-0000-4000-8000-000000000003',
  zapad: 'a1b2c3d4-0000-4000-8000-000000000004',
  vychod: 'a1b2c3d4-0000-4000-8000-000000000005',
  stena: 'a1b2c3d4-0000-4000-8000-000000000006',
} as const

/** Allowlist, not a production denylist: an unset, mistyped or new ENV never seeds demo data. */
const SEED_ENVS: readonly string[] = ['development', 'test', 'local']

/** What every seeded centre has, and a rerun writes back (centre modules design §13); `stena` alone turns some off. */
const ALL_MODULES: CentreModuleColumns = {
  moduleReservations: true,
  modulePasses: true,
  moduleVouchers: true,
  moduleCredit: true,
  moduleOnlinePayments: true,
  moduleStudentStatus: true,
  moduleBenefitCards: true,
  moduleCheckIn: true,
}

interface CentreSeed {
  id: string
  slug: string
  name: string
  currency: Currency
  defaultLanguage: Language
  timezone: string
  customDomain: string | null
  /** suspendedAt is set iff the centre is suspended (CHECK centre_suspension_consistent). */
  status: CentreStatus
  suspendedAt: Date | null
  brand: { accentColor: string; secondaryColor: string; tertiaryColor: string | null }
  modules?: Partial<CentreModuleColumns>
}

const CENTRES: readonly CentreSeed[] = [
  {
    id: CENTRE_IDS.jih,
    slug: 'jih',
    name: 'Sportcentrum Jih',
    currency: Currency.CZK,
    defaultLanguage: Language.cs,
    timezone: 'Europe/Prague',
    customDomain: 'sportcentrum-jih.test',
    status: CentreStatus.active,
    suspendedAt: null,
    brand: { accentColor: '#0F7C6E', secondaryColor: '#F2C14E', tertiaryColor: null },
  },
  {
    id: CENTRE_IDS.sever,
    slug: 'sever',
    name: 'Sportcentrum Sever',
    currency: Currency.EUR,
    defaultLanguage: Language.en,
    timezone: 'Europe/Bratislava',
    customDomain: null,
    status: CentreStatus.active,
    suspendedAt: null,
    brand: { accentColor: '#F5D547', secondaryColor: '#1D4ED8', tertiaryColor: null },
  },
  {
    // XC-19: a centre name that must always render as text.
    id: CENTRE_IDS.skript,
    slug: 'skript',
    name: 'Sportcentrum <script>alert(1)</script>',
    currency: Currency.CZK,
    defaultLanguage: Language.cs,
    timezone: 'Europe/Prague',
    customDomain: null,
    status: CentreStatus.active,
    suspendedAt: null,
    brand: { accentColor: '#6D28D9', secondaryColor: '#14202B', tertiaryColor: null },
  },
  {
    // PLT-2: a suspended centre, so the suspended view and the platform list have a row to show.
    id: CENTRE_IDS.zapad,
    slug: 'zapad',
    name: 'Sportcentrum Západ',
    currency: Currency.CZK,
    defaultLanguage: Language.cs,
    timezone: 'Europe/Prague',
    customDomain: null,
    status: CentreStatus.suspended,
    suspendedAt: new Date('2026-10-01T08:00:00.000Z'),
    brand: { accentColor: '#B4532A', secondaryColor: '#1F2933', tertiaryColor: null },
  },
  {
    // Sport presets design §13: no racket sport, so the loader's dots, the generic icon and a named surface have a centre.
    id: CENTRE_IDS.vychod,
    slug: 'vychod',
    name: 'Bowling Východ',
    currency: Currency.CZK,
    defaultLanguage: Language.cs,
    timezone: 'Europe/Prague',
    customDomain: null,
    status: CentreStatus.active,
    suspendedAt: null,
    brand: { accentColor: '#1F5F8B', secondaryColor: '#F2A541', tertiaryColor: null },
  },
  {
    // Centre modules design §13: no reservations, so entry with no booking and every hidden section have a centre.
    id: CENTRE_IDS.stena,
    slug: 'stena',
    name: 'Boulder Stěna',
    currency: Currency.CZK,
    defaultLanguage: Language.cs,
    timezone: 'Europe/Prague',
    customDomain: null,
    status: CentreStatus.active,
    suspendedAt: null,
    brand: { accentColor: '#2F6F4F', secondaryColor: '#E0A030', tertiaryColor: null },
    modules: { moduleReservations: false, moduleVouchers: false, moduleCredit: false, moduleBenefitCards: false },
  },
]

/**
 * Idempotent demo centres (upsert by fixed id). Runs as the schema owner; the tenant rows are written inside a
 * transaction with `app.centre_id` set, because FORCE row level security applies to the owner too (ADR-0010).
 */
export async function seedCentres(client: ExtendedPrismaClient): Promise<void> {
  const env = process.env.ENV ?? ''
  if (!SEED_ENVS.includes(env)) {
    throw new Error(`The demo seed runs only with ENV in ${SEED_ENVS.join(', ')}; got '${env}'.`)
  }
  for (const { brand, modules, ...row } of CENTRES) {
    const centre = { ...row, ...ALL_MODULES, ...modules }
    await client.centre.upsert({ where: { id: centre.id }, create: centre, update: centre })
    await client.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.centre_id', ${centre.id}, true)`
      await tx.centreSite.upsert({
        where: { centreId: centre.id },
        create: { centreId: centre.id, ...brand },
        update: brand,
      })
    })
  }
}
