import {
  ActorKind,
  BookingEventKind,
  BookingPickMode,
  BookingStatus,
  Currency,
  DiscountKind,
  DuePartPurpose,
  GroupJoinRule,
  LedgerAccountKind,
  LedgerTransactionKind,
  NotificationKind,
  OrderLineKind,
  OrderStatus,
  PassUseKind,
  Prisma,
  ProductKind,
  ProductStatus,
  SportPreset,
  Tender,
} from '../../generated/prisma'
import {
  addDays,
  fromLocalDate,
  instantAt,
  LocalDate,
  subtractMonths,
  todayIn,
} from '../../src/catalogue/availability/local-time'
import { DEV_VOUCHER_CODE_PEPPER } from '../../src/config/schema'
import { GroupMembershipsService } from '../../src/pricing/customer-groups/group-memberships.service'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { periodEnd } from '../../src/products/memberships/membership-dates'
import { PassUsesService } from '../../src/products/passes/pass-uses.service'
import { ProductSalesService } from '../../src/products/sales/product-sales.service'
import { voucherCodeHash, voucherCodeLast4 } from '../../src/products/vouchers/voucher-code'
import { VoucherSpendService } from '../../src/products/vouchers/voucher-spend'
import { LedgerService } from '../../src/sales/ledger/ledger.service'
import { passSettlementEntries } from '../../src/sales/ledger/product-postings'
import { OrdersService } from '../../src/sales/orders/orders.service'
import { AllocatedPart } from '../../src/sales/payments/allocation'
import { PaymentPostingService } from '../../src/sales/payments/payment-posting.service'
import { BookingRows, bookingRows, BookingSeed, courtLookup, loadActors, writeBookings } from './booking.seed'
import { CATALOGUE_IDS } from './catalogue.seed'
import { CENTRE_IDS } from './centres.seed'
import { desk, inCentre, seedDeskProfile, Tx } from './customers.seed'
import { clearSeededLedger } from './ledger.seed'
import { markOtherReminders } from './notifications.seed'
import { closeMails, fixedPrice, issuingFor, JIH_SERIES, SeriesPlan, SilentMail } from './payments.seed'
import { PEOPLE_IDS, PRODUCT_IDS } from './people.ids'
import { PRICING_IDS } from './pricing.seed'
import { resetDeskProfiles } from './reception.seed'

const I = PRODUCT_IDS
const P = PEOPLE_IDS
const ACT = CATALOGUE_IDS.activities
const H = (hour: number): number => hour * 60
/** The pepper the api reads (`VOUCHER_CODE_PEPPER`, its dev default when unset), so the seeded code passes the gate. */
const seedVoucherPepper = (): Buffer =>
  Buffer.from(process.env.VOUCHER_CODE_PEPPER ?? DEV_VOUCHER_CODE_PEPPER, 'base64')
const VAT_RATE_BP = 2100
const SEVER_VAT_RATE_BP = 2300
/** 20 % and 10 %, in basis points. */
const JARO_BP = 2000
const LETO_BP = 1000
const JARO_MAX_USES = 50
const JARO_USED = 49
const DAYS_IN_ANY_MONTH = 28

/** Dev only, and named in `.wiki/dev-environment.md` so a tester can type them. Nothing real has them. */
export const SEEDED_CODES = {
  voucher: 'TEST-2026-DEV0-1000',
  jaro: 'JARO20-7KQ4M2XP9T3H',
  leto: 'LETO-4FX9M2KQ7T3H',
} as const

const SEEDED_CODE_IDS: readonly string[] = [I.jaroCode, I.letoCode]
const ENDED: readonly BookingStatus[] = [BookingStatus.cancelled, BookingStatus.expired]
const OWNED: readonly string[] = [
  I.mixPlayed1,
  I.mixPlayed2,
  I.expiredPlayed1,
  I.expiredPlayed2,
  I.expiredPlayed3,
  I.voucherBooking,
  I.freePlayed1,
  I.freePlayed2,
  I.evaUpcoming,
]
const orderIdOf = (id: string): string => `ab5e${id.slice(4)}`
/** The orders `JARO20`'s redemptions stand on: nothing was charged on them here, they only count the code's uses. */
const redeemedOrderId = (n: number): string => `ab6e0000-0000-4000-8000-${String(n).padStart(12, '0')}`

const unique = <T>(values: readonly T[]): T[] => [...new Set(values)]

/**
 * Takes every holding of the centre off the books, so a rerun after QE restores uses and value: the seeded ones and what a
 * person bought or drew. A sale's order goes whole. A booking that stood on a pass or a voucher goes with its money: a seeded
 * one is written back by its own seed, a person's is cancelled, since nothing stands behind it any more. Products stay, so
 * a person's own product keeps its row and loses only its sales.
 */
export async function clearHoldings(tx: Tx, centreId: string): Promise<void> {
  const accounts = await tx.ledgerAccount.findMany({
    where: { centreId, kind: { in: [LedgerAccountKind.pass, LedgerAccountKind.gift_voucher] } },
    select: { id: true },
  })
  const accountIds = accounts.map(({ id }) => id)
  const transactionsOnAccounts = async (): Promise<string[]> => {
    const rows = await tx.ledgerEntry.findMany({
      where: { accountId: { in: accountIds } },
      select: { transactionId: true },
      distinct: ['transactionId'],
      orderBy: { transactionId: 'asc' },
    })
    return rows.map(({ transactionId }) => transactionId)
  }
  const moved = await tx.ledgerEntry.findMany({
    where: { transactionId: { in: await transactionsOnAccounts() }, account: { kind: LedgerAccountKind.order } },
    select: { account: { select: { orderId: true } } },
  })
  // An entry with no booking holds on to its use and its membership, and a re-seed takes those back.
  await tx.attendance.deleteMany({
    where: { centreId, OR: [{ passUseId: { not: null } }, { membershipId: { not: null } }] },
  })
  const drawn = await tx.passUse.findMany({
    where: { centreId, bookingId: { not: null } },
    select: { booking: { select: { orderId: true } } },
  })
  const tendered = await tx.payment.findMany({
    where: {
      centreId,
      OR: [
        { giftVoucherId: { not: null } },
        { reservedVoucherId: { not: null } },
        { reservedAllowanceId: { not: null } },
      ],
    },
    select: { heldOrderId: true, parts: { select: { orderId: true } } },
  })
  const sales = await tx.order.findMany({
    where: { centreId, lines: { some: { kind: OrderLineKind.product } } },
    select: { id: true },
  })
  const saleIds = sales.map(({ id }) => id)
  const orderIds = unique([
    ...saleIds,
    ...moved.flatMap(({ account }) => (account.orderId === null ? [] : [account.orderId])),
    ...drawn.flatMap(({ booking }) => (booking === null ? [] : [booking.orderId])),
    ...tendered.flatMap(({ heldOrderId, parts }) => [
      ...(heldOrderId === null ? [] : [heldOrderId]),
      ...parts.map(({ orderId }) => orderId),
    ]),
  ])
  await tx.booking.updateMany({
    where: { centreId, orderId: { in: orderIds }, status: { notIn: [...ENDED] } },
    data: { status: BookingStatus.cancelled },
  })
  await tx.discountCodeRedemption.deleteMany({
    where: { centreId, OR: [{ orderId: { in: orderIds } }, { discountCodeId: { in: [...SEEDED_CODE_IDS] } }] },
  })
  await clearSeededLedger(tx, orderIds, [])
  const orderFree = await transactionsOnAccounts()
  await tx.ledgerEntry.deleteMany({ where: { transactionId: { in: orderFree } } })
  await tx.ledgerTransaction.deleteMany({ where: { id: { in: orderFree } } })
  await tx.ledgerAccount.deleteMany({ where: { id: { in: accountIds } } })
  await tx.notificationOutbox.deleteMany({ where: { centreId, kind: NotificationKind.membership_expiry } })
  await tx.customerGroupMembership.deleteMany({ where: { centreId, membershipId: { not: null } } })
  await tx.passUse.deleteMany({ where: { centreId } })
  await tx.passAllowance.deleteMany({ where: { centreId } })
  await tx.pass.deleteMany({ where: { centreId } })
  await tx.membership.deleteMany({ where: { centreId } })
  const vouchers = await tx.giftVoucher.findMany({ where: { centreId }, select: { documentId: true } })
  await tx.giftVoucher.deleteMany({ where: { centreId } })
  await tx.document.deleteMany({
    where: { id: { in: vouchers.flatMap(({ documentId }) => (documentId === null ? [] : [documentId])) } },
  })
  await tx.orderLine.deleteMany({ where: { orderId: { in: saleIds } } })
  await tx.orderDuePart.deleteMany({ where: { orderId: { in: saleIds } } })
  await tx.order.deleteMany({ where: { id: { in: saleIds } } })
  await tx.codeAttempt.deleteMany({ where: { centreId } })
}

/**
 * The first step of a seed run, before anything rewrites a booking a pass stands on or an order a holding names: every other
 * seed then runs as if no holding existed, so a member's price or a settled booking never leaks into what they write.
 */
export async function clearProductHoldings(client: ExtendedPrismaClient): Promise<void> {
  for (const centreId of [CENTRE_IDS.jih, CENTRE_IDS.sever, CENTRE_IDS.stena])
    await inCentre(client, centreId, (tx) => clearHoldings(tx, centreId), 120_000)
}

type ProductValues = Omit<Prisma.ProductUncheckedCreateInput, 'id' | 'centreId' | 'items'>

const NOT_A_MEMBERSHIP = {
  periodMonths: null,
  grantsGroupId: null,
  horizonDays: null,
  freeTimeActivityId: null,
  freeMinutesPerPeriod: null,
} as const

export const passValues = (
  name: string,
  priceMinor: number,
  validityMonths: number | null,
  extra: { soldOnline?: boolean; vatRateBp?: number } = {},
): ProductValues => ({
  kind: ProductKind.pass,
  status: ProductStatus.active,
  name,
  priceMinor,
  vatRateBp: extra.vatRateBp ?? VAT_RATE_BP,
  validityMonths,
  validUntilDate: null,
  ...NOT_A_MEMBERSHIP,
  voucherValueMinor: null,
  soldOnline: extra.soldOnline ?? true,
  soldAtDesk: true,
})

export const voucherValues = (name: string, priceMinor: number): ProductValues => ({
  kind: ProductKind.gift_voucher,
  status: ProductStatus.active,
  name,
  priceMinor,
  vatRateBp: 0,
  validityMonths: 12,
  validUntilDate: null,
  ...NOT_A_MEMBERSHIP,
  voucherValueMinor: priceMinor,
  soldOnline: true,
  soldAtDesk: true,
})

export const membershipValues = (
  name: string,
  priceMinor: number,
  periodMonths: number,
  extra: { horizonDays: number; freeTimeActivityId: string; freeMinutesPerPeriod: number } | null,
  grantsGroupId = PRICING_IDS.groups.clenove,
): ProductValues => ({
  kind: ProductKind.membership,
  status: ProductStatus.active,
  name,
  priceMinor,
  vatRateBp: VAT_RATE_BP,
  validityMonths: null,
  validUntilDate: null,
  periodMonths,
  grantsGroupId,
  horizonDays: extra?.horizonDays ?? null,
  freeTimeActivityId: extra?.freeTimeActivityId ?? null,
  freeMinutesPerPeriod: extra?.freeMinutesPerPeriod ?? null,
  voucherValueMinor: null,
  soldOnline: true,
  soldAtDesk: true,
})

interface ItemSeed {
  activityId: string
  uses: number
  minutesPerUse: number
}

export const hourly = (activityId: string, uses: number): ItemSeed => ({ activityId, uses, minutesPerUse: 60 })

const MIX_8_ITEMS: readonly ItemSeed[] = [hourly(ACT.squash, 5), hourly(I.sauna, 1), hourly(ACT.tenis, 2)]

/** A person's change to a seeded product goes back on a reseed; the items are written again, nothing names them. */
export async function writeProduct(
  tx: Tx,
  centreId: string,
  id: string,
  values: ProductValues,
  items: readonly ItemSeed[] = [],
): Promise<void> {
  await tx.product.upsert({ where: { id }, create: { id, centreId, ...values }, update: values })
  await tx.productPassItem.deleteMany({ where: { centreId, productId: id } })
  await tx.productPassItem.createMany({ data: items.map((item) => ({ centreId, productId: id, ...item })) })
}

/** "Sauna": a service with no courts, so it is left out of every picker and drawn from a pass at the desk. */
async function seedSauna(tx: Tx, centreId: string): Promise<void> {
  const values = {
    name: 'Sauna',
    sportPreset: SportPreset.sauna,
    customRacket: false,
    sortOrder: 6,
    slotMinutes: 60,
    minMinutes: 60,
    maxMinutes: 60,
    offeredMinutes: [60],
    horizonDays: 14,
    defaultPickMode: BookingPickMode.calendar,
    bookable: false,
    archivedAt: null,
  }
  await tx.activity.upsert({ where: { id: I.sauna }, create: { id: I.sauna, centreId, ...values }, update: values })
}

async function seedJihCatalogue(tx: Tx, centreId: string): Promise<void> {
  await seedSauna(tx, centreId)
  // The pricing seed writes the group as it was before this card: only a `membership` group can be a product's.
  await tx.customerGroup.update({
    where: { id: PRICING_IDS.groups.clenove },
    data: { joinRule: GroupJoinRule.membership },
  })
  await writeProduct(tx, centreId, I.mix8, passValues('Mix 8', 180_000, 6), MIX_8_ITEMS)
  await writeProduct(tx, centreId, I.squash10, passValues('Squash 10×', 290_000, 6), [hourly(ACT.squash, 10)])
  await writeProduct(tx, centreId, I.padelRano8, passValues('Padel ráno 8×', 240_000, 3, { soldOnline: false }), [
    hourly(ACT.padel, 8),
  ])
  await writeProduct(tx, centreId, I.mix8Next, passValues('Mix 8 2027', 180_000, 6), MIX_8_ITEMS)
  await writeProduct(tx, centreId, I.squash5Archived, passValues('Squash 5×', 150_000, 6), [hourly(ACT.squash, 5)])
  await writeProduct(
    tx,
    centreId,
    I.membershipYear,
    membershipValues('Členství roční', 480_000, 12, {
      horizonDays: 21,
      freeTimeActivityId: ACT.squash,
      freeMinutesPerPeriod: 120,
    }),
  )
  await writeProduct(tx, centreId, I.membershipMonth, membershipValues('Členství měsíční', 24_900, 1, null))
  await writeProduct(tx, centreId, I.voucher500, voucherValues('Poukaz 500 Kč', 50_000))
  await writeProduct(tx, centreId, I.voucher1000, voucherValues('Poukaz 1 000 Kč', 100_000))
  await writeProduct(tx, centreId, I.voucher2000, voucherValues('Poukaz 2 000 Kč', 200_000))
}

/** The March that has begun: today's year from 1 March on, else last year's. */
function lastMarch(today: LocalDate): { year: number; from: LocalDate; to: LocalDate } {
  const thisYear = Number(today.slice(0, 4))
  const year = today >= `${String(thisYear)}-03-01` ? thisYear : thisYear - 1
  return { year, from: `${String(year)}-03-01`, to: `${String(year)}-03-31` }
}

/** One code per rule, as the admin's route writes them; dates and archive kept in step. A person's change goes back. */
async function writeCode(
  tx: Tx,
  centreId: string,
  code: {
    id: string
    ruleId: string
    code: string
    activityId: string
    percentBp: number
    from: LocalDate | null
    to: LocalDate | null
    maxUses: number | null
  },
): Promise<void> {
  const dates = {
    validFrom: code.from === null ? null : fromLocalDate(code.from),
    validTo: code.to === null ? null : fromLocalDate(code.to),
    archivedAt: null,
  }
  const rule = { activityId: code.activityId, kind: DiscountKind.percent, value: code.percentBp, ...dates }
  await tx.discountRule.upsert({
    where: { id: code.ruleId },
    create: { id: code.ruleId, centreId, ...rule },
    update: rule,
  })
  const values = {
    discountRuleId: code.ruleId,
    code: code.code,
    maxUses: code.maxUses,
    maxUsesPerCustomer: null,
    version: 0,
    ...dates,
  }
  await tx.discountCode.upsert({ where: { id: code.id }, create: { id: code.id, centreId, ...values }, update: values })
}

/** `JARO20-…`: 20 % off Badminton, valid in March, 49 of 50 used. `LETO-…`: live now, 10 % on Squash, no limit. */
async function seedCodes(
  tx: Tx,
  centreId: string,
  { today, timezone, currency }: { today: LocalDate; timezone: string; currency: Currency },
): Promise<void> {
  const march = lastMarch(today)
  await writeCode(tx, centreId, {
    id: I.jaroCode,
    ruleId: I.jaroRule,
    code: SEEDED_CODES.jaro,
    activityId: ACT.badminton,
    percentBp: JARO_BP,
    from: march.from,
    to: march.to,
    maxUses: JARO_MAX_USES,
  })
  await writeCode(tx, centreId, {
    id: I.letoCode,
    ruleId: I.letoRule,
    code: SEEDED_CODES.leto,
    activityId: ACT.squash,
    percentBp: LETO_BP,
    from: null,
    to: null,
    maxUses: null,
  })
  await seedDeskProfile(tx, centreId, desk(I.monikaVrbova, 'Monika Vrbová', '+420604502001'))
  await resetDeskProfiles(tx, [I.monikaVrbova])
  const uses = Array.from({ length: JARO_USED }, (_, n) => ({
    orderId: redeemedOrderId(n + 1),
    at: instantAt(`${String(march.year)}-03-${String((n % DAYS_IN_ANY_MONTH) + 1).padStart(2, '0')}`, H(12), timezone),
  }))
  await tx.order.createMany({
    data: uses.map(({ orderId, at }) => ({
      id: orderId,
      centreId,
      customerProfileId: I.monikaVrbova,
      status: OrderStatus.settled,
      currency,
      createdAt: at,
    })),
    skipDuplicates: true,
  })
  await tx.discountCodeRedemption.createMany({
    data: uses.map(({ orderId, at }) => ({
      centreId,
      discountCodeId: I.jaroCode,
      orderId,
      customerProfileId: I.monikaVrbova,
      createdAt: at,
    })),
  })
}

interface ProductBooking extends BookingSeed {
  amountMinor: number
}

function productBookings(today: LocalDate, court: (activityId: string, name: string) => string): ProductBooking[] {
  const D = (n: number): LocalDate => addDays(today, n)
  const from = H(16)
  const squash = (name: string, minutes = 60) => ({
    activityId: ACT.squash,
    resourceId: court(ACT.squash, name),
    from,
    to: from + minutes,
  })
  const played = { story: 'played_unpaid', desk: false } as const
  const customer = { profileId: P.jihCustomer, ...played }
  const trusted = { profileId: P.jihTrusted, amountMinor: 16_000, ...played }
  return [
    { id: I.mixPlayed1, ...squash('Kurt 1'), date: D(-20), amountMinor: 30_000, ...customer },
    { id: I.mixPlayed2, ...squash('Kurt 1'), date: D(-16), amountMinor: 30_000, ...customer },
    { id: I.expiredPlayed1, ...squash('Kurt 2'), date: D(-150), amountMinor: 28_000, ...customer },
    { id: I.expiredPlayed2, ...squash('Kurt 2'), date: D(-120), amountMinor: 28_000, ...customer },
    { id: I.expiredPlayed3, ...squash('Kurt 2'), date: D(-90), amountMinor: 28_000, ...customer },
    {
      id: I.voucherBooking,
      activityId: ACT.badminton,
      resourceId: court(ACT.badminton, 'Kurt 2'),
      from,
      to: from + 60,
      profileId: P.jihCustomer,
      date: D(11),
      amountMinor: 40_000,
      story: 'unpaid',
      desk: false,
    },
    { id: I.freePlayed1, ...squash('Kurt 3', 30), date: D(-100), ...trusted },
    { id: I.freePlayed2, ...squash('Kurt 3', 30), date: D(-60), ...trusted },
    {
      id: I.evaUpcoming,
      ...squash('Kurt 2'),
      profileId: P.evaSvobodova,
      date: D(8),
      amountMinor: 32_000,
      story: 'unpaid',
      desk: true,
    },
  ]
}

export interface Context {
  tx: Tx
  centreId: string
  today: LocalDate
  timezone: string
  now: Date
  reception: { staffId: string; accountId: string }
  sales: ProductSalesService
  posting: PaymentPostingService
  ledger: LedgerService
  uses: PassUsesService
  spends: VoucherSpendService
  issuing: Awaited<ReturnType<typeof issuingFor>>
  mails: SilentMail[]
}

export const daysAgo = (ctx: Context, days: number): Date => instantAt(addDays(ctx.today, -days), H(10), ctx.timezone)

async function receiptOf(ctx: Context, payment: { id: string; customerProfileId: string }): Promise<void> {
  ctx.mails.push({
    document: await ctx.issuing.billing.issueReceipt(ctx.tx, { id: payment.id }),
    kind: NotificationKind.payment_receipt,
    recipientProfileId: payment.customerProfileId,
  })
}

/** A desk sale in the past, as `DeskProductSalesService` writes it: the order, the holding, the money, its receipt. */
export async function sell(
  ctx: Context,
  productId: string,
  profileId: string,
  how: { at: Date; tender: typeof Tender.cash | typeof Tender.card_terminal },
): Promise<string> {
  const { tx, reception, sales } = ctx
  const { at, tender } = how
  const actor = { kind: ActorKind.staff, staffId: reception.staffId }
  const product = await tx.product.findUniqueOrThrow({ where: { id: productId } })
  const sold = await sales.createOrder(tx, {
    profileId,
    product,
    staffId: reception.staffId,
    updatedBy: reception.accountId,
    now: at,
  })
  await sales.fulfil(tx, { orderId: sold.orderId, lineId: sold.lineId, actor, now: at })
  const { amountMinor } = sold
  const payment = await ctx.posting.recordPaid(tx, {
    tender,
    profileId,
    parts: [{ orderId: sold.orderId, orderDuePartId: sold.duePartId, bookingId: null, amountMinor }],
    amountMinor,
    roundingMinor: 0,
    tenderedMinor: tender === Tender.cash ? amountMinor : null,
    actor,
    updatedBy: reception.accountId,
    clientRequestId: null,
    testMode: false,
    paidAt: at,
  })
  await receiptOf(ctx, payment)
  return sold.lineId
}

export const passOfLine = async (ctx: Context, lineId: string): Promise<string> => {
  const { id } = await ctx.tx.pass.findFirstOrThrow({ where: { orderLineId: lineId }, select: { id: true } })
  return id
}

const chargePartOf = async (ctx: Context, bookingId: string, amountMinor: number): Promise<AllocatedPart> => {
  const orderId = orderIdOf(bookingId)
  const { id } = await ctx.tx.orderDuePart.findFirstOrThrow({
    where: { orderId, purpose: DuePartPurpose.charge },
    select: { id: true },
  })
  return { orderId, orderDuePartId: id, bookingId, amountMinor }
}

/** A future booking whose money is in: confirmed paid, with its event. */
async function markPaid(
  ctx: Context,
  bookingId: string,
  at: Date,
  actor: { actorKind: ActorKind; actorAccountId: string | null },
): Promise<void> {
  await ctx.tx.booking.update({
    where: { id: bookingId },
    data: { status: BookingStatus.confirmed_paid, payLater: false },
  })
  await ctx.tx.bookingEvent.create({
    data: {
      centreId: ctx.centreId,
      bookingId,
      kind: BookingEventKind.status_changed,
      fromStatus: BookingStatus.confirmed_unpaid,
      toStatus: BookingStatus.confirmed_paid,
      ...actor,
      createdAt: at,
    },
  })
}

/**
 * A pass covers a booking, as `ProductsTenders` posts it: one `pass_settlement` per booking, through the services' own lock,
 * value and version, so the allowance guard holds the seed to what the pass has.
 */
async function coverWithPass(
  ctx: Context,
  passId: string,
  booking: { id: string; coveredMinor: number; at: Date },
): Promise<void> {
  const { tx, uses, centreId } = ctx
  const { id: bookingId, coveredMinor, at } = booking
  const pass = await uses.lock(tx, passId)
  const allowance = pass.allowances.find((row) => row.activityId === ACT.squash)
  if (!allowance) throw new Error('A seeded pass covers Squash.')
  const valueMinor = await uses.valueOfDraw(tx, pass, allowance, 1)
  const actor = { kind: ActorKind.customer, staffId: null }
  const { orderDuePartId, orderId } = await chargePartOf(ctx, bookingId, coveredMinor)
  await ctx.ledger.post(tx, {
    kind: LedgerTransactionKind.pass_settlement,
    actor,
    occurredAt: at,
    entries: passSettlementEntries({
      orderId,
      duePart: { orderDuePartId, bookingId },
      passId,
      coveredMinor,
      valueMinor,
    }),
  })
  await uses.write(
    tx,
    allowance,
    { kind: PassUseKind.booking, delta: -1, bookingId, reason: null, clientRequestId: null },
    actor,
    centreId,
  )
  await tx.passUse.updateMany({ where: { bookingId }, data: { createdAt: at } })
}

/** A played court the pass settled: nothing is left to pay later. */
async function coverPlayed(
  ctx: Context,
  passId: string,
  booking: { id: string; coveredMinor: number; daysBack: number },
): Promise<void> {
  await coverWithPass(ctx, passId, { ...booking, at: daysAgo(ctx, booking.daysBack) })
  await ctx.tx.booking.update({ where: { id: booking.id }, data: { payLater: false } })
}

/** The day a period must start on to end on `lastDay`; the clamp at a month's end can move it by a day or two. */
export function saleDayEndingOn(lastDay: LocalDate, months: number): LocalDate {
  const first = addDays(subtractMonths(lastDay, months), -2)
  const candidates = [0, 1, 2, 3, 4].map((n) => addDays(first, n))
  return candidates.find((day) => periodEnd(day, months) === lastDay) ?? addDays(first, 3)
}

/** §12's test-customer: Mix 8 at 3, 1 and 2 left, the voucher at 600 of 1 000, and a Squash pass that ended yesterday. */
async function seedTestCustomer(ctx: Context): Promise<void> {
  const { tx, centreId, now, today, timezone } = ctx
  const profileId = P.jihCustomer
  const mix8Line = await sell(ctx, I.mix8, profileId, { at: daysAgo(ctx, 40), tender: Tender.card_terminal })
  const mix8 = await passOfLine(ctx, mix8Line)
  await coverPlayed(ctx, mix8, { id: I.mixPlayed1, coveredMinor: 30_000, daysBack: 20 })
  await coverPlayed(ctx, mix8, { id: I.mixPlayed2, coveredMinor: 30_000, daysBack: 16 })

  const soldOn = saleDayEndingOn(addDays(today, -1), 6)
  const expiredLine = await sell(ctx, I.squash5Archived, profileId, {
    at: instantAt(soldOn, H(10), timezone),
    tender: Tender.cash,
  })
  const expired = await passOfLine(ctx, expiredLine)
  await coverPlayed(ctx, expired, { id: I.expiredPlayed1, coveredMinor: 28_000, daysBack: 150 })
  await coverPlayed(ctx, expired, { id: I.expiredPlayed2, coveredMinor: 28_000, daysBack: 120 })
  await coverPlayed(ctx, expired, { id: I.expiredPlayed3, coveredMinor: 28_000, daysBack: 90 })

  const voucherLine = await sell(ctx, I.voucher1000, profileId, { at: daysAgo(ctx, 30), tender: Tender.cash })
  const { id: voucherId } = await tx.giftVoucher.update({
    where: { centreId_orderLineId: { centreId, orderLineId: voucherLine } },
    data: {
      codeHash: voucherCodeHash(SEEDED_CODES.voucher, seedVoucherPepper()),
      codeLast4: voucherCodeLast4(SEEDED_CODES.voucher),
    },
    select: { id: true },
  })
  const payment = await ctx.spends.spend(tx, voucherId, {
    profileId,
    parts: [await chargePartOf(ctx, I.voucherBooking, 40_000)],
    amountMinor: 40_000,
    actor: { kind: ActorKind.customer, staffId: null },
    updatedBy: null,
    clientRequestId: null,
    testMode: false,
    paidAt: now,
  })
  await receiptOf(ctx, payment)
  await markPaid(ctx, I.voucherBooking, now, { actorKind: ActorKind.customer, actorAccountId: null })
}

/** §12's test-customer-trusted: "Členství roční" ending in 7 days, unreminded, two of its four free half hours played. */
async function seedTrusted(ctx: Context): Promise<void> {
  const profileId = P.jihTrusted
  const soldOn = saleDayEndingOn(addDays(ctx.today, 7), 12)
  await sell(ctx, I.membershipYear, profileId, {
    at: instantAt(soldOn, H(10), ctx.timezone),
    tender: Tender.card_terminal,
  })
  const { id: passId } = await ctx.tx.pass.findFirstOrThrow({
    where: { holderProfileId: profileId, membershipId: { not: null } },
    select: { id: true },
  })
  await coverPlayed(ctx, passId, { id: I.freePlayed1, coveredMinor: 16_000, daysBack: 100 })
  await coverPlayed(ctx, passId, { id: I.freePlayed2, coveredMinor: 16_000, daysBack: 60 })
}

/**
 * Eva Svobodová at the desk: "Mix 8 2027" bought at 1 800 Kč before the repricing (XC-26: hers stays 225 Kč a use, a new sale
 * gets 250), and "Squash 10×" with a court still to play, so that pass refuses a void while test-customer's Mix 8 allows it.
 */
async function seedEva(ctx: Context): Promise<void> {
  const profileId = P.evaSvobodova
  await sell(ctx, I.mix8Next, profileId, { at: daysAgo(ctx, 35), tender: Tender.card_terminal })
  await ctx.tx.product.update({ where: { id: I.mix8Next }, data: { priceMinor: 200_000 } })
  const squashLine = await sell(ctx, I.squash10, profileId, { at: daysAgo(ctx, 5), tender: Tender.cash })
  const at = daysAgo(ctx, 1)
  await coverWithPass(ctx, await passOfLine(ctx, squashLine), { id: I.evaUpcoming, coveredMinor: 32_000, at })
  await markPaid(ctx, I.evaUpcoming, at, {
    actorKind: ActorKind.staff,
    actorAccountId: ctx.reception.accountId,
  })
}

/** What a seeded sale goes through: the services a desk sale runs, numbering in the seed's own order. */
export async function saleContext(
  tx: Tx,
  centreId: string,
  { now, reception, series }: { now: Date; reception: Context['reception']; series: SeriesPlan },
): Promise<Context> {
  const { timezone } = await tx.centre.findUniqueOrThrow({ where: { id: centreId }, select: { timezone: true } })
  const ledger = new LedgerService()
  const posting = new PaymentPostingService(ledger)
  // A sale's grant only takes the shared configuration lock from its scope, and a seed has no one to race.
  const scope = { lockSharedOn: () => Promise.resolve() }
  const groups = new GroupMembershipsService(scope as never, null as never, null as never, null as never)
  return {
    tx,
    centreId,
    today: todayIn(timezone, now),
    timezone,
    now,
    reception,
    sales: new ProductSalesService(new OrdersService(), ledger, groups),
    posting,
    ledger,
    uses: new PassUsesService(ledger),
    spends: new VoucherSpendService(ledger, posting),
    issuing: await issuingFor(tx, centreId, series),
    mails: [],
  }
}

async function seedJihProducts(tx: Tx, centreId: string, now: Date): Promise<void> {
  const { timezone, currency } = await tx.centre.findUniqueOrThrow({
    where: { id: centreId },
    select: { timezone: true, currency: true },
  })
  const today = todayIn(timezone, now)
  await seedJihCatalogue(tx, centreId)
  await seedCodes(tx, centreId, { today, timezone, currency })

  const seeds = productBookings(today, await courtLookup(tx))
  const actors = await loadActors(tx, seeds)
  const lookups = { now, timezone, currency }
  const all: BookingRows[] = seeds.map(({ amountMinor, ...seed }) =>
    bookingRows(centreId, lookups, actors, seed, fixedPrice(seed.id, amountMinor, seed.to - seed.from), orderIdOf),
  )
  await writeBookings(tx, centreId, all, OWNED, orderIdOf, now)

  const ctx = await saleContext(tx, centreId, { now, reception: actors.reception, series: JIH_SERIES })
  await seedTestCustomer(ctx)
  await seedTrusted(ctx)
  await seedEva(ctx)
  await tx.product.update({ where: { id: I.squash5Archived }, data: { status: ProductStatus.archived } })

  await ctx.issuing.numbers.settle(tx, now, timezone)
  await closeMails(tx, centreId, now, ctx.mails)
}

/** One pass and one voucher in EUR. Sold online too, as far as the products go: no gateway there is what offers nothing. */
async function seedSeverProducts(tx: Tx, centreId: string): Promise<void> {
  await writeProduct(tx, centreId, I.severPass, passValues('Tenis 5×', 6_000, 6, { vatRateBp: SEVER_VAT_RATE_BP }), [
    hourly(ACT.severTennis, 5),
  ])
  await writeProduct(tx, centreId, I.severVoucher, voucherValues('Poukaz 20 €', 2_000))
}

/**
 * Passes design §12, the last money seed, because its receipts number after credit's. Every crown is real: a sale goes
 * through the services a desk sale runs, its payment has its receipt, and a use is a `pass_settlement` with its row. Sales
 * are in the past, so only the voucher's 400 Kč falls on "Platby dne". Idempotent with `clearProductHoldings`, which runs
 * first and takes all of it back.
 */
export async function seedProducts(client: ExtendedPrismaClient): Promise<void> {
  const now = new Date()
  await inCentre(client, CENTRE_IDS.jih, (tx) => seedJihProducts(tx, CENTRE_IDS.jih, now), 120_000)
  await inCentre(client, CENTRE_IDS.sever, (tx) => seedSeverProducts(tx, CENTRE_IDS.sever))
  // This seed's upcoming bookings need their `skipped` reminder too, or the next sweep would remind them.
  await markOtherReminders(client, now)
}
