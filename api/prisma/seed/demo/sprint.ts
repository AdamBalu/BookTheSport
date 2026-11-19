import {
  BookingPickMode,
  CourtSurface,
  GroupJoinRule,
  GroupValidityKind,
  RefundTarget,
  SportPreset,
  TopUpRuleMode,
} from '../../../generated/prisma'
import { activity } from '../../../src/platform/trials/sample/sample-catalogue'
import { desk } from '../../../src/platform/trials/sample/sample-customers'
import { PriceListSeed, RowSeed } from '../../../src/platform/trials/sample/sample-pricing'
import {
  czechHolidays,
  DEMO_PEOPLE,
  EVERY_DAY,
  holidayRow,
  priceRow,
  series,
  SPORT_VAT_BP,
  week,
  WEEKDAYS,
  WEEKEND,
} from '../../../src/platform/trials/sample/sample-values'
import { testCustomerAt } from '../identities.seed'
import { NO_DETAILS } from '../site.seed'
import { DemoCentre, demoId } from './demo-centre'

/**
 * Tenisová a badmintonová hala Sprint, Sportovní, Brno-Královo Pole: https://www.sprinttenis.cz/ (one page with the
 * halls, the outdoor courts and the price list, read 2026-11-04; the address from its map link). Six hall tennis
 * courts, six badminton courts and three outdoor courts in summer, at the published season prices.
 */
const id = demoId(2)
const CENTRE = id(0, 1)

const A = { tenis: id(1, 1), badminton: id(1, 2) }
const G = { studenti: id(4, 1) }

const INDOOR = { indoor: true, floodlights: false, season: null }
/** "1. 5. – 11. 10.": the outdoor season (MMDD). */
const OUTDOOR = { indoor: false, floodlights: true, season: { start: 501, end: 1011 } }

const RESOURCES = [
  // 4 courts on a carpet with granulate, 2 on a faster cast surface.
  ...[1, 2, 3, 4].map((n) => ({ id: id(2, n), name: `Kurt ${String(n)}`, surface: CourtSurface.carpet })),
  ...[5, 6].map((n) => ({ id: id(2, n), name: `Kurt ${String(n)}`, surface: CourtSurface.hard })),
].map((court) => ({ ...court, activityIds: [A.tenis], ...INDOOR }))

const OUTDOOR_COURTS = [
  { id: id(2, 7), name: 'Venkovní 1', surface: CourtSurface.clay },
  { id: id(2, 8), name: 'Venkovní 2', surface: CourtSurface.clay },
  { id: id(2, 9), name: 'Venkovní 3', surface: CourtSurface.artificial_grass },
].map((court) => ({ ...court, activityIds: [A.tenis], ...OUTDOOR }))

const BADMINTON_COURTS = [1, 2, 3, 4, 5, 6].map((n) => ({
  id: id(2, 10 + n),
  name: `Kurt ${String(n)}`,
  activityIds: [A.badminton],
  surface: CourtSurface.other,
  surfaceName: 'Graboflex',
  ...INDOOR,
}))

/** "Studentské slevy" of 20 %, or none (0 %). */
const student = (price: number, discount: boolean) => (discount ? { groupId: G.studenti, amount: price * 0.8 } : null)

type Band = [number[], [number, number], number, boolean]

/** Rows of [weekdays, hours, price, student discount]; "So, Ne, svátky" also on public holidays. */
const list = (
  base: Pick<PriceListSeed, 'id' | 'activityId' | 'name' | 'validFrom' | 'validTo' | 'surfaceFilter' | 'indoorFilter'>,
  bands: Band[],
): PriceListSeed => {
  const rows: RowSeed[] = bands.map(([days, hours, price, discount]) =>
    priceRow(days, hours, price, student(price, discount)),
  )
  const weekend = rows.filter((row) => row.weekdays.includes(6))
  return { ...base, vatRateBp: SPORT_VAT_BP, surcharges: [], rows: [...rows, ...weekend.map(holidayRow)] }
}

/** List numbers 911–915: `seedPriceList` names a row by its list's last digits, and the dev seed's lists end below 200. */
const PRICE_LISTS: PriceListSeed[] = [
  list(
    {
      id: id(3, 911),
      activityId: A.tenis,
      name: 'Tenis hala léto 2026',
      validFrom: '2026-05-01',
      validTo: '2026-10-11',
      surfaceFilter: null,
      indoorFilter: true,
    },
    [[EVERY_DAY, [7, 22], 380, true]],
  ),
  list(
    {
      id: id(3, 912),
      activityId: A.tenis,
      name: 'Tenis hala zima 2026/27',
      validFrom: '2026-10-12',
      validTo: '2027-04-30',
      surfaceFilter: null,
      indoorFilter: true,
    },
    [
      [WEEKDAYS, [7, 15], 550, true],
      [WEEKDAYS, [15, 21], 750, false],
      [WEEKDAYS, [21, 22], 550, true],
      [WEEKEND, [7, 22], 550, true],
    ],
  ),
  list(
    {
      id: id(3, 913),
      activityId: A.tenis,
      name: 'Antuka léto 2026',
      validFrom: '2026-05-01',
      validTo: '2026-10-11',
      surfaceFilter: CourtSurface.clay,
      indoorFilter: false,
    },
    [
      [WEEKDAYS, [7, 13], 200, true],
      [WEEKDAYS, [13, 22], 250, false],
      [WEEKEND, [7, 13], 200, true],
      [WEEKEND, [13, 22], 250, true],
    ],
  ),
  list(
    {
      id: id(3, 914),
      activityId: A.tenis,
      name: 'Umělá tráva léto 2026',
      validFrom: '2026-05-01',
      validTo: '2026-10-11',
      surfaceFilter: CourtSurface.artificial_grass,
      indoorFilter: false,
    },
    [
      [WEEKDAYS, [7, 13], 160, true],
      [WEEKDAYS, [13, 22], 220, false],
      [WEEKEND, [7, 13], 160, true],
      [WEEKEND, [13, 22], 220, true],
    ],
  ),
  list(
    {
      id: id(3, 915),
      activityId: A.badminton,
      name: 'Badminton celoročně',
      validFrom: '2026-01-01',
      validTo: null,
      surfaceFilter: null,
      indoorFilter: null,
    },
    [
      [WEEKDAYS, [7, 15], 280, true],
      [WEEKDAYS, [15, 21], 380, false],
      [WEEKDAYS, [21, 22], 380, true],
      [WEEKEND, [7, 22], 380, true],
    ],
  ),
]

const DESK = DEMO_PEOPLE.map((name, n) => desk(id(6, n + 1), name, `+4206047202${String(n)}`))
const CUSTOMER = id(6, 0)

export const SPRINT: DemoCentre = {
  id: CENTRE,
  slug: 'sprint',
  name: 'Tenisová a badmintonová hala Sprint',
  // The site's green and its tennis-ball yellow.
  brand: { accentColor: '#006633', secondaryColor: '#FFBC30', tertiaryColor: null },
  modules: {
    moduleReservations: true,
    modulePasses: false,
    moduleVouchers: false,
    moduleCredit: true,
    moduleOnlinePayments: true,
    moduleStudentStatus: true,
    moduleBenefitCards: false,
    moduleCheckIn: true,
  },
  site: {
    centreId: CENTRE,
    fontPairKey: 'outfit_inter',
    logo: { id: id(8, 1), asset: 'sprint-logo.png' },
    photos: [],
    details: {
      ...NO_DETAILS,
      tagline: 'Tenis a badminton v Brně-Králově Poli',
      description:
        'Krytá hala se šesti tenisovými kurty a šesti badmintonovými kurty, v létě tři venkovní kurty. Šatny se sprchami, bar a parkování přímo u haly.',
      addressStreet: 'Sportovní',
      addressPostalCode: '613 00',
      addressCity: 'Brno',
      addressNote: 'parkování u haly',
      latitude: 49.2139816,
      longitude: 16.610551,
      contactPhoneE164: '+420734686257',
      contactEmail: 'recepce@sprinttenis.cz',
      rulesText: [
        'Studentskou slevu uplatníte po předložení platného studentského průkazu na recepci.',
        'Studentské slevy neplatí pro dlouhodobé pravidelné rezervace.',
      ].join('\n\n'),
    },
  },
  catalogue: {
    centreId: CENTRE,
    activities: [
      activity(A.tenis, 'Tenis', [60, 60, 120], [60, 120], BookingPickMode.calendar, SportPreset.tennis),
      activity(A.badminton, 'Badminton', [60, 60, 120], [60, 120], BookingPickMode.time_slots, SportPreset.badminton),
    ],
    resources: [...RESOURCES, ...OUTDOOR_COURTS, ...BADMINTON_COURTS],
    addOns: [],
    scheduleId: id(5, 0),
    week: week([7, 22], [7, 22]),
    // "Po–Ne 7–22"; the site says nothing of holidays: the same hours are assumed.
    holidays: czechHolidays(id, { from: 7, to: 22 }, false),
    closure: null,
  },
  groups: [
    {
      id: G.studenti,
      name: 'Studenti',
      joinRule: GroupJoinRule.desk_verified,
      validityKind: GroupValidityKind.document,
    },
  ],
  priceLists: PRICE_LISTS,
  multiSport: [],
  refundTarget: RefundTarget.credit,
  // The site links its operator; its IČO from the firmy.cz listing, name and seat from ARES (both public).
  company: {
    legalName: 'IMOS facility, a.s.',
    ico: '26907453',
    dic: 'CZ26907453',
    addressLines: ['Gajdošova 4392/7', '615 00 Brno'],
    vatPayer: true,
  },
  series: series('SPR'),
  gatewayAccountId: id(8, 2),
  customer: testCustomerAt(CUSTOMER, CENTRE),
  deskProfiles: DESK,
  bookings: {
    id,
    courts: [...RESOURCES, ...BADMINTON_COURTS].map((r) => ({
      activityId: r.activityIds[0] ?? A.tenis,
      resourceId: r.id,
      minutes: 60,
    })),
    profileIds: DESK.map((p) => p.id),
    customerProfileId: CUSTOMER,
    // A new customer here, so the top-up rule asks before the first booking.
    ownBooking: false,
  },
  // "Nový klient: Minimální výše vloženého kreditu pro vytvoření rezervace musí být alespoň 600 Kč" (site, read
  // 2026-11-04): once, before the first booking. The top-up amounts are the demo's own: the site names none.
  rules: {
    settings: {
      topUpRuleMode: TopUpRuleMode.first_booking,
      topUpRuleMinor: 60_000,
      creditTopUpPresetsMinor: [60_000, 100_000, 200_000],
      creditCustomAmountAllowed: true,
      creditCustomMinMinor: 10_000,
      creditCustomMaxMinor: 2_000_000,
    },
  },
}
