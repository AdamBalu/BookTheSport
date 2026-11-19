import {
  ActorKind,
  BillingDocumentKind,
  BookingPickMode,
  CheckInMethod,
  Country,
  GroupJoinRule,
  GroupMembershipSource,
  GroupValidityKind,
  LedgerTransactionKind,
  PassUseKind,
  RefundTarget,
  SportPreset,
  StaffRole,
  Tender,
} from '../../generated/prisma'
import { addDays, fromLocalDate, instantAt } from '../../src/catalogue/availability/local-time'
import {
  closeMails,
  CompanySeed,
  seedCompanyAndSeries,
  seedTestGateway,
  SeriesPlan,
} from '../../src/platform/trials/sample/sample-billing'
import { activity, CatalogueSeed, seedCentreCatalogue } from '../../src/platform/trials/sample/sample-catalogue'
import { desk, DeskProfile, seedDeskProfile } from '../../src/platform/trials/sample/sample-customers'
import { hourly, membershipValues, passValues, writeProduct } from '../../src/platform/trials/sample/sample-products'
import { Context, daysAgo, passOfLine, saleContext, sell } from '../../src/platform/trials/sample/sample-sales'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { deskDrawEntries } from '../../src/sales/ledger/product-postings'
import { CENTRE_IDS } from './centres.seed'
import { inCentre, Tx } from './customers.seed'
import {
  ACTIVE_STAFF_DATES,
  ProfileSeed,
  seedProfile,
  TEST_IDENTITIES,
  testCustomerAt,
  TestUsername,
} from './identities.seed'
import { seedSeal, STENA_MERCHANT } from './payments.seed'
import { saleDayEndingOn } from './products.seed'
import { resetDeskProfiles } from './reception.seed'

const CENTRE = CENTRE_IDS.stena
const id = (kind: number, n: number): string =>
  `57e40000-0000-4000-8000-0000000${String(kind)}${String(n).padStart(4, '0')}`

/**
 * Fixed ids of what the seed names. A pass and a membership have none, as they come out of a real sale: read them by holder
 * and product.
 */
export const STENA_IDS = {
  activities: { bouldering: id(1, 1), lezeni: id(1, 2) },
  schedule: id(2, 1),
  products: { tenEntries: id(3, 1), oneEntry: id(3, 2), monthMembership: id(3, 3) },
  groups: { students: id(4, 1), members: id(4, 2) },
  profiles: {
    /** test-customer: "10 vstupů" with 7 of 10 left, and a verified student status. */
    customer: id(5, 1),
    /** A pass ending soon beside "Měsíční členství": a scan asks. */
    hana: id(5, 2),
    /** Only a pass that has ended: a scan finds nothing to take. */
    filip: id(5, 3),
    /** Today's list: took an entry from a pass, and another scan says "already today". */
    ondrej: id(5, 4),
    /** Today's list: took an entry on a membership. */
    karolina: id(5, 5),
  },
  gatewayAccount: id(6, 1),
  entryRequests: { ondrej: id(7, 1), karolina: id(7, 2) },
} as const
const I = STENA_IDS

/**
 * Dev only, and named in `.wiki/dev-environment.md`, so a tester can scan them without a phone. Nothing real has them. They
 * have the shape of `POST /me/entry-code`'s token, which answers a code already stored.
 */
export const STENA_ENTRY_CODES = {
  customer: 'stena-test-customer-entry-code-000000000000',
  hana: 'stena-hana-nova-entry-code-0000000000000000',
  filip: 'stena-filip-konecny-entry-code-000000000000',
  ondrej: 'stena-ondrej-maly-entry-code-00000000000000',
  karolina: 'stena-karolina-vesela-entry-code-0000000000',
} as const

const H = (hour: number): number => hour * 60
const WEEK = Object.fromEntries(
  [1, 2, 3, 4, 5, 6, 7].map((weekday) => [weekday, { opensMinute: H(8), closesMinute: H(22) }]),
)
const ENTRY_MINUTES: [number, number, number] = [60, 60, 120]

const CATALOGUE: CatalogueSeed = {
  centreId: CENTRE,
  activities: [
    {
      ...activity(
        I.activities.bouldering,
        'Bouldering',
        ENTRY_MINUTES,
        [60],
        BookingPickMode.calendar,
        SportPreset.climbing,
      ),
      bookable: false,
    },
    {
      ...activity(
        I.activities.lezeni,
        'Lezení na laně',
        ENTRY_MINUTES,
        [60],
        BookingPickMode.calendar,
        SportPreset.climbing,
      ),
      bookable: false,
    },
  ],
  resources: [],
  addOns: [],
  scheduleId: I.schedule,
  week: WEEK,
  holidays: [],
  closure: null,
}

const COMPANY: CompanySeed = {
  legalName: 'Boulder Stěna s.r.o.',
  ico: '27082440',
  dic: 'CZ27082440',
  addressLines: ['Skalní 3', '612 00 Brno'],
  country: Country.CZ,
  vatPayer: true,
}

const SERIES: SeriesPlan = {
  [BillingDocumentKind.receipt]: { pattern: 'STE-{YYYY}-{NNNNNN}', first: 1 },
  [BillingDocumentKind.invoice]: { pattern: 'SFA{YYYY}-{NNNN}', first: 1 },
  [BillingDocumentKind.credit_note]: { pattern: 'SOD{YYYY}-{NNNN}', first: 1 },
}

const STAFF: readonly { username: TestUsername; role: StaffRole }[] = [
  { username: 'test-reception', role: StaffRole.reception },
  { username: 'test-centre-admin', role: StaffRole.centre_admin },
]

const CUSTOMER: ProfileSeed = testCustomerAt(I.profiles.customer, CENTRE)

const DESK_PROFILES: readonly DeskProfile[] = [
  desk(I.profiles.hana, 'Hana Nová', '+420604700102'),
  desk(I.profiles.filip, 'Filip Konečný', '+420604700103'),
  desk(I.profiles.ondrej, 'Ondřej Malý', '+420604700104'),
  desk(I.profiles.karolina, 'Karolína Veselá', '+420604700105'),
]

/** 1 900 Kč for 10 entries. */
const TEN_ENTRIES_MINOR = 190_000
const ONE_ENTRY_MINOR = 22_000
const MONTH_MEMBERSHIP_MINOR = 149_000
const VALIDITY_MONTHS = 6
const STUDENT_FROM_DAYS_AGO = 30
const STUDENT_UNTIL_DAYS = 200
/** Hana's pass ends soon, Filip's has ended. */
const HANA_PASS_ENDS_IN_DAYS = 5
const FILIP_PASS_ENDED_DAYS_AGO = 10
const CUSTOMER_VISITS_DAYS_AGO: readonly number[] = [21, 14, 7]

/** test-reception and test-centre-admin as active staff of the centre; answers the reception. */
export async function seedStaff(tx: Tx, centreId: string = CENTRE): Promise<Context['reception']> {
  const members = new Map<TestUsername, { staffId: string; accountId: string }>()
  for (const { username, role } of STAFF) {
    const { id: accountId } = await tx.userAccount.findUniqueOrThrow({
      where: { keycloakSubject: TEST_IDENTITIES[username].subject },
      select: { id: true },
    })
    const data = { role, canRefund: false, canExport: false, deactivatedAt: null, ...ACTIVE_STAFF_DATES }
    const { id: staffId } = await tx.staffMember.upsert({
      where: { centreId_userAccountId: { centreId, userAccountId: accountId } },
      create: { centreId, userAccountId: accountId, ...data },
      update: data,
      select: { id: true },
    })
    members.set(username, { staffId, accountId })
  }
  const reception = members.get('test-reception')
  if (!reception) throw new Error('The seeded staff has a reception.')
  return reception
}

async function seedPeople(tx: Tx): Promise<void> {
  const { id: accountId } = await tx.userAccount.findUniqueOrThrow({
    where: { keycloakSubject: TEST_IDENTITIES['test-customer'].subject },
    select: { id: true },
  })
  await seedProfile(tx, CUSTOMER, { 'test-customer': accountId })
  for (const profile of DESK_PROFILES) await seedDeskProfile(tx, CENTRE, profile)
  const profileIds = Object.values(I.profiles)
  await resetDeskProfiles(tx, profileIds)
  // A code a person's `POST /me/entry-code` made goes back too, and no two rows can hold one in between.
  await tx.customerProfile.updateMany({ where: { id: { in: profileIds } }, data: { entryToken: null } })
  for (const key of Object.keys(STENA_ENTRY_CODES) as (keyof typeof STENA_ENTRY_CODES)[]) {
    await tx.customerProfile.update({
      where: { id: I.profiles[key] },
      data: { entryToken: STENA_ENTRY_CODES[key] },
    })
  }
}

async function seedGroups(tx: Tx): Promise<void> {
  const groups = [
    {
      id: I.groups.students,
      name: 'Studenti',
      joinRule: GroupJoinRule.desk_verified,
      validityKind: GroupValidityKind.document,
      sortOrder: 1,
    },
    {
      id: I.groups.members,
      name: 'Členové',
      joinRule: GroupJoinRule.membership,
      validityKind: GroupValidityKind.permanent,
      sortOrder: 2,
    },
  ]
  for (const { id: groupId, ...values } of groups) {
    const data = { ...values, archivedAt: null }
    await tx.customerGroup.upsert({
      where: { id: groupId },
      create: { id: groupId, centreId: CENTRE, ...data },
      update: data,
    })
  }
}

async function seedProducts(tx: Tx): Promise<void> {
  const { bouldering } = I.activities
  await writeProduct(tx, CENTRE, I.products.tenEntries, passValues('10 vstupů', TEN_ENTRIES_MINOR, VALIDITY_MONTHS), [
    hourly(bouldering, 10),
  ])
  await writeProduct(
    tx,
    CENTRE,
    I.products.oneEntry,
    passValues('1 vstup', ONE_ENTRY_MINOR, null, { soldOnline: false }),
    [hourly(bouldering, 1)],
  )
  await writeProduct(
    tx,
    CENTRE,
    I.products.monthMembership,
    membershipValues('Měsíční členství', MONTH_MEMBERSHIP_MINOR, 1, null, I.groups.members),
  )
}

/** A visit with no booking, as the desk's draw posts it: the use, with its value out of the pass. Answers the use's uid. */
export async function drawVisit(ctx: Context, passId: string, clientRequestId: string, at: Date): Promise<string> {
  const { tx, uses, ledger, reception, centreId } = ctx
  const pass = await uses.lock(tx, passId)
  const [allowance] = pass.allowances
  if (!allowance) throw new Error('A seeded pass has a service.')
  const actor = { kind: ActorKind.staff, staffId: reception.staffId }
  await ledger.post(tx, {
    kind: LedgerTransactionKind.pass_settlement,
    actor,
    occurredAt: at,
    entries: deskDrawEntries(passId, await uses.valueOfDraw(tx, pass, allowance, 1)),
  })
  const uid = await uses.write(
    tx,
    allowance,
    { kind: PassUseKind.desk_visit, delta: -1, bookingId: null, reason: null, clientRequestId },
    actor,
    centreId,
  )
  await tx.passUse.updateMany({ where: { uid }, data: { createdAt: at } })
  return uid
}

const soldTenEntries = async (ctx: Context, profileId: string, at: Date): Promise<string> =>
  passOfLine(ctx, await sell(ctx, I.products.tenEntries, profileId, { at, tender: Tender.card_terminal }))

const soldEndingOn = (ctx: Context, lastDay: string): Date =>
  instantAt(saleDayEndingOn(lastDay, VALIDITY_MONTHS), H(10), ctx.timezone)

async function seedStudentStatus(ctx: Context, profileId: string): Promise<void> {
  const { tx, today, centreId, reception, now } = ctx
  const where = { customerProfileId: profileId, groupId: I.groups.students }
  const [seeded, ...later] = await tx.customerGroupMembership.findMany({
    where,
    select: { id: true },
    orderBy: { id: 'asc' },
  })
  // A later row (a tester's re-verification) is revoked, so the seeded one fits the overlap exclusion.
  await tx.customerGroupMembership.updateMany({
    where: { id: { in: later.map((row) => row.id) }, revokedAt: null },
    data: { revokedAt: now },
  })
  const values = {
    source: GroupMembershipSource.desk_verified,
    validFrom: fromLocalDate(addDays(today, -STUDENT_FROM_DAYS_AGO)),
    validUntil: fromLocalDate(addDays(today, STUDENT_UNTIL_DAYS)),
    revokedAt: null,
    grantedByStaffId: reception.staffId,
    deletedAt: null,
  }
  if (seeded) await tx.customerGroupMembership.update({ where: { id: seeded.id }, data: values })
  else await tx.customerGroupMembership.create({ data: { centreId, ...where, ...values } })
}

async function seedTestCustomer(ctx: Context): Promise<void> {
  const profileId = I.profiles.customer
  const passId = await soldTenEntries(ctx, profileId, daysAgo(ctx, 30))
  for (const [n, days] of CUSTOMER_VISITS_DAYS_AGO.entries())
    await drawVisit(ctx, passId, id(8, n + 1), daysAgo(ctx, days))
  await seedStudentStatus(ctx, profileId)
}

/** Earlier today, however early the seed runs: an entry never falls on yesterday or after the seed's `now`. */
export const earlierToday = (ctx: Context, minutes: number): Date => {
  const dayStart = instantAt(ctx.today, 0, ctx.timezone).getTime()
  return new Date(Math.max(dayStart, ctx.now.getTime() - minutes * 60_000))
}

export const writeEntry = async (
  ctx: Context,
  profileId: string,
  source: { activityId?: string; passUseId?: string; membershipId?: string },
  { clientRequestId, at }: { clientRequestId: string; at: Date },
): Promise<void> => {
  const { tx, today, centreId, reception } = ctx
  const { id: personId } = await tx.person.findFirstOrThrow({
    where: { customerProfileId: profileId, relation: 'self' },
    select: { id: true },
  })
  await tx.attendance.create({
    data: {
      ...source,
      centreId,
      personId,
      day: fromLocalDate(today),
      method: CheckInMethod.desk_scan,
      checkedInAt: at,
      staffId: reception.staffId,
      clientRequestId,
      updatedBy: reception.accountId,
    },
  })
}

/** Two earlier entries, of neither Hana, Filip nor test-customer: an entry today would answer a scan "already today". */
async function seedTodaysEntries(ctx: Context): Promise<void> {
  const { ondrej, karolina } = I.profiles
  const fromPass = { clientRequestId: I.entryRequests.ondrej, at: earlierToday(ctx, 95) }
  const passId = await soldTenEntries(ctx, ondrej, daysAgo(ctx, 14))
  const passUseId = await drawVisit(ctx, passId, fromPass.clientRequestId, fromPass.at)
  await writeEntry(ctx, ondrej, { activityId: I.activities.bouldering, passUseId }, fromPass)

  const at = daysAgo(ctx, 10)
  await sell(ctx, I.products.monthMembership, karolina, { at, tender: Tender.cash })
  const { id: membershipId } = await ctx.tx.membership.findFirstOrThrow({
    where: { customerProfileId: karolina },
    select: { id: true },
  })
  await writeEntry(
    ctx,
    karolina,
    { membershipId },
    { clientRequestId: I.entryRequests.karolina, at: earlierToday(ctx, 40) },
  )
}

async function seedHoldings(ctx: Context): Promise<void> {
  const { today } = ctx
  await seedTestCustomer(ctx)
  const { hana, filip } = I.profiles
  await soldTenEntries(ctx, hana, soldEndingOn(ctx, addDays(today, HANA_PASS_ENDS_IN_DAYS)))
  await sell(ctx, I.products.monthMembership, hana, { at: daysAgo(ctx, 5), tender: Tender.card_terminal })
  await soldTenEntries(ctx, filip, soldEndingOn(ctx, addDays(today, -FILIP_PASS_ENDED_DAYS_AGO)))
  await seedTodaysEntries(ctx)
}

/**
 * Centre modules design §13, after every other seed: a centre with Rezervace, Poukazy, Kredit and Benefitní karty off, whose
 * customers enter by a scan. In its own file and on its own ids, so no other centre's row changes. Every sale goes through
 * the services a desk sale runs; `clearProductHoldings`, the first step of a run, has taken all of them back, entries too.
 */
export async function seedStena(client: ExtendedPrismaClient): Promise<void> {
  const now = new Date()
  await inCentre(
    client,
    CENTRE,
    async (tx) => {
      const { timezone } = await tx.centre.findUniqueOrThrow({ where: { id: CENTRE }, select: { timezone: true } })
      const reception = await seedStaff(tx)
      await seedPeople(tx)
      await seedCentreCatalogue(tx, CATALOGUE, timezone)
      await seedGroups(tx)
      await seedProducts(tx)
      // A new centre refunds to credit, and this one has no Kredit: the console would read "Vypnuto, ale" on it (§5).
      await tx.cancellationPolicy.updateMany({
        where: { centreId: CENTRE, archivedAt: null },
        data: { refundTarget: RefundTarget.original_method },
      })
      await seedCompanyAndSeries(tx, CENTRE, COMPANY, SERIES)
      await seedTestGateway(tx, CENTRE, { id: I.gatewayAccount, ...STENA_MERCHANT }, now, seedSeal)
      const ctx = await saleContext(tx, CENTRE, { now, reception, series: SERIES })
      await seedHoldings(ctx)
      await ctx.issuing.numbers.settle(tx, now, timezone)
      await closeMails(tx, CENTRE, now, ctx.mails)
    },
    120_000,
  )
}
