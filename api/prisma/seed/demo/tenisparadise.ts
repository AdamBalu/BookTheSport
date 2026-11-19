import { BookingPickMode, CourtSurface, RefundTarget, SportPreset } from '../../../generated/prisma'
import { activity } from '../../../src/platform/trials/sample/sample-catalogue'
import { desk } from '../../../src/platform/trials/sample/sample-customers'
import { PriceListSeed, RowSeed } from '../../../src/platform/trials/sample/sample-pricing'
import { voucherValues, writeProduct } from '../../../src/platform/trials/sample/sample-products'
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
import { Tx } from '../customers.seed'
import { testCustomerAt } from '../identities.seed'
import { NO_DETAILS } from '../site.seed'
import { DemoCentre, demoId } from './demo-centre'

/**
 * Tenisový areál Tenis Paradise, Sportovní 2c, Brno-Ponava: https://www.tenisparadise.cz/ (home, /cz/cenik/, /cz/akce/,
 * /cz/kontakt/, /cz/zasady-ochrany-osobnich-udaju/, read 2026-11-09). Three tennis courts on artificial grass, under a
 * pressurised hall in winter, at the published summer and winter prices; gift certificates and MultiSport in winter.
 */
const id = demoId(6)
const CENTRE = id(0, 1)

const TENIS = id(1, 1)

/**
 * "3 kurty s umělým povrchem … umělý trávník zasypaný křemičitým pískem"; "Přetlaková hala je v provozu jen v zimních
 * měsících": the same three courts all year, outdoor, with the hall over them in winter. Floodlights assumed.
 */
const RESOURCES = [1, 2, 3].map((n) => ({
  id: id(2, n),
  name: `Kurt ${String(n)}`,
  activityIds: [TENIS],
  surface: CourtSurface.artificial_grass,
  indoor: false,
  floodlights: true,
  season: null,
}))

type Band = [number[], [number, number], number]

/** Rows of [weekdays, hours, price]; public holidays at the weekend price (assumed: the site says nothing of them). */
const list = (base: Pick<PriceListSeed, 'id' | 'name' | 'validFrom' | 'validTo'>, bands: Band[]): PriceListSeed => {
  const rows: RowSeed[] = bands.map(([days, hours, price]) => priceRow(days, hours, price))
  const weekend = rows.filter((row) => row.weekdays.includes(6))
  return {
    ...base,
    activityId: TENIS,
    vatRateBp: SPORT_VAT_BP,
    surfaceFilter: null,
    indoorFilter: null,
    surcharges: [],
    rows: [...rows, ...weekend.map(holidayRow)],
  }
}

/** "Ceník kurtů v letní sezóně 2026", "Pondělí–neděle". */
const SUMMER: Band[] = [
  [EVERY_DAY, [8, 13], 200],
  [EVERY_DAY, [13, 21], 230],
]

/** List numbers 941–943: `seedPriceList` names a row by its list's last digits, and the dev seed's lists end below 200. */
const PRICE_LISTS: PriceListSeed[] = [
  // The summer start is assumed (1. 5.); "Zimní sezóna začíná 1. 10. 2026" ends it.
  list({ id: id(3, 941), name: 'Tenis léto 2026', validFrom: '2026-05-01', validTo: '2026-09-30' }, SUMMER),
  // "Ceník kurtů v zimní sezóně 2026/2027"; its end (30. 4.) is assumed.
  list({ id: id(3, 942), name: 'Tenis zima 2026/27', validFrom: '2026-10-01', validTo: '2027-04-30' }, [
    [WEEKDAYS, [8, 13], 560],
    [WEEKDAYS, [13, 15], 580],
    [WEEKDAYS, [15, 21], 730],
    [WEEKEND, [8, 21], 560],
  ]),
  // Summer 2027 at the 2026 prices (assumed: not yet published), so the demo books on past April.
  list({ id: id(3, 943), name: 'Tenis léto 2027', validFrom: '2027-05-01', validTo: null }, SUMMER),
]

const DESK = DEMO_PEOPLE.map((name, n) => desk(id(6, n + 1), name, `+42060476020${String(n)}`))
const CUSTOMER = id(6, 0)

/** "Možnost zakoupit dárkové certifikáty v hodnotách 1.000,– Kč, 3.000,– Kč, 5.000,– Kč a 10.000,– Kč." */
const VOUCHERS: [string, number][] = [
  ['Dárkový certifikát 1 000 Kč', 100_000],
  ['Dárkový certifikát 3 000 Kč', 300_000],
  ['Dárkový certifikát 5 000 Kč', 500_000],
  ['Dárkový certifikát 10 000 Kč', 1_000_000],
]

async function seedProducts(tx: Tx): Promise<void> {
  for (const [n, [name, priceMinor]] of VOUCHERS.entries())
    await writeProduct(tx, CENTRE, id(7, n + 1), voucherValues(name, priceMinor))
}

export const TENISPARADISE: DemoCentre = {
  id: CENTRE,
  slug: 'tenisparadise',
  name: 'Tenisová hala Tenis Paradise',
  // The site's lime highlight (`.highlight`, buttons, rules) and its slate grey (`.bg-gray`).
  brand: { accentColor: '#D9E34E', secondaryColor: '#555A5E', tertiaryColor: null },
  modules: {
    moduleReservations: true,
    modulePasses: false,
    moduleVouchers: true,
    moduleCredit: false,
    moduleOnlinePayments: true,
    moduleStudentStatus: false,
    moduleBenefitCards: true,
    moduleCheckIn: true,
  },
  site: {
    centreId: CENTRE,
    // The site sets everything in Open Sans: Source Sans 3 is the nearest body face.
    fontPairKey: 'sora_source_sans_3',
    // The header's white and lime logo on the site's grey, as a PNG: its Illustrator SVG fails the upload check.
    logo: { id: id(8, 1), asset: 'tenisparadise-logo.png' },
    photos: [],
    details: {
      ...NO_DETAILS,
      tagline: 'Tenis za Lužánkami po celý rok',
      description:
        'Tenisový areál se třemi kurty s umělým trávníkem, v zimě pod přetlakovou halou. Zrekonstruované šatny, občerstvení na recepci a parkování přímo u areálu. V létě posezení u bazénku a grilování v kryté pergole.',
      addressStreet: 'Sportovní 586/2c',
      addressPostalCode: '602 00',
      addressCity: 'Brno',
      addressNote: 'za fotbalovým stadionem za Lužánkami',
      latitude: 49.2140155,
      longitude: 16.6115629,
      contactPhoneE164: '+420777333773',
      contactEmail: 'rezervace@tenisparadise.cz',
      rulesText: [
        'Při dlouhodobém pronájmu a platbě předem poskytujeme slevu 10 %. Dlouhodobé pronájmy: +420 608 877 304, info@tenisparadise.cz.',
        'MultiSport karty přijímáme v zimní sezóně: 1 karta = 25 % ceny kurtu za 1 hodinu. Po–pá 15–21 h doplácí držitel karty 33 Kč.',
        'Zapůjčení tenisové rakety 50 Kč za hodinu.',
      ].join('\n\n'),
    },
  },
  catalogue: {
    centreId: CENTRE,
    activities: [activity(TENIS, 'Tenis', [60, 60, 120], [60, 120], BookingPickMode.calendar, SportPreset.tennis)],
    resources: RESOURCES,
    // "Možnost zapůjčení tenisové rakety za 50,– Kč/1 hod."
    addOns: [{ id: id(3, 101), activityId: TENIS, name: 'Zapůjčení rakety', priceMinor: 5_000 }],
    scheduleId: id(5, 0),
    // Both price lists run 8:00–21:00 every day; the site names no other hours.
    week: week([8, 21], [8, 21]),
    // The site says nothing of holidays: the same hours are assumed.
    holidays: czechHolidays(id, { from: 8, to: 21 }, false),
    closure: null,
  },
  groups: [],
  priceLists: PRICE_LISTS,
  // "1× MultiSport karta = 25 % ceny kurtu za 1 hodinu": a quarter of an hour per card. The site takes cards in winter
  // only and asks 33 Kč on weekdays 15–21; the demo covers tennis all year without the surcharge.
  multiSport: [{ activityId: TENIS, minutesPerCard: 15 }],
  refundTarget: RefundTarget.original_method,
  // "Správce osobních údajů: MASADA, a.s., IČO 26234661, se sídlem Sportovní 2c" (privacy page); DIČ and seat from ARES.
  company: {
    legalName: 'MASADA, a.s.',
    ico: '26234661',
    dic: 'CZ26234661',
    addressLines: ['Sportovní 586/2c', '602 00 Brno'],
    vatPayer: true,
  },
  series: series('TPA'),
  gatewayAccountId: id(8, 2),
  customer: testCustomerAt(CUSTOMER, CENTRE),
  deskProfiles: DESK,
  products: seedProducts,
  bookings: {
    id,
    courts: RESOURCES.map((r) => ({ activityId: TENIS, resourceId: r.id, minutes: 60 })),
    profileIds: DESK.map((p) => p.id),
    customerProfileId: CUSTOMER,
  },
}
