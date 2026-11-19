import {
  BookingPickMode,
  CourtSurface,
  GroupJoinRule,
  GroupValidityKind,
  RefundTarget,
  SportPreset,
} from '../../../generated/prisma'
import { activity } from '../../../src/platform/trials/sample/sample-catalogue'
import { desk } from '../../../src/platform/trials/sample/sample-customers'
import { PriceListSeed } from '../../../src/platform/trials/sample/sample-pricing'
import { voucherValues, writeProduct } from '../../../src/platform/trials/sample/sample-products'
import {
  czechHolidays,
  DEMO_PEOPLE,
  holidayRow,
  priceRow,
  series,
  SPORT_VAT_BP,
  week,
  WEEKDAYS,
  WEEKEND,
} from '../../../src/platform/trials/sample/sample-values'
import { Tx } from '../customers.seed'
import { testCustomerAt } from '../identities.seed'
import { NO_DETAILS } from '../site.seed'
import { DemoCentre, demoId } from './demo-centre'

/**
 * Centrum Viktoria, Vodařská 2, Brno-Komárov: https://www.centrumviktoria.cz/ (home, /badminton/, /squash/, /padel/,
 * /kontakt/, read 2026-11-04). Its badminton, squash, padel and table tennis with the published hours and prices; beach
 * volleyball, bowling and the rest of the site have no price on the pages read, so they are left out.
 */
const id = demoId(1)
const CENTRE = id(0, 1)

const A = { badminton: id(1, 1), squash: id(1, 2), padel: id(1, 3), stolniTenis: id(1, 4) }
const G = { studenti: id(4, 1) }

const INDOOR = { indoor: true, floodlights: false, season: null }
const courts = (first: number, count: number, activityId: string, surface: CourtSurface | null, label = 'Kurt') =>
  Array.from({ length: count }, (_, i) => ({
    id: id(2, first + i),
    name: `${label} ${String(i + 1)}`,
    activityIds: [activityId],
    surface,
    ...INDOOR,
  }))

const RESOURCES = [
  ...courts(1, 3, A.badminton, null),
  ...courts(11, 6, A.squash, CourtSurface.wood),
  ...courts(21, 3, A.padel, CourtSurface.artificial_grass),
  ...courts(31, 2, A.stolniTenis, null, 'Stůl'),
]

const students = (amount: number) => ({ groupId: G.studenti, amount })

/** Weekdays 7–15 and 15–22, weekends 8–22; holidays at the weekend price (assumed), with the "Studenti a VŠ liga" column. */
const threeBands = (
  base: Pick<PriceListSeed, 'id' | 'activityId' | 'name' | 'validFrom' | 'validTo'>,
  [day, evening, weekend]: [number, number, number],
  [dayStudents, eveningStudents, weekendStudents]: [number, number, number],
): PriceListSeed => {
  const weekendRow = priceRow(WEEKEND, [8, 22], weekend, students(weekendStudents))
  return {
    ...base,
    vatRateBp: SPORT_VAT_BP,
    surfaceFilter: null,
    indoorFilter: null,
    surcharges: [],
    rows: [
      priceRow(WEEKDAYS, [7, 15], day, students(dayStudents)),
      priceRow(WEEKDAYS, [15, 22], evening, students(eveningStudents)),
      weekendRow,
      holidayRow(weekendRow),
    ],
  }
}

/** List numbers 901–905: `seedPriceList` names a row by its list's last digits, and the dev seed's lists end below 200. */
const PRICE_LISTS: PriceListSeed[] = [
  threeBands(
    { id: id(3, 901), activityId: A.badminton, name: 'Badminton', validFrom: '2026-09-01', validTo: null },
    [300, 400, 400],
    [250, 400, 400],
  ),
  threeBands(
    { id: id(3, 902), activityId: A.squash, name: 'Squash', validFrom: '2026-09-01', validTo: null },
    [270, 370, 320],
    [220, 370, 270],
  ),
  // "Stolní tenis: viz ceník squash, sloupec Studenti": the squash students' prices for everyone.
  threeBands(
    { id: id(3, 903), activityId: A.stolniTenis, name: 'Stolní tenis', validFrom: '2026-09-01', validTo: null },
    [220, 370, 270],
    [220, 370, 270],
  ),
  threeBands(
    { id: id(3, 904), activityId: A.padel, name: 'Padel zima 2026/27', validFrom: '2026-11-01', validTo: '2027-03-31' },
    [700, 800, 800],
    [600, 800, 800],
  ),
  threeBands(
    { id: id(3, 905), activityId: A.padel, name: 'Padel léto 2027', validFrom: '2027-04-01', validTo: '2027-10-31' },
    [500, 600, 600],
    [450, 600, 600],
  ),
]

const DESK = DEMO_PEOPLE.map((name, n) => desk(id(6, n + 1), name, `+4206047102${String(n)}`))
const CUSTOMER = id(6, 0)

async function seedProducts(tx: Tx): Promise<void> {
  // The site announces gift vouchers without amounts: 500 and 1 000 Kč are assumed.
  await writeProduct(tx, CENTRE, id(7, 1), voucherValues('Dárkový poukaz 500 Kč', 50_000))
  await writeProduct(tx, CENTRE, id(7, 2), voucherValues('Dárkový poukaz 1 000 Kč', 100_000))
}

export const VICTORIA: DemoCentre = {
  id: CENTRE,
  slug: 'victoria',
  name: 'Centrum Viktoria',
  // The site's header orange and its charcoal.
  brand: { accentColor: '#CA541C', secondaryColor: '#363136', tertiaryColor: null },
  modules: {
    moduleReservations: true,
    modulePasses: false,
    moduleVouchers: true,
    moduleCredit: true,
    moduleOnlinePayments: true,
    moduleStudentStatus: true,
    moduleBenefitCards: true,
    moduleCheckIn: true,
  },
  site: {
    centreId: CENTRE,
    fontPairKey: 'manrope',
    logo: { id: id(8, 1), asset: 'victoria-logo.svg' },
    photos: [],
    details: {
      ...NO_DETAILS,
      tagline: 'Badminton, squash a padel v Brně-Komárově',
      description:
        'Víceúčelový sportovní areál u Svratky, kousek od centra Brna. Tři klimatizované kurty na badminton, šest na squash, tři kryté kurty na padel a stolní tenis. Parkování hned u areálu.',
      addressStreet: 'Vodařská 232/2',
      addressPostalCode: '619 00',
      addressCity: 'Brno',
      addressNote: 'parkování u areálu',
      latitude: 49.1762758,
      longitude: 16.6166149,
      contactPhoneE164: '+420776282575',
      contactEmail: 'recepce@centrumviktoria.cz',
      rulesText: [
        'Před hrou se vždy ohlaste na recepci.',
        'Na kurty jen v sálové obuvi, která nebarví.',
        'Vratná záloha za klíček od šatny je 100 Kč.',
      ].join('\n\n'),
    },
  },
  catalogue: {
    centreId: CENTRE,
    activities: [
      activity(
        A.badminton,
        'Badminton',
        [30, 60, 120],
        [60, 90, 120],
        BookingPickMode.time_slots,
        SportPreset.badminton,
      ),
      activity(A.squash, 'Squash', [30, 30, 120], [30, 60, 90, 120], BookingPickMode.calendar, SportPreset.squash),
      activity(A.padel, 'Padel', [30, 60, 120], [60, 90, 120], BookingPickMode.time_slots, SportPreset.padel),
      activity(
        A.stolniTenis,
        'Stolní tenis',
        [30, 60, 120],
        [60, 120],
        BookingPickMode.calendar,
        SportPreset.table_tennis,
      ),
    ],
    resources: RESOURCES,
    addOns: [
      { id: id(3, 101), activityId: A.badminton, name: 'Zapůjčení rakety', priceMinor: 5_000 },
      { id: id(3, 102), activityId: A.badminton, name: 'Míček', priceMinor: 2_000 },
      { id: id(3, 103), activityId: A.squash, name: 'Zapůjčení rakety', priceMinor: 5_000 },
      { id: id(3, 104), activityId: A.squash, name: 'Míček', priceMinor: 2_000 },
      { id: id(3, 105), activityId: A.padel, name: 'Zapůjčení rakety', priceMinor: 5_000 },
      { id: id(3, 106), activityId: A.padel, name: 'Míče', priceMinor: 5_000 },
    ],
    scheduleId: id(5, 0),
    week: week([7, 22], [8, 22]),
    // "Státní svátky 8:00–20:00. Vánoce, Nový rok a Velikonoce je zavřeno."
    holidays: czechHolidays(id, { from: 8, to: 20 }, true),
    closure: null,
  },
  groups: [
    {
      id: G.studenti,
      name: 'Studenti a VŠ liga',
      joinRule: GroupJoinRule.desk_verified,
      validityKind: GroupValidityKind.document,
    },
  ],
  priceLists: PRICE_LISTS,
  // "MultiSport hradí 1 karta půl hodiny hracího času" (badminton and squash pages).
  multiSport: [
    { activityId: A.badminton, minutesPerCard: 30 },
    { activityId: A.squash, minutesPerCard: 30 },
  ],
  refundTarget: RefundTarget.credit,
  company: {
    legalName: 'CENTRUM VIKTORIA s.r.o.',
    ico: '27731677',
    dic: 'CZ27731677',
    addressLines: ['Vodařská 232/2', '619 00 Brno'],
    vatPayer: true,
  },
  series: series('VIK'),
  gatewayAccountId: id(8, 2),
  customer: testCustomerAt(CUSTOMER, CENTRE),
  deskProfiles: DESK,
  products: seedProducts,
  bookings: {
    id,
    courts: RESOURCES.map((r) => ({
      activityId: r.activityIds[0] ?? A.badminton,
      resourceId: r.id,
      minutes: 60,
    })),
    profileIds: DESK.map((p) => p.id),
    customerProfileId: CUSTOMER,
  },
  // /padel, "REZERVAČNÍ SYSTÉM" (read 2026-11-04): two bookings not cancelled at least 24 h ahead, then a booking only
  // with a 1 500 Kč deposit; the deposit is valid a year from the last visit, so the strikes count over 365 days. Its
  // "STORNOVÁNÍ REZERVACÍ": 25 % under 24 h, 50 % under 12 h, 75 % under 6 h, 100 % not cancelled. A cancellation with a
  // fee is the strike (BKG-7). The top-up amounts are the demo's own: 350 Kč is the site's minimum deposit online.
  rules: {
    settings: {
      lateCancelLimitCount: 2,
      lateCancelPeriodDays: 365,
      lateCancelDepositMinor: 150_000,
      creditTopUpPresetsMinor: [35_000, 100_000, 150_000],
      creditCustomAmountAllowed: true,
      creditCustomMinMinor: 10_000,
      creditCustomMaxMinor: 2_000_000,
    },
    tiers: {
      fees: [
        { hours: 24, percent: 25 },
        { hours: 12, percent: 50 },
        { hours: 6, percent: 75 },
      ],
      noShowPercent: 100,
    },
  },
}
