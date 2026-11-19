import {
  BookingPickMode,
  GroupJoinRule,
  GroupValidityKind,
  RefundTarget,
  SportPreset,
  Tender,
} from '../../../generated/prisma'
import { activity } from '../../../src/platform/trials/sample/sample-catalogue'
import { desk } from '../../../src/platform/trials/sample/sample-customers'
import { hourly, membershipValues, passValues, writeProduct } from '../../../src/platform/trials/sample/sample-products'
import { Context, daysAgo, passOfLine, sell } from '../../../src/platform/trials/sample/sample-sales'
import { czk, DEMO_PEOPLE, series, SPORT_VAT_BP, week } from '../../../src/platform/trials/sample/sample-values'
import { Tx } from '../customers.seed'
import { testCustomerAt } from '../identities.seed'
import { NO_DETAILS } from '../site.seed'
import { drawVisit, earlierToday, writeEntry } from '../stena.seed'
import { DemoCentre, demoId } from './demo-centre'

/**
 * HANGAR climbing playground by Adam Ondra, Pražákova 1027/53, Brno: https://hangarbrno.cz/ (home, /hangar/, /cenik/,
 * /kontakt/, read 2026-11-04). A bouldering gym with walk-in entry, so Rezervace is off as at the dev seed's `stena`:
 * customers come with an entry, a pass or a membership and the desk scans them in.
 */
const id = demoId(3)
const CENTRE = id(0, 1)

const BOULDERING = id(1, 1)
const G = { studenti: id(4, 1), clenove: id(4, 2) }

/** "Permanentka … je platná na jeden rok." */
const PASS_MONTHS = 12

/** "Vstupné", one entry, sold at the desk. */
const ENTRIES: [string, number][] = [
  ['Vstup dospělý', 265],
  ['Vstup dospělý dopolední (do 15:00)', 215],
  ['Vstup student', 210],
  ['Vstup student dopolední (do 15:00)', 175],
  ['Vstup dítě, senior, ZTP', 130],
  ['Rodinné vstupné', 705],
  ['Rodinné vstupné dopolední (do 15:00)', 625],
  ['Doprovod', 110],
]

/** "Permanentky": [name, entries, price]. */
const PASSES: [string, number, number][] = [
  ['Dospělí 10 vstupů', 10, 2400],
  ['Dospělí 20 vstupů', 20, 4440],
  ['Dospělí 10 vstupů dopoledne', 10, 1940],
  ['Dospělí 20 vstupů dopoledne', 20, 3590],
  ['Student 10 vstupů', 10, 1890],
  ['Student 20 vstupů', 20, 3550],
  ['Student 10 vstupů dopoledne', 10, 1570],
  ['Student 20 vstupů dopoledne', 20, 2950],
  ['Dítě, senior, ZTP 10 vstupů', 10, 1210],
  ['Dítě, senior, ZTP 20 vstupů', 20, 2110],
]

/** "Členství": [category, 1, 3, 6 and 12 months]. */
const MEMBERSHIPS: [string, number[]][] = [
  ['Dospělý', [1950, 5510, 10340, 19290]],
  ['Student', [1550, 4370, 8190, 15920]],
  ['Rodič', [2740, 7700, 14380, 26700]],
]
const PERIODS = [1, 3, 6, 12]
const periodName = (months: number): string =>
  months === 1 ? '1 měsíc' : `${String(months)} ${months < 5 ? 'měsíce' : 'měsíců'}`

const P = {
  entry: (n: number) => id(7, n),
  pass: (n: number) => id(7, 100 + n),
  membership: (row: number, period: number) => id(7, 200 + row * 10 + period),
}

async function seedProducts(tx: Tx): Promise<void> {
  for (const [n, [name, price]] of ENTRIES.entries()) {
    await writeProduct(
      tx,
      CENTRE,
      P.entry(n),
      passValues(name, czk(price), null, { soldOnline: false, vatRateBp: SPORT_VAT_BP }),
      [hourly(BOULDERING, 1)],
    )
  }
  for (const [n, [name, entries, price]] of PASSES.entries()) {
    await writeProduct(
      tx,
      CENTRE,
      P.pass(n),
      passValues(`Permanentka ${name}`, czk(price), PASS_MONTHS, { vatRateBp: SPORT_VAT_BP }),
      [hourly(BOULDERING, entries)],
    )
  }
  for (const [row, [category, prices]] of MEMBERSHIPS.entries()) {
    for (const [period, months] of PERIODS.entries()) {
      const name = `Členství ${category} ${periodName(months)}`
      const values = membershipValues(name, czk(prices[period] ?? 0), months, null, G.clenove)
      await writeProduct(tx, CENTRE, P.membership(row, period), { ...values, vatRateBp: SPORT_VAT_BP })
    }
  }
}

const DESK = DEMO_PEOPLE.map((name, n) => desk(id(6, n + 1), name, `+4206047302${String(n)}`))
const CUSTOMER = id(6, 0)
const [petr, lucie, tomas, katerina, martin] = DESK.map((p) => p.id)

const ADULT_TEN = P.pass(0)
const STUDENT_TEN = P.pass(4)
const ADULT_MONTH = P.membership(0, 0)
const ADULT_QUARTER = P.membership(0, 1)

/** Entries the desk took today, minutes before the seed's now, each on its own request id. */
async function enterToday(
  ctx: Context,
  profileId: string,
  passId: string,
  n: number,
  minutesAgo: number,
): Promise<void> {
  const at = earlierToday(ctx, minutesAgo)
  const clientRequestId = id(9, n)
  const passUseId = await drawVisit(ctx, passId, clientRequestId, at)
  await writeEntry(ctx, profileId, { activityId: BOULDERING, passUseId }, { clientRequestId, at })
}

async function enterOnMembership(ctx: Context, profileId: string, n: number, minutesAgo: number): Promise<void> {
  const { id: membershipId } = await ctx.tx.membership.findFirstOrThrow({
    where: { customerProfileId: profileId },
    select: { id: true },
  })
  await writeEntry(ctx, profileId, { membershipId }, { clientRequestId: id(9, n), at: earlierToday(ctx, minutesAgo) })
}

const passOf = async (ctx: Context, productId: string, profileId: string, days: number): Promise<string> =>
  passOfLine(ctx, await sell(ctx, productId, profileId, { at: daysAgo(ctx, days), tender: Tender.card_terminal }))

/** Passes and memberships sold at the desk in the last weeks, and this morning's entries. */
async function seedHoldings(ctx: Context): Promise<void> {
  if (!petr || !lucie || !tomas || !katerina || !martin) throw new Error('The demo has five desk customers.')
  const own = await passOf(ctx, ADULT_TEN, CUSTOMER, 30)
  for (const [n, days] of [21, 14, 7].entries()) await drawVisit(ctx, own, id(9, 100 + n), daysAgo(ctx, days))
  const petrs = await passOf(ctx, ADULT_TEN, petr, 20)
  await drawVisit(ctx, petrs, id(9, 110), daysAgo(ctx, 6))
  await enterToday(ctx, petr, petrs, 1, 150)
  const lucies = await passOf(ctx, STUDENT_TEN, lucie, 12)
  await enterToday(ctx, lucie, lucies, 2, 95)
  await sell(ctx, ADULT_MONTH, tomas, { at: daysAgo(ctx, 9), tender: Tender.cash })
  await enterOnMembership(ctx, tomas, 3, 70)
  await sell(ctx, ADULT_QUARTER, katerina, { at: daysAgo(ctx, 40), tender: Tender.card_terminal })
  await enterOnMembership(ctx, katerina, 4, 35)
  await passOf(ctx, STUDENT_TEN, martin, 3)
}

export const HANGAR: DemoCentre = {
  id: CENTRE,
  slug: 'hangar',
  // The site's own short name (its page title); the logo carries "climbing playground by Adam Ondra".
  name: 'Hangar Brno',
  // The site's petrol blue buttons and its slate grey.
  brand: { accentColor: '#0A85A6', secondaryColor: '#45474E', tertiaryColor: null },
  modules: {
    moduleReservations: false,
    modulePasses: true,
    moduleVouchers: false,
    moduleCredit: false,
    moduleOnlinePayments: true,
    moduleStudentStatus: true,
    moduleBenefitCards: false,
    moduleCheckIn: true,
  },
  site: {
    centreId: CENTRE,
    fontPairKey: 'sora_source_sans_3',
    logo: { id: id(8, 1), asset: 'hangar-logo.png' },
    photos: [],
    details: {
      ...NO_DETAILS,
      tagline: 'Bouldering v Brně pro začátečníky i závodníky',
      description:
        'Boulderingové centrum ve dvou halách s novými bouldery každý týden, tréninkovými zónami s moonboardy, gymem a dětským parkem. Bez rezervace: přijďte, ukažte vstup a lezte.',
      addressStreet: 'Pražákova 1027/53',
      addressPostalCode: '619 00',
      addressCity: 'Brno',
      addressNote: 'tram 2 a 5, zastávka Ústřední hřbitov',
      latitude: 49.1676247,
      longitude: 16.6018106,
      contactPhoneE164: '+420608987910',
      contactEmail: 'info@hangarbrno.cz',
      rulesText: [
        'Lezení jen v lezečkách nebo v čisté obuvi, nikdy naboso.',
        'Dítě do 12 let leze jen pod dohledem dospělého.',
        'Skupiny nad 10 osob hlaste alespoň 7 dní předem.',
      ].join('\n\n'),
    },
  },
  catalogue: {
    centreId: CENTRE,
    activities: [
      {
        ...activity(BOULDERING, 'Bouldering', [60, 60, 120], [60], BookingPickMode.calendar, SportPreset.climbing),
        bookable: false,
      },
    ],
    resources: [],
    addOns: [],
    scheduleId: id(5, 0),
    // Po 9–22, Út–Pá 7–22, So–Ne 9–22; "o svátcích se otevírací doba neliší".
    week: { ...week([7, 22], [9, 22]), 1: { opensMinute: 9 * 60, closesMinute: 22 * 60 } },
    holidays: [],
    closure: null,
  },
  groups: [
    {
      id: G.studenti,
      name: 'Studenti',
      joinRule: GroupJoinRule.desk_verified,
      validityKind: GroupValidityKind.document,
    },
    { id: G.clenove, name: 'Členové', joinRule: GroupJoinRule.membership, validityKind: GroupValidityKind.permanent },
  ],
  priceLists: [],
  multiSport: [],
  // No Kredit here: a refund goes back the way it was paid (as at `stena`).
  refundTarget: RefundTarget.original_method,
  company: {
    legalName: 'VerticalBlock s.r.o.',
    ico: '05488648',
    dic: 'CZ05488648',
    addressLines: ['U Soudu 6200/19', '708 00 Ostrava'],
    vatPayer: true,
  },
  series: series('HAN'),
  gatewayAccountId: id(8, 2),
  customer: testCustomerAt(CUSTOMER, CENTRE),
  deskProfiles: DESK,
  products: seedProducts,
  holdings: seedHoldings,
}
