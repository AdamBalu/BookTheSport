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
} from '../../../src/platform/trials/sample/sample-values'
import { testCustomerAt } from '../identities.seed'
import { NO_DETAILS } from '../site.seed'
import { DemoCentre, demoId } from './demo-centre'

/**
 * Orel jednota Brno-Řečkovice ("Orlák"), Medlánecká 2176/24c, Brno-Řečkovice: https://www.orelreckovice.cz/ (home,
 * /tenis, /rezervace) and its booking system https://orlak.reenio.cz/ ("Ceník sportovišť od 1. 11. 2026", the
 * Tenis / Futsal / Tělocvična calendars and its "Obchodní podmínky"), read 2026-11-19. Tennis under an inflatable hall in
 * winter, an outdoor pitch for futsal, volleyball and nohejbal, and a gym hall for badminton, floorball and volleyball,
 * at the published prices. The pétanque, table tennis and the pub are not on the price list and are left out.
 */
const id = demoId(10)
const CENTRE = id(0, 1)

const A = {
  tenis: id(1, 1),
  futsal: id(1, 2),
  volejbal: id(1, 3),
  nohejbal: id(1, 4),
  badminton: id(1, 5),
  florbal: id(1, 6),
}

const G = { clenove: id(4, 1), skola: id(4, 2) }

/**
 * "Nafukovací hala – 600 Kč/hod./kurt": the hall's court count is not published; two courts are assumed. They stand
 * under the hall in winter and outdoors in summer, so the court has no fixed roof and the lists split by date.
 */
const TENNIS = [1, 2].map((n) => ({
  id: id(2, n),
  name: `Kurt ${String(n)}`,
  activityIds: [A.tenis],
  surface: CourtSurface.clay,
  indoor: false,
  floodlights: true,
  season: null,
}))

/** "Venkovní hřiště": one lit pitch for futsal, volleyball and nohejbal ("Světla – 60 Kč/hod."). */
const PITCH = {
  id: id(2, 11),
  name: 'Venkovní hřiště',
  activityIds: [A.futsal, A.volejbal, A.nohejbal],
  surface: CourtSurface.artificial_grass,
  indoor: false,
  floodlights: true,
  season: null,
}

/** "Tělocvična": one hall for badminton, floorball and volleyball. */
const GYM = {
  id: id(2, 21),
  name: 'Tělocvična',
  activityIds: [A.badminton, A.florbal, A.volejbal],
  surface: CourtSurface.wood,
  indoor: true,
  floodlights: false,
  season: null,
}

/** One flat hourly price all day, every day and on public holidays (the list names no bands). */
const flat = (
  listId: number,
  activityId: string,
  name: string,
  amount: number,
  validity: { from: string; to: string | null },
  indoorFilter: boolean | null = null,
  extra: { groupId: string; amount: number } | null = null,
): PriceListSeed => {
  const row: RowSeed = priceRow(EVERY_DAY, [8, 22], amount, extra)
  return {
    id: id(3, listId),
    activityId,
    name,
    validFrom: validity.from,
    validTo: validity.to,
    vatRateBp: SPORT_VAT_BP,
    surfaceFilter: null,
    indoorFilter,
    surcharges: [],
    rows: [row, holidayRow(row)],
  }
}

const WINTER = { from: '2026-11-01', to: '2027-03-31' }
const SUMMER = { from: '2027-04-01', to: null }
const ALL_YEAR = { from: '2026-11-01', to: null }

/**
 * List numbers 981–989: `seedPriceList` names a row by its list's last digits, and the dev seed's lists end below 200.
 * The hall's tennis-school price (450 Kč) and the members' summer tennis ("Členský příspěvek … 2400 Kč (bez omezení
 * počtu rezervací)", so 0 Kč a booking) are group prices. The hall season (November – March) is assumed; the summer
 * season "duben – říjen" is the site's.
 */
const PRICE_LISTS: PriceListSeed[] = [
  flat(981, A.tenis, 'Tenis – nafukovací hala', 600, WINTER, null, { groupId: G.skola, amount: 450 }),
  flat(982, A.tenis, 'Tenis – venkovní kurty', 240, SUMMER, null, { groupId: G.clenove, amount: 0 }),
  flat(983, A.futsal, 'Futsal', 550, ALL_YEAR),
  flat(984, A.volejbal, 'Volejbal – venkovní hřiště', 450, ALL_YEAR, false),
  flat(985, A.volejbal, 'Volejbal – tělocvična', 400, ALL_YEAR, true),
  flat(986, A.nohejbal, 'Nohejbal', 300, ALL_YEAR),
  flat(987, A.badminton, 'Badminton', 220, ALL_YEAR),
  flat(988, A.florbal, 'Florbal', 450, ALL_YEAR),
]

const DESK = DEMO_PEOPLE.map((name, n) => desk(id(6, n + 1), name, `+42060479030${String(n)}`))
const CUSTOMER = id(6, 0)

const OUTDOOR_LIGHT = (activityId: string, n: number) => ({
  id: id(3, 100 + n),
  activityId,
  name: 'Světla',
  priceMinor: 6_000,
})

export const ORLAK: DemoCentre = {
  id: CENTRE,
  slug: 'orlak',
  name: 'Orel Řečkovice',
  // The logo's gold eagle and its navy lettering.
  brand: { accentColor: '#B8902E', secondaryColor: '#272856', tertiaryColor: null },
  // The booking system takes card payments online ("on-line platební kartou prostřednictvím platební brány"); no credit,
  // passes, vouchers or MultiSport are published.
  modules: {
    moduleReservations: true,
    modulePasses: false,
    moduleVouchers: false,
    moduleCredit: false,
    moduleOnlinePayments: true,
    moduleStudentStatus: false,
    moduleBenefitCards: false,
    moduleCheckIn: true,
  },
  site: {
    centreId: CENTRE,
    fontPairKey: 'manrope',
    // The site's SVG eagle, drawn at 1024 px for the logo upload.
    logo: { id: id(8, 1), asset: 'orlak-logo.png' },
    photos: [],
    details: {
      ...NO_DETAILS,
      tagline: 'Sportoviště Orla v Řečkovicích',
      description:
        'Sportovní areál Orla jednoty Brno-Řečkovice: tenisové kurty s nafukovací halou v zimě, venkovní hřiště na futsal, volejbal a nohejbal a tělocvična na badminton, florbal a volejbal. Sport pro všechny, od dětí a mládeže po dříve narozené.',
      addressStreet: 'Medlánecká 2176/24c',
      addressPostalCode: '621 00',
      addressCity: 'Brno',
      addressNote: 'Brno-Řečkovice',
      latitude: 49.2469,
      longitude: 16.5806,
      contactPhoneE164: '+420774466221',
      contactEmail: 'info@orlak.cz',
      rulesText: [
        'Pronájem sportoviště je možné sjednat od 8:00 do 22:00, nejkratší jednotka je 30 minut.',
        'Rezervaci lze sjednat nejpozději 10 minut před začátkem pronájmu.',
        'Venkovní hřiště: osvětlení se účtuje 60 Kč za hodinu.',
      ].join('\n\n'),
    },
  },
  catalogue: {
    centreId: CENTRE,
    activities: [
      activity(A.tenis, 'Tenis', [60, 60, 120], [60, 120], BookingPickMode.calendar, SportPreset.tennis),
      activity(A.futsal, 'Futsal', [60, 60, 120], [60, 120], BookingPickMode.time_slots, SportPreset.football),
      activity(A.volejbal, 'Volejbal', [60, 60, 120], [60, 120], BookingPickMode.time_slots, SportPreset.volleyball),
      activity(A.nohejbal, 'Nohejbal', [60, 60, 120], [60, 120], BookingPickMode.time_slots, SportPreset.nohejbal),
      activity(A.badminton, 'Badminton', [60, 60, 120], [60, 120], BookingPickMode.time_slots, SportPreset.badminton),
      activity(A.florbal, 'Florbal', [60, 60, 120], [60, 120], BookingPickMode.time_slots, SportPreset.floorball),
    ],
    resources: [...TENNIS, PITCH, GYM],
    addOns: [OUTDOOR_LIGHT(A.futsal, 1), OUTDOOR_LIGHT(A.volejbal, 2), OUTDOOR_LIGHT(A.nohejbal, 3)],
    scheduleId: id(5, 0),
    // "v časovém rozsahu od počátku provozu v 08:00 do ukončení provozu ve 22:00 hod v jednom kalendářním dni".
    week: week([8, 22], [8, 22]),
    holidays: czechHolidays(id, { from: 8, to: 22 }, false),
    closure: null,
  },
  groups: [
    {
      id: G.clenove,
      name: 'Členové – tenis',
      // The member pays the season's fee at the desk, which adds them to the group and takes them out after it.
      joinRule: GroupJoinRule.desk_verified,
      validityKind: GroupValidityKind.permanent,
    },
    {
      id: G.skola,
      name: 'Tenisová škola',
      joinRule: GroupJoinRule.manual,
      validityKind: GroupValidityKind.permanent,
    },
  ],
  priceLists: PRICE_LISTS,
  multiSport: [],
  refundTarget: RefundTarget.original_method,
  // Reenio's "Informace o prodejním místě": "Orel jednota Brno Řečkovice, Vránova 1622/122, 62100 Brno, IČ: 65351231",
  // "Provozovatel není plátce DPH".
  company: {
    legalName: 'Orel jednota Brno-Řečkovice',
    ico: '65351231',
    dic: 'CZ65351231',
    addressLines: ['Vránova 1622/122', '621 00 Brno'],
    vatPayer: false,
  },
  series: series('ORL'),
  gatewayAccountId: id(8, 2),
  customer: testCustomerAt(CUSTOMER, CENTRE),
  deskProfiles: DESK,
  bookings: {
    id,
    courts: [
      ...TENNIS.map((r) => ({ activityId: A.tenis, resourceId: r.id, minutes: 60 })),
      { activityId: A.futsal, resourceId: PITCH.id, minutes: 60 },
      { activityId: A.badminton, resourceId: GYM.id, minutes: 60 },
    ],
    profileIds: DESK.map((p) => p.id),
    customerProfileId: CUSTOMER,
  },
}
