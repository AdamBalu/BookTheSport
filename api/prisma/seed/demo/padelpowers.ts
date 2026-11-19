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
 * Padel Powers Brno Slatina, Vlastimila Pecha 1320/11, Brno-Černovice: https://www.padelpowers.com/brno-slatina/ (with
 * /turnaje-a-akce/multisport/ for its prices, /events/studentska_sleva/, /vouchers/, /brno-kravi-hora/ and
 * /obchodni-podminky/, read 2026-11-09; the house number from its opening event on luma.com). The chain's new indoor
 * hall with ten padel courts; its outdoor Kraví hora courts and the other cities are left out.
 */
const id = demoId(7)
const CENTRE = id(0, 1)

const PADEL = id(1, 1)
const G = { studenti: id(4, 1) }

/** "10 krytých kurtů MONDO": artificial grass indoors; the court names are assumed. */
const RESOURCES = Array.from({ length: 10 }, (_, i) => ({
  id: id(2, i + 1),
  name: `Kurt ${String(i + 1)}`,
  activityIds: [PADEL],
  surface: CourtSurface.artificial_grass,
  indoor: true,
  floodlights: false,
  season: null,
}))

/** "Sleva 25 % pro studenty … ve všední dny od 7 do 16 h." */
const STUDENT_DISCOUNT = 0.75

/**
 * "Náš ceník", column Slatina: Po–Pá 7–16 700 Kč, Po–Pá 16–23 850 Kč, So–Ne 850 Kč (from 8:00, the branch's opening).
 * Public holidays at the weekend price (assumed).
 */
const weekendRow = priceRow(WEEKEND, [8, 23], 850)
const PRICE_LISTS: PriceListSeed[] = [
  {
    // List number 951: `seedPriceList` names a row by its list's last digits. The start date is assumed.
    id: id(3, 951),
    activityId: PADEL,
    name: 'Padel',
    validFrom: '2026-09-01',
    validTo: null,
    vatRateBp: SPORT_VAT_BP,
    surfaceFilter: null,
    indoorFilter: null,
    surcharges: [],
    rows: [
      priceRow(WEEKDAYS, [7, 16], 700, { groupId: G.studenti, amount: 700 * STUDENT_DISCOUNT }),
      priceRow(WEEKDAYS, [16, 23], 850),
      weekendRow,
      holidayRow(weekendRow),
    ],
  },
]

const DESK = DEMO_PEOPLE.map((name, n) => desk(id(6, n + 1), name, `+42060477020${String(n)}`))
const CUSTOMER = id(6, 0)

async function seedProducts(tx: Tx): Promise<void> {
  // "Dárkové poukazy" with "Zvolit částku": the site names no amounts, 500, 1 000 and 2 000 Kč are assumed.
  await writeProduct(tx, CENTRE, id(7, 1), voucherValues('Dárkový poukaz 500 Kč', 50_000))
  await writeProduct(tx, CENTRE, id(7, 2), voucherValues('Dárkový poukaz 1 000 Kč', 100_000))
  await writeProduct(tx, CENTRE, id(7, 3), voucherValues('Dárkový poukaz 2 000 Kč', 200_000))
}

export const PADELPOWERS: DemoCentre = {
  id: CENTRE,
  slug: 'padelpowers',
  name: 'Padel Powers',
  // The site's `--lime` and its `--blue-dark`.
  brand: { accentColor: '#AAEF26', secondaryColor: '#0B0127', tertiaryColor: null },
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
    // The site's Syne headings and Plus Jakarta Sans text: a geometric heading over a neutral sans.
    fontPairKey: 'outfit_inter',
    // The header's white and lime logo, made for a dark background.
    logo: { id: id(8, 1), asset: 'padelpowers-logo.svg' },
    photos: [],
    details: {
      ...NO_DETAILS,
      tagline: 'Padel v Brně-Slatině pod jednou střechou',
      description:
        'Moderní halové centrum s deseti krytými padelovými kurty MONDO a třináctimetrovými stropy. Bar a bistro, půjčovna a obchod, šatny se skříňkami a zasedací místnost s cateringem.',
      addressStreet: 'Vlastimila Pecha 1320/11',
      addressPostalCode: '627 00',
      addressCity: 'Brno',
      addressNote: 'Brno-Černovice',
      latitude: 49.1795142,
      longitude: 16.6661032,
      contactPhoneE164: '+420601280568',
      // The site gives no e-mail address.
      contactEmail: null,
      // From its "Všeobecné obchodní podmínky".
      rulesText: [
        'Hráči mladší 12 let musí být vždy v doprovodu dospělé osoby.',
        'Na kurty jen ve vhodném sportovním oblečení a nebarvící sportovní obuvi.',
        'Rezervaci můžete zrušit nejpozději 24 hodin před začátkem a získat plnou refundaci v kreditech. Později je zrušení nevratné.',
        'Studentskou slevu 25 % (po–pá 7–16 h) získáte po předložení platného studentského průkazu na recepci.',
      ].join('\n\n'),
    },
  },
  catalogue: {
    centreId: CENTRE,
    // Slot and lengths assumed: the site books by the hour and prices "za hodinu".
    activities: [activity(PADEL, 'Padel', [30, 60, 120], [60, 90, 120], BookingPickMode.time_slots, SportPreset.padel)],
    resources: RESOURCES,
    // "Půjčovna a obchod": the chain's "Rakety 50 Kč" and "Set míčků 160 Kč" (Kraví hora and Smíchov pages).
    addOns: [
      { id: id(3, 101), activityId: PADEL, name: 'Zapůjčení rakety', priceMinor: 5_000 },
      { id: id(3, 102), activityId: PADEL, name: 'Set míčků', priceMinor: 16_000 },
    ],
    scheduleId: id(5, 0),
    // "Pondělí – Pátek 7:00-23:00, Sobota – Neděle 8:00-23:00".
    week: week([7, 23], [8, 23]),
    // The site says nothing of holidays: the weekend hours are assumed.
    holidays: czechHolidays(id, { from: 8, to: 23 }, false),
    closure: null,
  },
  groups: [
    {
      id: G.studenti,
      // "Univerzitní studenti s platným studentským průkazem", checked once at the desk.
      name: 'Studenti',
      joinRule: GroupJoinRule.desk_verified,
      validityKind: GroupValidityKind.document,
    },
  ],
  priceLists: PRICE_LISTS,
  // "Slatina … 1 karta = 175 kreditů" of the 700 Kč hour, on the first hour: a quarter of an hour per card. The 55 Kč
  // surcharge per card in the evenings and at weekends is left out.
  multiSport: [{ activityId: PADEL, minutesPerCard: 15 }],
  // "Vrácení peněz je možné pouze ve formě kreditů, nikoli v hotovosti."
  refundTarget: RefundTarget.credit,
  // The terms' footer: "Padel Powers s.r.o., IČ: CZ19469063, Lidická 700/19"; IČO, DIČ and seat confirmed in ARES.
  company: {
    legalName: 'Padel Powers s.r.o.',
    ico: '19469063',
    dic: 'CZ19469063',
    addressLines: ['Lidická 700/19', '602 00 Brno'],
    vatPayer: true,
  },
  series: series('PPW'),
  gatewayAccountId: id(8, 2),
  customer: testCustomerAt(CUSTOMER, CENTRE),
  deskProfiles: DESK,
  products: seedProducts,
  bookings: {
    id,
    courts: RESOURCES.map((r) => ({ activityId: PADEL, resourceId: r.id, minutes: 60 })),
    profileIds: DESK.map((p) => p.id),
    customerProfileId: CUSTOMER,
  },
  // "Rezervaci můžete zrušit až 24 hodin před začátkem a získat plnou refundaci … Zrušení provedené méně než 24 hodin
  // před začátkem rezervace je nevratné." The top-up amounts are the demo's own: the site names none.
  rules: {
    settings: {
      creditTopUpPresetsMinor: [50_000, 100_000, 200_000],
      creditCustomAmountAllowed: true,
      creditCustomMinMinor: 10_000,
      creditCustomMaxMinor: 2_000_000,
    },
    tiers: { fees: [{ hours: 24, percent: 100 }], noShowPercent: 100 },
  },
}
