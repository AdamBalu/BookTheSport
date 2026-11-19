import {
  BookingPickMode,
  CourtSurface,
  GroupJoinRule,
  GroupValidityKind,
  RefundTarget,
  SportPreset,
  Tender,
} from '../../../generated/prisma'
import { activity } from '../../../src/platform/trials/sample/sample-catalogue'
import { desk } from '../../../src/platform/trials/sample/sample-customers'
import { PriceListSeed, RowSeed } from '../../../src/platform/trials/sample/sample-pricing'
import { hourly, membershipValues, passValues, writeProduct } from '../../../src/platform/trials/sample/sample-products'
import { Context, daysAgo, passOfLine, sell } from '../../../src/platform/trials/sample/sample-sales'
import {
  czechHolidays,
  czk,
  DEMO_PEOPLE,
  priceRow,
  series,
  SPORT_VAT_BP,
  week,
  WEEKEND,
} from '../../../src/platform/trials/sample/sample-values'
import { Tx } from '../customers.seed'
import { testCustomerAt } from '../identities.seed'
import { NO_DETAILS } from '../site.seed'
import { drawVisit, earlierToday, writeEntry } from '../stena.seed'
import { DemoCentre, demoId } from './demo-centre'

/**
 * Fitness & Squash Boby (the squash centre at the Bobycentrum), Sportovní 559/2A, Brno-Královo Pole:
 * https://www.fitnessboby.cz/ (one page with the gym, the squash courts, the price list and the contacts, and
 * /provozni-rad.pdf, read 2026-11-09; the old brnosquash.cz no longer answers). Five squash courts booked by the half
 * hour, and a gym with walk-in entries, passes and memberships that the desk scans in (QR entry in its own app).
 */
const id = demoId(5)
const CENTRE = id(0, 1)

const A = { squash: id(1, 1), fitness: id(1, 2) }
const G = { studenti: id(4, 1), clenove: id(4, 2) }

const INDOOR = { indoor: true, floodlights: false, season: null }

/** "Squash – 5 kurtů"; the surface is not stated, wood is assumed. */
const RESOURCES = [1, 2, 3, 4, 5].map((n) => ({
  id: id(2, n),
  name: `Kurt ${String(n)}`,
  activityIds: [A.squash],
  surface: CourtSurface.wood,
  ...INDOOR,
}))

const MON_THU = [1, 2, 3, 4]
const FRIDAY = [5]

/**
 * The site's "Cena / 30 min", doubled: a price row is per hour. Its bands start at 8:00 while the centre opens at 6:00
 * (7:00 at the weekend): the first band's price from the opening is assumed. Public holidays at the weekend price
 * (assumed), as the centre keeps its weekend hours on them: the weekend rows also carry the holiday flag, since a
 * seeded list holds at most nine rows.
 */
const weekendRows: RowSeed[] = [priceRow(WEEKEND, [7, 15], 200), priceRow(WEEKEND, [15, 21], 220)].map((row) => ({
  ...row,
  publicHoliday: true,
}))

/** List number 931: `seedPriceList` names a row by its list's last digits, and the dev seed's lists end below 200. */
const PRICE_LISTS: PriceListSeed[] = [
  {
    id: id(3, 931),
    activityId: A.squash,
    name: 'Squash',
    validFrom: '2026-09-01',
    validTo: null,
    vatRateBp: SPORT_VAT_BP,
    surfaceFilter: null,
    indoorFilter: null,
    surcharges: [],
    rows: [
      // "Pondělí – Čtvrtek" and "Pátek" both start at 110 Kč per 30 min.
      priceRow([...MON_THU, ...FRIDAY], [6, 15], 220),
      // "Pondělí – Čtvrtek": then 150 / 160 / 100 Kč per 30 min.
      priceRow(MON_THU, [15, 17], 300),
      priceRow(MON_THU, [17, 20], 320),
      priceRow(MON_THU, [20, 22], 200),
      // "Pátek": then 150 / 100 Kč per 30 min.
      priceRow(FRIDAY, [15, 18], 300),
      priceRow(FRIDAY, [18, 22], 200),
      // "Sobota – Neděle": 100 / 110 Kč per 30 min.
      ...weekendRows,
    ],
  },
]

/** "Fitness" tab, one entry ("Omezený vstup na 2 hodiny"), sold at the desk: [name, price, students and seniors]. */
const ENTRIES: [string, number, number][] = [
  ['Vstup Po–Pá a Ne do 14:00', 125, 95],
  ['Vstup Po–Pá a Ne od 14:00', 155, 110],
  ['Vstup sobota', 125, 95],
]

/** "Vstupové permanentky jsou platné 3 měsíce od zakoupení." */
const PASS_MONTHS = 3
/** "Permanentky": [entries, price]; no students' price ("–"). */
const PASSES: [number, number][] = [
  [10, 1395],
  [15, 1975],
  [20, 2480],
]

/** "Permanentky": [months, price, students and seniors]. */
const MEMBERSHIPS: [number, number, number][] = [
  [1, 1290, 999],
  [3, 3850, 2900],
  [6, 7250, 5400],
  [12, 13200, 10200],
]
const periodName = (months: number): string =>
  months === 1 ? '1 měsíc' : `${String(months)} ${months < 5 ? 'měsíce' : 'měsíců'}`

const P = {
  entry: (n: number, student: boolean) => id(7, (student ? 10 : 0) + n),
  pass: (n: number) => id(7, 100 + n),
  membership: (n: number, student: boolean) => id(7, 200 + (student ? 10 : 0) + n),
}

async function seedProducts(tx: Tx): Promise<void> {
  const vat = { vatRateBp: SPORT_VAT_BP }
  for (const [n, [name, price, students]] of ENTRIES.entries()) {
    const atDesk = { soldOnline: false, ...vat }
    await writeProduct(tx, CENTRE, P.entry(n, false), passValues(name, czk(price), null, atDesk), [
      hourly(A.fitness, 1),
    ])
    await writeProduct(
      tx,
      CENTRE,
      P.entry(n, true),
      passValues(`${name} student/senior`, czk(students), null, atDesk),
      [hourly(A.fitness, 1)],
    )
  }
  for (const [n, [entries, price]] of PASSES.entries()) {
    const name = `Permanentka ${String(entries)} vstupů`
    await writeProduct(tx, CENTRE, P.pass(n), passValues(name, czk(price), PASS_MONTHS, vat), [
      hourly(A.fitness, entries),
    ])
  }
  for (const [n, [months, price, students]] of MEMBERSHIPS.entries()) {
    const name = `Permanentka ${periodName(months)}`
    const values = membershipValues(name, czk(price), months, null, G.clenove)
    await writeProduct(tx, CENTRE, P.membership(n, false), { ...values, ...vat })
    const student = membershipValues(`${name} student/senior`, czk(students), months, null, G.clenove)
    await writeProduct(tx, CENTRE, P.membership(n, true), { ...student, ...vat })
  }
}

const DESK = DEMO_PEOPLE.map((name, n) => desk(id(6, n + 1), name, `+42060475020${String(n)}`))
const CUSTOMER = id(6, 0)
const [petr, lucie, tomas, katerina] = DESK.map((p) => p.id)

const TEN_ENTRIES = P.pass(0)
const MONTH = P.membership(0, false)
const STUDENT_MONTH = P.membership(0, true)

/** Request ids of entries and pass uses: kind 9 above the booking ids (at most 7 201) the week's bookings take. */
const REQUEST = (n: number) => id(9, 8000 + n)

async function enterOnMembership(ctx: Context, profileId: string, n: number, minutesAgo: number): Promise<void> {
  const { id: membershipId } = await ctx.tx.membership.findFirstOrThrow({
    where: { customerProfileId: profileId },
    select: { id: true },
  })
  await writeEntry(ctx, profileId, { membershipId }, { clientRequestId: REQUEST(n), at: earlierToday(ctx, minutesAgo) })
}

const passOf = async (ctx: Context, productId: string, profileId: string, days: number): Promise<string> =>
  passOfLine(ctx, await sell(ctx, productId, profileId, { at: daysAgo(ctx, days), tender: Tender.card_terminal }))

/** Passes and memberships the desk sold in the last weeks, and this morning's gym entries. */
async function seedHoldings(ctx: Context): Promise<void> {
  if (!petr || !lucie || !tomas || !katerina) throw new Error('The demo has four desk customers.')
  const own = await passOf(ctx, TEN_ENTRIES, CUSTOMER, 25)
  for (const [n, days] of [18, 11, 4].entries()) await drawVisit(ctx, own, REQUEST(100 + n), daysAgo(ctx, days))
  const petrs = await passOf(ctx, TEN_ENTRIES, petr, 15)
  const at = earlierToday(ctx, 120)
  const passUseId = await drawVisit(ctx, petrs, REQUEST(1), at)
  await writeEntry(ctx, petr, { activityId: A.fitness, passUseId }, { clientRequestId: REQUEST(1), at })
  await sell(ctx, MONTH, lucie, { at: daysAgo(ctx, 10), tender: Tender.cash })
  await enterOnMembership(ctx, lucie, 2, 80)
  await sell(ctx, STUDENT_MONTH, tomas, { at: daysAgo(ctx, 6), tender: Tender.card_terminal })
  await enterOnMembership(ctx, tomas, 3, 40)
  await passOf(ctx, TEN_ENTRIES, katerina, 2)
}

export const BOBY: DemoCentre = {
  id: CENTRE,
  slug: 'boby',
  // The centre's own name on its site is "Fitness Boby"; the squash at the Bobycentrum goes as "Fitness & Squash Boby".
  name: 'Fitness & Squash Boby',
  // The site's orange (`--orange`) and its near-black navy background (`--bg`).
  brand: { accentColor: '#FF813C', secondaryColor: '#0D0F18', tertiaryColor: null },
  modules: {
    moduleReservations: true,
    modulePasses: true,
    moduleVouchers: false,
    moduleCredit: false,
    // Its app books squash and sells passes ("Správa permanentky"): online payment is assumed.
    moduleOnlinePayments: true,
    moduleStudentStatus: true,
    moduleBenefitCards: true,
    moduleCheckIn: true,
  },
  site: {
    centreId: CENTRE,
    // The site sets everything in Onest, a geometric grotesque: Manrope is the closest pair.
    fontPairKey: 'manrope',
    logo: { id: id(8, 1), asset: 'boby-logo.png' },
    photos: [],
    details: {
      ...NO_DETAILS,
      tagline: 'Squash a fitness v centru Brna',
      description:
        'Pět squashových kurtů a posilovna na 3 000 m² s kardio a funkční zónou, boxárnou a sálem s tatami. Půjčovna raket a míčků na recepci, bar uvnitř a parkování 2 hodiny zdarma.',
      addressStreet: 'Sportovní 559/2A',
      addressPostalCode: '602 00',
      addressCity: 'Brno',
      addressNote: 'parkování 2 hodiny zdarma',
      latitude: 49.2125707,
      longitude: 16.6077688,
      contactPhoneE164: '+420607853386',
      contactEmail: 'info@fitnessboby.cz',
      rulesText: [
        'Do fitness jen v čisté tréninkové obuvi, odlišné od venkovní.',
        'Vstup do fitness samostatně od 15 let, od 12 do 15 let jen s doprovodem rodiče nebo s jeho písemným souhlasem.',
        'Slevu pro studenty do 26 let a seniory uplatníte po předložení průkazu.',
      ].join('\n\n'),
    },
  },
  catalogue: {
    centreId: CENTRE,
    activities: [
      activity(A.squash, 'Squash', [30, 30, 120], [30, 60, 90, 120], BookingPickMode.calendar, SportPreset.squash),
      {
        ...activity(A.fitness, 'Fitness', [60, 60, 120], [60], BookingPickMode.calendar, SportPreset.fitness),
        bookable: false,
      },
    ],
    resources: RESOURCES,
    // "Půjčovné": racket, ball and towel (the 200 Kč refundable deposit stays at the desk).
    addOns: [
      { id: id(3, 101), activityId: A.squash, name: 'Squashová raketa', priceMinor: 5_000 },
      { id: id(3, 102), activityId: A.squash, name: 'Squashový míček', priceMinor: 3_000 },
      { id: id(3, 103), activityId: A.squash, name: 'Ručník', priceMinor: 2_500 },
    ],
    scheduleId: id(5, 0),
    // "Pondělí–Pátek: 6:00–22:00, Sobota–Neděle, Svátky: 7:00–21:00"; open on Christmas and New Year too (assumed).
    week: week([6, 22], [7, 21]),
    holidays: czechHolidays(id, { from: 7, to: 21 }, false),
    closure: null,
  },
  groups: [
    {
      id: G.studenti,
      name: 'Studenti a senioři',
      joinRule: GroupJoinRule.desk_verified,
      validityKind: GroupValidityKind.document,
    },
    { id: G.clenove, name: 'Členové', joinRule: GroupJoinRule.membership, validityKind: GroupValidityKind.permanent },
  ],
  priceLists: PRICE_LISTS,
  // "Na squash akceptujeme multisport kartu na dobu 30 minut."
  multiSport: [{ activityId: A.squash, minutesPerCard: 30 }],
  // No Kredit here: a refund goes back the way it was paid.
  refundTarget: RefundTarget.original_method,
  // The site names no operator. ARES lists Bobycentrum Fitness a.s. at the same address (assumed to be it).
  company: {
    legalName: 'Bobycentrum Fitness a.s.',
    ico: '23439611',
    dic: 'CZ23439611',
    addressLines: ['Sportovní 559/2a', '602 00 Brno'],
    vatPayer: true,
  },
  series: series('BOB'),
  gatewayAccountId: id(8, 2),
  customer: testCustomerAt(CUSTOMER, CENTRE),
  deskProfiles: DESK,
  products: seedProducts,
  holdings: seedHoldings,
  bookings: {
    id,
    courts: RESOURCES.map((r) => ({ activityId: A.squash, resourceId: r.id, minutes: 60 })),
    profileIds: DESK.map((p) => p.id),
    customerProfileId: CUSTOMER,
  },
}
