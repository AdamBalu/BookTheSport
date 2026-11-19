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
 * Tenis park Lužánky, the home of Brněnský lužánecký tenisový klub (BLTC), Lužánecká 7, Brno:
 * https://www.tenisparkluzanky.cz/ (home, /tenisove-haly, /rekreacni-tenis, /cenik, /o-nas, /kontakty and the linked
 * "BLTC_obchodni_podminky_a_provozni_rad.pdf", read 2026-11-09; www.tenisbrno.com and www.bltc-brno.cz redirect there,
 * www.bltc.cz is an unrelated coaching business). Five clay courts in two pressurised halls in winter at the published
 * 2026/2027 hall prices, and the eight outdoor clay courts in summer. The site also names a winter hall with one tennis
 * court on Play It rubber and one minitennis or badminton court; it has no price and is left out, as are the tennis
 * school, wellness and gym, which are priced per lesson or run under their own site.
 */
const id = demoId(4)
const CENTRE = id(0, 1)

const A = { tenis: id(1, 1) }
const G = { sportovka: id(4, 1) }

/** The hall season; the site gives no dates ("Halová sezona už běží!"): 1 October – 30 April is assumed. */
const HALL = { indoor: true, floodlights: false, season: { start: 1001, end: 430 } }
/** The outdoor season, the rest of the year (assumed). */
const OUTDOOR = { indoor: false, floodlights: false, season: { start: 501, end: 930 } }

/** "5 antukových kurtech" in "dvou přetlakových halách": the split between the two halls is not stated. */
const HALL_COURTS = [1, 2, 3, 4, 5].map((n) => ({
  id: id(2, n),
  name: `Hala ${String(n)}`,
  activityIds: [A.tenis],
  surface: CourtSurface.clay,
  ...HALL,
}))

/** "Máme 8 antukových tenisových dvorců." */
const OUTDOOR_COURTS = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => ({
  id: id(2, 10 + n),
  name: `Dvorec ${String(n)}`,
  activityIds: [A.tenis],
  surface: CourtSurface.clay,
  ...OUTDOOR,
}))

/** "S věrnostní kartou Sportovka sleva 10 %." */
const sportovka = (price: number) => ({ groupId: G.sportovka, amount: price * 0.9 })

type Band = [number[], [number, number], number]

/** Rows of [weekdays, hours, price], each with the Sportovka price; holidays at the weekend price (assumed). */
const list = (
  base: Pick<PriceListSeed, 'id' | 'name' | 'validFrom' | 'validTo' | 'indoorFilter'>,
  bands: Band[],
): PriceListSeed => {
  const rows: RowSeed[] = bands.map(([days, hours, price]) => priceRow(days, hours, price, sportovka(price)))
  const weekend = rows.filter((row) => row.weekdays.includes(6))
  return {
    ...base,
    activityId: A.tenis,
    vatRateBp: SPORT_VAT_BP,
    surfaceFilter: null,
    surcharges: [],
    rows: [...rows, ...weekend.map(holidayRow)],
  }
}

/** List numbers 921–922: `seedPriceList` names a row by its list's last digits, and the dev seed's lists end below 200. */
const PRICE_LISTS: PriceListSeed[] = [
  // "Tenisové haly - sezona 2026/2027", per hour.
  list(
    {
      id: id(3, 921),
      name: 'Tenisové haly 2026/2027',
      validFrom: '2026-10-01',
      validTo: '2027-04-30',
      indoorFilter: true,
    },
    [
      [WEEKDAYS, [7, 10], 530],
      [WEEKDAYS, [10, 14], 500],
      [WEEKDAYS, [14, 20], 720],
      [WEEKDAYS, [20, 22], 530],
      [WEEKEND, [7, 22], 530],
    ],
  ),
  // The site publishes no outdoor prices: 350 Kč until 14:00 and 450 Kč after, weekends 400 Kč, are assumed.
  list(
    {
      id: id(3, 922),
      name: 'Venkovní antuka léto 2027',
      validFrom: '2027-05-01',
      validTo: '2027-09-30',
      indoorFilter: false,
    },
    [
      [WEEKDAYS, [7, 14], 350],
      [WEEKDAYS, [14, 22], 450],
      [WEEKEND, [7, 22], 400],
    ],
  ),
]

const DESK = DEMO_PEOPLE.map((name, n) => desk(id(6, n + 1), name, `+42060474020${String(n)}`))
const CUSTOMER = id(6, 0)

export const BLTC: DemoCentre = {
  id: CENTRE,
  slug: 'bltc',
  name: 'Tenis park Lužánky – BLTC',
  // The logo's orange and its slate.
  brand: { accentColor: '#F14C28', secondaryColor: '#394450', tertiaryColor: null },
  modules: {
    moduleReservations: true,
    modulePasses: false,
    moduleVouchers: false,
    moduleCredit: true,
    moduleOnlinePayments: true,
    moduleStudentStatus: false,
    moduleBenefitCards: false,
    moduleCheckIn: true,
  },
  site: {
    centreId: CENTRE,
    // The site sets Montserrat, a geometric sans: Outfit is the closest pair.
    fontPairKey: 'outfit_inter',
    logo: { id: id(8, 1), asset: 'bltc-logo.png' },
    photos: [],
    details: {
      ...NO_DETAILS,
      tagline: 'Tenis v parku Lužánky, v zimě ve dvou halách',
      description:
        'Tenisový areál Brněnského lužáneckého tenisového klubu v parku Lužánky, kousek od centra Brna. V létě osm venkovních antukových dvorců, v zimě pět antukových kurtů ve dvou přetlakových halách. V areálu je zázemí pro hráče, restaurace a wellness.',
      addressStreet: 'Lužánecká 2016/7',
      addressPostalCode: '602 00',
      addressCity: 'Brno',
      addressNote: 'parkování v modrých zónách kolem parku Lužánky',
      latitude: 49.2053718,
      longitude: 16.6111839,
      contactPhoneE164: '+420778791014',
      contactEmail: 'rezervace@tenisparkluzanky.cz',
      rulesText: [
        'Na kurt jen v tenisové obuvi.',
        'Rezervace kurtu zahrnuje 5 minut na úklid: při rezervaci na 60 minut přestaňte hrát po 55 minutách a kurt uhrabejte a zameťte.',
        'Před hrou se ohlaste na recepci, která potvrdí číslo vašeho kurtu.',
        'Rezervaci lze zrušit zdarma nejpozději 12 hodin předem, poté je storno poplatek 100 % ceny kurtu.',
      ].join('\n\n'),
    },
  },
  catalogue: {
    centreId: CENTRE,
    activities: [
      // "Minimální doba rezervace kurtu je 1 hodina."
      activity(A.tenis, 'Tenis', [60, 60, 120], [60, 120], BookingPickMode.calendar, SportPreset.tennis),
    ],
    resources: [...HALL_COURTS, ...OUTDOOR_COURTS],
    addOns: [{ id: id(3, 101), activityId: A.tenis, name: 'Zapůjčení rakety', priceMinor: 5_000 }],
    scheduleId: id(5, 0),
    // The hall prices run 7:00–22:00 every day (the reception answers 7–21); the site says nothing of holidays: the
    // same hours are assumed.
    week: week([7, 22], [7, 22]),
    holidays: czechHolidays(id, { from: 7, to: 22 }, false),
    closure: null,
  },
  groups: [
    {
      id: G.sportovka,
      name: 'Věrnostní karta Sportovka',
      joinRule: GroupJoinRule.manual,
      validityKind: GroupValidityKind.permanent,
    },
  ],
  priceLists: PRICE_LISTS,
  multiSport: [],
  // "Kredit je nevratný."
  refundTarget: RefundTarget.credit,
  // "Brněnský lužánecký tenisový klub - zapsaný spolek … IČ: 18825443" (terms PDF); DIČ and seat from ARES.
  company: {
    legalName: 'Brněnský lužánecký tenisový klub - zapsaný spolek',
    ico: '18825443',
    dic: 'CZ18825443',
    addressLines: ['Lužánecká 2016/7', '602 00 Brno'],
    vatPayer: true,
  },
  series: series('BLT'),
  gatewayAccountId: id(8, 2),
  customer: testCustomerAt(CUSTOMER, CENTRE),
  deskProfiles: DESK,
  bookings: {
    id,
    courts: HALL_COURTS.map((r) => ({ activityId: A.tenis, resourceId: r.id, minutes: 60 })),
    profileIds: DESK.map((p) => p.id),
    customerProfileId: CUSTOMER,
  },
  // Terms 2.1: "Podmínkou vytvoření rezervace je to, aby příjemce Služby měl ve svém Uživatelském účtu nahraný kredit":
  // credit before every booking; 500 Kč, the cheapest hall hour, is assumed as the amount. /rekreacni-tenis: "zrušit
  // zdarma nejpozději 12 hodin předem, poté je storno poplatek 100 % z ceny kurtu". The top-up amounts are the demo's own.
  rules: {
    settings: {
      topUpRuleMode: TopUpRuleMode.every_booking,
      topUpRuleMinor: 50_000,
      creditTopUpPresetsMinor: [50_000, 100_000, 200_000],
      creditCustomAmountAllowed: true,
      creditCustomMinMinor: 10_000,
      creditCustomMaxMinor: 2_000_000,
    },
    tiers: { fees: [{ hours: 12, percent: 100 }], noShowPercent: 100 },
  },
}
