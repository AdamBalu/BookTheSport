import { BookingPickMode, CourtSurface, RefundTarget, SportPreset } from '../../../generated/prisma'
import { activity } from '../../../src/platform/trials/sample/sample-catalogue'
import { desk } from '../../../src/platform/trials/sample/sample-customers'
import { PriceListSeed, RowSeed } from '../../../src/platform/trials/sample/sample-pricing'
import { hourly, passValues, writeProduct } from '../../../src/platform/trials/sample/sample-products'
import {
  czechHolidays,
  czk,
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
 * Club Classic, Žabovřeská 3, Brno-Žabovřesky: https://www.clubclassic.cz/ (home, /o-klubu/, /o-klubu/cenik/, /areal/,
 * /kontakt/, every /sport/… page and /o-klubu/klubove-clenstvi/…, read 2026-11-09). A tennis club on the Svratka with ten
 * tennis courts (two under an inflatable hall in winter), five badminton courts, beach volleyball, pickleball, paddle
 * tennis, a five-a-side pitch, table tennis and a small gym hall, at the published prices. The members-only gym
 * (Posilovna), the massages ("dle domluvy") and squash (named on /o-klubu/ but on no price list) are left out, and so
 * are the club memberships, which the site sells without a price.
 */
const id = demoId(9)
const CENTRE = id(0, 1)

const A = {
  tenis: id(1, 1),
  badminton: id(1, 2),
  beach: id(1, 3),
  stolniTenis: id(1, 4),
  pickleball: id(1, 5),
  paddle: id(1, 6),
  fotbal: id(1, 7),
  telocvicna: id(1, 8),
}

const INDOOR = { indoor: true, floodlights: false, season: null }
/** The outdoor summer season: the site names none, 1. 4. – 31. 10. is assumed (MMDD). */
const SUMMER = { indoor: false, floodlights: false, season: { start: 401, end: 1031 } }

/**
 * "8 kurtů je antukových a dva kurty jsou se syntetickou antukou (koberec s křemičitým pískem). V zimní sezóně je na
 * těchto dvou kurtech postavena přetlaková nafukovací hala." The summer list prices courts 1–3, 10 and 6–9, so the
 * hall's courts are 4 and 5; the list prices the hall in summer too, so they stay indoor all year.
 */
const HALL = [4, 5].map((n) => ({
  id: id(2, n),
  name: `Kurt ${String(n)} (hala)`,
  activityIds: [A.tenis],
  // A named surface goes with "other": the carpet with quartz sand is listed under its own name.
  surface: CourtSurface.other,
  surfaceName: 'Syntetická antuka',
  ...INDOOR,
}))
const CLAY = [1, 2, 3, 6, 7, 8, 9, 10].map((n) => ({
  id: id(2, n),
  name: `Kurt ${String(n)}`,
  activityIds: [A.tenis],
  surface: CourtSurface.clay,
  ...SUMMER,
}))

/** `count` courts "Kurt 1…" of one activity from resource number `first` on. */
const courts = (
  first: number,
  count: number,
  activityId: string,
  attributes: {
    surface: CourtSurface | null
    indoor: boolean
    floodlights: boolean
    season: { start: number; end: number } | null
  },
  label = 'Kurt',
) =>
  Array.from({ length: count }, (_, i) => ({
    id: id(2, first + i),
    name: count === 1 ? label : `${label} ${String(i + 1)}`,
    activityIds: [activityId],
    ...attributes,
  }))

/** "5× hala badminton"; the floor is not stated. */
const BADMINTON = courts(11, 5, A.badminton, { surface: null, ...INDOOR })
/** "celkem 4 hřiště". */
const BEACH = courts(21, 4, A.beach, { surface: CourtSurface.sand, ...SUMMER })
/** "kvalitní pingpongový stůl": one table. */
const TABLE = courts(31, 1, A.stolniTenis, { surface: null, ...INDOOR }, 'Stůl')
/** "venkovní kurty", the count not stated: one court each is assumed. */
const PICKLEBALL = courts(41, 1, A.pickleball, { surface: null, ...SUMMER }, 'Pickleball kurt')
const PADDLE = courts(51, 1, A.paddle, { surface: null, ...SUMMER }, 'Paddle tenis kurt')
/** "Fotbalové hřiště s umělým povrchem (20x40 m)", lit, "Letní sezóna: Březen – listopad". */
const PITCH = courts(
  61,
  1,
  A.fotbal,
  { surface: CourtSurface.artificial_grass, indoor: false, floodlights: true, season: { start: 301, end: 1130 } },
  'Hřiště',
)
/** "Útulná tělocvična s kapacitou do 10 osob." */
const GYM_HALL = courts(71, 1, A.telocvicna, { surface: null, ...INDOOR }, 'Tělocvična')

type Band = [number[], [number, number], number]

/** One list of [weekdays, hours, price]; public holidays at the weekend price (assumed: the site says nothing of them). */
const list = (
  base: Pick<PriceListSeed, 'id' | 'activityId' | 'name' | 'surfaceFilter' | 'indoorFilter'>,
  bands: Band[],
): PriceListSeed => {
  const rows: RowSeed[] = bands.map(([days, hours, price]) => priceRow(days, hours, price))
  const weekend = rows.filter((row) => row.weekdays.includes(6))
  return {
    ...base,
    validFrom: '2026-04-01',
    validTo: null,
    vatRateBp: SPORT_VAT_BP,
    surcharges: [],
    rows: [...rows, ...weekend.map(holidayRow)],
  }
}

/** "7 - 15h. / 15 - 21h. / Víkend": the site's bands, the evening one to `close`, the weekend all day. */
const threeBands = (
  base: Pick<PriceListSeed, 'id' | 'activityId' | 'name' | 'surfaceFilter' | 'indoorFilter'>,
  [day, evening, weekend]: [number, number, number],
  close: number,
): PriceListSeed =>
  list(base, [
    [WEEKDAYS, [7, 15], day],
    [WEEKDAYS, [15, close], evening],
    [WEEKEND, [7, close], weekend],
  ])

/**
 * List numbers 971–979: `seedPriceList` names a row by its list's last digits, and the dev seed's lists end below 200.
 * The indoor sports run to 22:00 ("Zimní sezóna: 7 - 22 hod.", the bands stop at 21:00): the last band to 22:00 is
 * assumed. The summer list's cheaper courts 6–9 (230 / 270 Kč) and badminton courts 1 and 5 (230 / 310 Kč) cannot be told
 * apart by surface or roof, so every court of a kind takes the dearer price.
 */
const PRICE_LISTS: PriceListSeed[] = [
  // "Tenis - Zima": 7–13 h 490 Kč, 13–22 h 650 Kč, weekend 490 Kč; the summer list prices the hall the same.
  list({ id: id(3, 971), activityId: A.tenis, name: 'Tenis hala', surfaceFilter: null, indoorFilter: true }, [
    [WEEKDAYS, [7, 13], 490],
    [WEEKDAYS, [13, 22], 650],
    [WEEKEND, [7, 22], 490],
  ]),
  // "Tenis - Léto", "Kurty 1-3, 10".
  threeBands(
    {
      id: id(3, 972),
      activityId: A.tenis,
      name: 'Tenis antuka',
      surfaceFilter: CourtSurface.clay,
      indoorFilter: false,
    },
    [250, 300, 300],
    21,
  ),
  // "Kurty 2-4".
  threeBands(
    { id: id(3, 973), activityId: A.badminton, name: 'Badminton', surfaceFilter: null, indoorFilter: null },
    [250, 350, 350],
    22,
  ),
  threeBands(
    { id: id(3, 974), activityId: A.beach, name: 'Beachvolejbal', surfaceFilter: null, indoorFilter: null },
    [150, 300, 200],
    21,
  ),
  threeBands(
    { id: id(3, 975), activityId: A.stolniTenis, name: 'Stolní tenis', surfaceFilter: null, indoorFilter: null },
    [220, 290, 290],
    22,
  ),
  threeBands(
    { id: id(3, 976), activityId: A.pickleball, name: 'Pickleball', surfaceFilter: null, indoorFilter: null },
    [100, 150, 150],
    21,
  ),
  threeBands(
    { id: id(3, 977), activityId: A.paddle, name: 'Paddle tenis', surfaceFilter: null, indoorFilter: null },
    [100, 150, 150],
    21,
  ),
  // "Fotbal": 1 200 Kč in every band.
  list({ id: id(3, 978), activityId: A.fotbal, name: 'Fotbal', surfaceFilter: null, indoorFilter: null }, [
    [EVERY_DAY, [7, 21], 1200],
  ]),
  // "7:00-15:00 Individuální pronájem (do 5 osob) 300 Kč/h, 15:00-22:00 … 600 Kč/h"; the weekend at 600 Kč is assumed.
  // The "příplatek 100 Kč/osoba" above five people is left to the desk.
  list({ id: id(3, 979), activityId: A.telocvicna, name: 'Tělocvična', surfaceFilter: null, indoorFilter: null }, [
    [WEEKDAYS, [7, 15], 300],
    [WEEKDAYS, [15, 22], 600],
    [WEEKEND, [7, 22], 600],
  ]),
]

/** The validity of the passes: the site names none, a year is assumed. */
const PASS_MONTHS = 12

/**
 * "PERMANENTKY NA VŠECHNY SPORTY … na ranní rezervace do 15 hodiny odpolední": "Badminton 20 hodinové = 2 000 Kč",
 * "Tenis v nafukovací hale 10 hodinové za 4 000 Kč" (home, 14/04/2026). The morning limit is in the name only.
 */
async function seedProducts(tx: Tx): Promise<void> {
  const vat = { vatRateBp: SPORT_VAT_BP }
  await writeProduct(
    tx,
    CENTRE,
    id(7, 1),
    passValues('Permanentka badminton 20 hodin (do 15:00)', czk(2000), PASS_MONTHS, vat),
    [hourly(A.badminton, 20)],
  )
  await writeProduct(
    tx,
    CENTRE,
    id(7, 2),
    passValues('Permanentka tenis hala 10 hodin (do 15:00)', czk(4000), PASS_MONTHS, vat),
    [hourly(A.tenis, 10)],
  )
}

const DESK = DEMO_PEOPLE.map((name, n) => desk(id(6, n + 1), name, `+42060479020${String(n)}`))
const CUSTOMER = id(6, 0)

/** What plays in November: the hall, badminton, table tennis and the gym hall (the outdoor courts are out of season). */
const WINTER_COURTS = [...HALL, ...BADMINTON, ...TABLE, ...GYM_HALL]

export const CLUBCLASSIC: DemoCentre = {
  id: CENTRE,
  slug: 'clubclassic',
  name: 'Club Classic',
  // The site's gold (the logo and the buttons) and its dark petrol.
  brand: { accentColor: '#C9A25C', secondaryColor: '#134A56', tertiaryColor: null },
  // "Přijímáme multisport a platbu pouze v hotovosti": cash at the desk today, so no Kredit; online payments stay on,
  // since paying online is what the demo shows the centre.
  modules: {
    moduleReservations: true,
    modulePasses: true,
    moduleVouchers: false,
    moduleCredit: false,
    moduleOnlinePayments: true,
    moduleStudentStatus: false,
    moduleBenefitCards: true,
    moduleCheckIn: true,
  },
  site: {
    centreId: CENTRE,
    // Headings in Amiri (a serif), text in Inter.
    fontPairKey: 'fraunces_inter',
    // The site's small JPG logo, enlarged to the 512 px the logo upload asks for.
    logo: { id: id(8, 1), asset: 'clubclassic-logo.png' },
    photos: [],
    details: {
      ...NO_DETAILS,
      tagline: 'Tradiční tenisový klub u Svratky v Brně',
      description:
        'Sportovní areál u řeky Svratky nedaleko BVV: deset tenisových kurtů s nafukovací halou v zimě, pět badmintonových kurtů v hale, čtyři hřiště na beach volejbal, pickleball, paddle tenis, hřiště na malou kopanou, stolní tenis a tělocvična. Parkování zdarma u areálu.',
      addressStreet: 'Žabovřeská 3',
      addressPostalCode: '616 00',
      addressCity: 'Brno',
      addressNote: 'parkoviště u areálu, bus 44 a 84 zastávka Veslařská',
      latitude: 49.2040114,
      longitude: 16.5649637,
      contactPhoneE164: '+420725712834',
      contactEmail: 'info@clubclassic.cz',
      rulesText: [
        'Platba na recepci pouze v hotovosti; přijímáme MultiSport.',
        'Fotbalové hřiště jen pro mimosoutěžní hru; turnaj domluvte předem.',
        'Tělocvičnu pronajímáme do 5 osob, za každou další osobu příplatek 100 Kč.',
      ].join('\n\n'),
    },
  },
  catalogue: {
    centreId: CENTRE,
    activities: [
      activity(A.tenis, 'Tenis', [60, 60, 120], [60, 120], BookingPickMode.calendar, SportPreset.tennis),
      activity(A.badminton, 'Badminton', [60, 60, 120], [60, 120], BookingPickMode.time_slots, SportPreset.badminton),
      activity(
        A.beach,
        'Beachvolejbal',
        [60, 60, 120],
        [60, 120],
        BookingPickMode.time_slots,
        SportPreset.beach_volleyball,
      ),
      activity(
        A.stolniTenis,
        'Stolní tenis',
        [60, 60, 120],
        [60, 120],
        BookingPickMode.calendar,
        SportPreset.table_tennis,
      ),
      activity(
        A.pickleball,
        'Pickleball',
        [60, 60, 120],
        [60, 120],
        BookingPickMode.time_slots,
        SportPreset.pickleball,
      ),
      // "Možná si ho pletete s padelem, ale je to něco jiného": no preset fits, a custom sport.
      activity(A.paddle, 'Paddle tenis', [60, 60, 120], [60, 120], BookingPickMode.time_slots, null),
      activity(A.fotbal, 'Malá kopaná', [60, 60, 120], [60, 120], BookingPickMode.time_slots, SportPreset.football),
      // A room for yoga, circuit training and dance: no sport preset, a custom one.
      activity(A.telocvicna, 'Tělocvična', [60, 60, 180], [60, 90, 120], BookingPickMode.calendar, null),
    ],
    resources: [...HALL, ...CLAY, ...BADMINTON, ...BEACH, ...TABLE, ...PICKLEBALL, ...PADDLE, ...PITCH, ...GYM_HALL],
    addOns: [
      // /sport/padeltenis/: "Zapůjčení rakety: 150 Kč", "Zapůjčení míče: 20 Kč".
      { id: id(3, 101), activityId: A.paddle, name: 'Zapůjčení rakety', priceMinor: 15_000 },
      { id: id(3, 102), activityId: A.paddle, name: 'Zapůjčení míče', priceMinor: 2_000 },
      // /sport/pickleball/: premium racket 100 Kč, ball 20 Kč, a set of two rackets and a ball 50 Kč.
      { id: id(3, 103), activityId: A.pickleball, name: 'Zapůjčení rakety premium', priceMinor: 10_000 },
      { id: id(3, 104), activityId: A.pickleball, name: 'Zapůjčení míče', priceMinor: 2_000 },
      { id: id(3, 105), activityId: A.pickleball, name: 'Sada (2 rakety, míč)', priceMinor: 5_000 },
    ],
    scheduleId: id(5, 0),
    // The sport pages: "Zimní sezóna: 7 - 22 hod." every day. /kontakt/ gives "PO-PÁ: 8-22, SO-NE: 8-18 … může být
    // přizpůsobena uskutečněným rezervacím"; the sport pages' hours are taken, as the price bands start at 7:00.
    week: week([7, 22], [7, 22]),
    // Nothing on holidays: open as usual is assumed.
    holidays: czechHolidays(id, { from: 7, to: 22 }, false),
    closure: null,
  },
  groups: [],
  priceLists: PRICE_LISTS,
  // "Tenis zima (tenisová hala): 1 karta hradí 1/4 hodinové ceny … 4 karty hradí celou hodinu" (home, 01/11/2025).
  // "Přijímáme multisport" names no rate for the other sports, so only tennis is covered.
  multiSport: [{ activityId: A.tenis, minutesPerCard: 15 }],
  // Cash only, no Kredit: a refund goes back the way it was paid.
  refundTarget: RefundTarget.original_method,
  // /kontakt/: "Provozovatel klubu: Izol-Plastik, s. r. o., Gajdošova 16, 615 00 Brno, IČ: 25534432"; DIČ and seat from
  // ARES.
  company: {
    legalName: 'IZOL-PLASTIK s.r.o.',
    ico: '25534432',
    dic: 'CZ25534432',
    addressLines: ['Gajdošova 1544/16', '615 00 Brno'],
    vatPayer: true,
  },
  series: series('CLC'),
  gatewayAccountId: id(8, 2),
  customer: testCustomerAt(CUSTOMER, CENTRE),
  deskProfiles: DESK,
  products: seedProducts,
  bookings: {
    id,
    courts: WINTER_COURTS.map((r) => ({ activityId: r.activityIds[0] ?? A.tenis, resourceId: r.id, minutes: 60 })),
    profileIds: DESK.map((p) => p.id),
    customerProfileId: CUSTOMER,
    // No online payment here, so test-customer has no booking paid ahead online.
    ownBooking: false,
  },
}
