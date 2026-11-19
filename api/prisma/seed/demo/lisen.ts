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
 * Badminton Líšeň, Úlehlova 3050/16 (areál Zetoru), Brno-Líšeň: https://www.badmintonlisen.cz/ (home, /cenik,
 * /kontakt, /aktualne_z_haly and the linked "Provozní řád" PDF) and its booking system
 * https://badmintonlisen.e-rezervace.cz/, read 2026-11-09. A hall with six badminton courts at the published prices;
 * the three exercise rooms the rules name have no price and are left out.
 */
const id = demoId(8)
const CENTRE = id(0, 1)

const A = { badminton: id(1, 1) }
const G = { studenti: id(4, 1) }

/** "kurt 1" … "kurt 6" in the booking system, on "odpružená podlaha se sportovním povrchem". */
const RESOURCES = [1, 2, 3, 4, 5, 6].map((n) => ({
  id: id(2, n),
  name: `Kurt ${String(n)}`,
  activityIds: [A.badminton],
  surface: CourtSurface.other,
  surfaceName: 'Odpružená sportovní podlaha',
  indoor: true,
  floodlights: false,
  season: null,
}))

/** "STUDENTI a HRÁČI VAŠÍ LIGY … ve všední dny v dopoledních hodinách (7-14) … 250 Kč za hodinu hry." */
const STUDENTS_MORNING = { groupId: G.studenti, amount: 250 }

/** Weekdays 7–14 and 14–22, "So + Ne, státní svátky" 400 Kč. */
const hourly = (base: Pick<PriceListSeed, 'id' | 'name' | 'validFrom' | 'validTo'>): PriceListSeed => {
  const weekendRow = priceRow(WEEKEND, [8, 22], 400)
  return {
    ...base,
    activityId: A.badminton,
    vatRateBp: SPORT_VAT_BP,
    surfaceFilter: null,
    indoorFilter: null,
    surcharges: [],
    rows: [
      priceRow(WEEKDAYS, [7, 14], 280, STUDENTS_MORNING),
      priceRow(WEEKDAYS, [14, 22], 400),
      weekendRow,
      holidayRow(weekendRow),
    ],
  }
}

/** List numbers 961–962: `seedPriceList` names a row by its list's last digits, and the dev seed's lists end below 200. */
const PRICE_LISTS: PriceListSeed[] = [
  // The site shows only the list "platný od 1.12.2026": the same prices are assumed for the autumn before it.
  hourly({ id: id(3, 961), name: 'Ceník podzim 2026', validFrom: '2026-09-01', validTo: '2026-11-30' }),
  hourly({ id: id(3, 962), name: 'Ceník od 1. 12. 2026', validFrom: '2026-12-01', validTo: null }),
]

const DESK = DEMO_PEOPLE.map((name, n) => desk(id(6, n + 1), name, `+42060478020${String(n)}`))
const CUSTOMER = id(6, 0)

export const LISEN: DemoCentre = {
  id: CENTRE,
  slug: 'lisen',
  name: 'Badminton Líšeň',
  // The site's cyan (also the logo's shuttlecock) and its dark grey.
  brand: { accentColor: '#00AEE5', secondaryColor: '#38383B', tertiaryColor: null },
  modules: {
    moduleReservations: true,
    modulePasses: false,
    moduleVouchers: false,
    // The site names no credit or prepaid account: off.
    moduleCredit: false,
    moduleOnlinePayments: true,
    moduleStudentStatus: true,
    moduleBenefitCards: true,
    moduleCheckIn: true,
  },
  site: {
    centreId: CENTRE,
    // The site sets CMU Bright, a humanist sans: Source Sans 3 is the closest body face.
    fontPairKey: 'sora_source_sans_3',
    // The site's small logo, enlarged to the 512 px the logo upload asks for.
    logo: { id: id(8, 1), asset: 'lisen-logo.png' },
    photos: [],
    details: {
      ...NO_DETAILS,
      tagline: 'Badmintonová hala v Brně-Líšni',
      description:
        'Hala se šesti kurty postavená na míru badmintonu, v areálu bývalého Zetoru. Klimatizace, odpružená podlaha šetrná ke kloubům, osvětlení mezi kurty, tmavomodré stěny a hrací výška 10 metrů. Klimatizovaný bar s posezením.',
      addressStreet: 'Úlehlova 3050/16',
      addressPostalCode: '628 00',
      addressCity: 'Brno',
      addressNote: 'areál Zetoru',
      latitude: 49.19482,
      longitude: 16.670316,
      contactPhoneE164: '+420777076620',
      contactEmail: 'info@badmintonlisen.cz',
      rulesText: [
        'Při příchodu se ohlaste na recepci; klíč od skříňky v šatně vraťte při odchodu. Ztráta klíče nebo poškození zámku stojí 200 Kč.',
        'Do šaten nejdříve 15 minut před začátkem hry, odchod nejpozději 15 minut po jejím konci.',
        'Na kurty jen ve sportovní obuvi s uzavřenou špičkou a světlou podrážkou.',
        'Děti mladší 15 let jen v doprovodu osoby starší 18 let.',
        'Rezervaci zrušte nejpozději 24 hodin před začátkem hry, jinak je účtováno 50 % ceny.',
      ].join('\n\n'),
    },
  },
  catalogue: {
    centreId: CENTRE,
    activities: [
      // The booking system's half-hour grid; "maximálně však 2 rezervace denně v maximální délce 60 min" online.
      activity(A.badminton, 'Badminton', [30, 60, 60], [60], BookingPickMode.time_slots, SportPreset.badminton),
    ],
    resources: RESOURCES,
    addOns: [
      { id: id(3, 101), activityId: A.badminton, name: 'Zapůjčení rakety', priceMinor: 5_000 },
      { id: id(3, 102), activityId: A.badminton, name: 'Zapůjčení plastového míčku', priceMinor: 3_000 },
    ],
    scheduleId: id(5, 0),
    // Weekdays 7–22 from the booking grid; "Otevírací doba v sobotu a neděli se řídí aktuálním zájmem": 8–22 is
    // assumed, also on holidays.
    week: week([7, 22], [8, 22]),
    holidays: czechHolidays(id, { from: 8, to: 22 }, false),
    closure: null,
  },
  groups: [
    {
      id: G.studenti,
      name: 'Studenti a hráči VašíLigy',
      joinRule: GroupJoinRule.desk_verified,
      validityKind: GroupValidityKind.document,
    },
  ],
  priceLists: PRICE_LISTS,
  // "MultiSport karta hradí 50% ceny jednoho kurtu za hodinu": half an hour per card.
  multiSport: [{ activityId: A.badminton, minutesPerCard: 30 }],
  refundTarget: RefundTarget.original_method,
  // "Badminton Líšeň, z. s., Úlehlova 3050/16, 628 00 Brno, IČO 14000563" (Provozní řád); DIČ from ARES.
  company: {
    legalName: 'Badminton Líšeň, z. s.',
    ico: '14000563',
    dic: 'CZ14000563',
    addressLines: ['Úlehlova 3050/16', '628 00 Brno'],
    vatPayer: true,
  },
  series: series('LIS'),
  gatewayAccountId: id(8, 2),
  customer: testCustomerAt(CUSTOMER, CENTRE),
  deskProfiles: DESK,
  bookings: {
    id,
    courts: RESOURCES.map((r) => ({ activityId: A.badminton, resourceId: r.id, minutes: 60 })),
    profileIds: DESK.map((p) => p.id),
    customerProfileId: CUSTOMER,
  },
  // The booking system: "Rušení rezervací … vždy nejpozději 24 hodin před začátkem hry. Při nezrušení rezervace či
  // pozdním zrušení je VŽDY účtována sankce 50% z ceny rezervace". Its "při opakovaném … nutno uhradit celou cenu" has
  // no setting of its own and is left out. Credit is off, so no top-up amounts.
  rules: {
    settings: {},
    tiers: { fees: [{ hours: 24, percent: 50 }], noShowPercent: 50 },
  },
}
