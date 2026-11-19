import {
  BookingPickMode,
  CourtSurface,
  GroupJoinRule,
  GroupMembershipSource,
  GroupValidityKind,
  RefundTarget,
  SportPreset,
  Tender,
} from '../../../../generated/prisma'
import { addDays, fromLocalDate } from '../../../catalogue/availability/local-time'
import { activity } from './sample-catalogue'
import { SampleCentre } from './sample-centre'
import { desk } from './sample-customers'
import { IdFactory } from './sample-ids'
import { DEFAULT, PriceListSeed, RowSeed } from './sample-pricing'
import { hourly, membershipValues, passValues, voucherValues, writeDiscountCode, writeProduct } from './sample-products'
import { Context, daysAgo, deskTopUp, passOfLine, sell } from './sample-sales'
import { czk, DEMO_PEOPLE, series, SPORT_VAT_BP, week, WEEKDAYS, WEEKEND } from './sample-values'

/** The trial admin's own customer profile: `id(PROFILE_KIND, OWNER_PROFILE)`; desk customers count from 1. */
const PROFILE_KIND = 6
const OWNER_PROFILE = 0
/** Price lists start long before any trial, so every booking around today has a price. */
const PRICES_FROM = '2026-01-01'
/** The student's status runs from 30 days back to 200 days ahead of today, verified at the desk. */
const STUDENT_FROM_DAYS_AGO = 30
const STUDENT_UNTIL_DAYS = 200
const DISCOUNT_BP = 1000
const PASS_VALIDITY_MONTHS = 6

/** Four more made-up names beside the demo centres' eight: a trial shows about a dozen desk customers. */
const TRIAL_PEOPLE: readonly string[] = [
  ...DEMO_PEOPLE,
  'Ondřej Svoboda',
  'Tereza Procházková',
  'Lukáš Veselý',
  'Eliška Němcová',
]

/** The trial admin's own customer profile: `TrialSampleWriter` writes it, linked to their account. */
export const ownerProfileId = (id: IdFactory): string => id(PROFILE_KIND, OWNER_PROFILE)

/**
 * Off-peak and peak, the same every weekday, the peak all weekend; each band with the default group's, the students' and
 * the members' price in whole crowns.
 */
const peakRows = (
  groups: { students: string; members: string },
  [offPeak, peak]: [[number, number, number], [number, number, number]],
): RowSeed[] => {
  const band = (weekdays: number[], from: number, to: number, [all, students, members]: [number, number, number]) => ({
    weekdays,
    publicHoliday: false,
    startMinute: from * 60,
    endMinute: to * 60,
    prices: { [DEFAULT]: czk(all), [groups.students]: czk(students), [groups.members]: czk(members) },
  })
  return [band(WEEKDAYS, 7, 16, offPeak), band(WEEKDAYS, 16, 22, peak), band(WEEKEND, 7, 22, peak)]
}

/**
 * The one fictional sample centre every trial gets (self-service trial design §1.2): tennis, padel and badminton on six
 * courts, the same hours every day and one closure, students and members beside the default group, off-peak and peak
 * prices, a ten-entry pass, a monthly membership, a gift voucher and a discount code, MultiSport on badminton, a company
 * that is clearly a sample, twelve desk customers and a few of their sales. Its ids come from `id`, the centre's own. The
 * centre's name is not here: the visitor types it.
 */
export function trialSample(centreId: string, id: IdFactory): SampleCentre {
  const A = { tenis: id(1, 1), padel: id(1, 2), badminton: id(1, 3) }
  const G = { students: id(4, 1), members: id(4, 2) }
  const P = { pass: id(7, 1), membership: id(7, 2), voucher: id(7, 3) }
  const court = (n: number, name: string, activityId: string, surface: CourtSurface) => ({
    id: id(2, n),
    name,
    activityIds: [activityId],
    surface,
    indoor: true,
    floodlights: false,
    season: null,
  })
  const resources = [
    court(1, 'Tenis 1', A.tenis, CourtSurface.hard),
    court(2, 'Tenis 2', A.tenis, CourtSurface.hard),
    court(3, 'Padel 1', A.padel, CourtSurface.artificial_grass),
    court(4, 'Padel 2', A.padel, CourtSurface.artificial_grass),
    court(5, 'Badminton 1', A.badminton, CourtSurface.wood),
    court(6, 'Badminton 2', A.badminton, CourtSurface.wood),
  ]
  const list = (
    n: number,
    activityId: string,
    name: string,
    prices: Parameters<typeof peakRows>[1],
  ): PriceListSeed => ({
    id: id(3, n),
    activityId,
    name,
    validFrom: PRICES_FROM,
    validTo: null,
    vatRateBp: SPORT_VAT_BP,
    surfaceFilter: null,
    indoorFilter: null,
    surcharges: [],
    rows: peakRows(G, prices),
  })
  const desks = TRIAL_PEOPLE.map((name, n) =>
    desk(id(PROFILE_KIND, n + 1), name, `+4206047990${String(n).padStart(2, '0')}`),
  )
  const deskIds = desks.map((profile) => profile.id)
  const customer = (n: number): string => deskIds[n] ?? ownerProfileId(id)

  const products = async (tx: Parameters<NonNullable<SampleCentre['products']>>[0]): Promise<void> => {
    const passValuesOf = passValues('10 vstupů – badminton', czk(2_500), PASS_VALIDITY_MONTHS, {
      vatRateBp: SPORT_VAT_BP,
    })
    await writeProduct(tx, centreId, P.pass, passValuesOf, [hourly(A.badminton, 10)])
    await writeProduct(tx, centreId, P.membership, membershipValues('Měsíční členství', czk(990), 1, null, G.members))
    await writeProduct(tx, centreId, P.voucher, voucherValues('Dárkový poukaz 1 000 Kč', czk(1_000)))
    await writeDiscountCode(tx, centreId, {
      id: id(7, 11),
      ruleId: id(7, 12),
      code: 'UKAZKA10',
      activityId: A.tenis,
      percentBp: DISCOUNT_BP,
      from: null,
      to: null,
      maxUses: null,
    })
  }

  /** Two hold a pass, one a membership, two have credit and one is a student. */
  const holdings = async (ctx: Context): Promise<void> => {
    const pass = await sell(ctx, P.pass, customer(0), { at: daysAgo(ctx, 20), tender: Tender.card_terminal })
    await passOfLine(ctx, pass)
    await sell(ctx, P.pass, customer(1), { at: daysAgo(ctx, 6), tender: Tender.cash })
    await sell(ctx, P.membership, customer(2), { at: daysAgo(ctx, 10), tender: Tender.card_terminal })
    await deskTopUp(ctx, customer(3), czk(1_000), daysAgo(ctx, 8))
    await deskTopUp(ctx, customer(4), czk(500), daysAgo(ctx, 2))
    await ctx.tx.customerGroupMembership.create({
      data: {
        centreId,
        customerProfileId: customer(11),
        groupId: G.students,
        source: GroupMembershipSource.desk_verified,
        validFrom: fromLocalDate(addDays(ctx.today, -STUDENT_FROM_DAYS_AGO)),
        validUntil: fromLocalDate(addDays(ctx.today, STUDENT_UNTIL_DAYS)),
        grantedByStaffId: ctx.reception.staffId,
      },
    })
  }

  return {
    modules: {
      moduleReservations: true,
      modulePasses: true,
      moduleVouchers: true,
      moduleCredit: true,
      moduleOnlinePayments: true,
      moduleStudentStatus: true,
      moduleBenefitCards: true,
      moduleCheckIn: true,
    },
    catalogue: {
      centreId,
      activities: [
        activity(A.tenis, 'Tenis', [60, 60, 120], [60, 90, 120], BookingPickMode.calendar, SportPreset.tennis),
        activity(A.padel, 'Padel', [30, 60, 120], [60, 90, 120], BookingPickMode.time_slots, SportPreset.padel),
        activity(
          A.badminton,
          'Badminton',
          [30, 60, 120],
          [60, 90, 120],
          BookingPickMode.time_slots,
          SportPreset.badminton,
        ),
      ],
      resources,
      addOns: [{ id: id(3, 101), activityId: A.padel, name: 'Zapůjčení rakety', priceMinor: czk(50) }],
      scheduleId: id(5, 0),
      week: week([7, 22], [7, 22]),
      holidays: [],
      closure: { id: id(5, 1), resourceId: id(2, 6), reason: 'Oprava podlahy' },
    },
    groups: [
      {
        id: G.students,
        name: 'Studenti',
        joinRule: GroupJoinRule.desk_verified,
        validityKind: GroupValidityKind.document,
      },
      {
        id: G.members,
        name: 'Členové',
        joinRule: GroupJoinRule.membership,
        validityKind: GroupValidityKind.permanent,
      },
    ],
    priceLists: [
      list(1, A.tenis, 'Tenis', [
        [400, 320, 300],
        [550, 450, 420],
      ]),
      list(2, A.padel, 'Padel', [
        [600, 500, 480],
        [800, 650, 640],
      ]),
      list(3, A.badminton, 'Badminton', [
        [250, 200, 190],
        [350, 280, 270],
      ]),
    ],
    multiSport: [{ activityId: A.badminton, minutesPerCard: 60 }],
    refundTarget: RefundTarget.credit,
    // A made-up company: IČO 00000001 passes the checksum and belongs to no one.
    company: {
      legalName: 'Ukázkové sportovní centrum s.r.o.',
      ico: '00000001',
      dic: 'CZ00000001',
      addressLines: ['Ukázková 1', '602 00 Brno'],
      vatPayer: true,
    },
    series: series('UKA'),
    gatewayAccountId: id(8, 1),
    deskProfiles: desks,
    products,
    holdings,
    bookings: {
      id,
      courts: resources.map((r) => ({ activityId: r.activityIds[0] ?? A.tenis, resourceId: r.id, minutes: 60 })),
      profileIds: deskIds,
      customerProfileId: ownerProfileId(id),
    },
  }
}
