import {
  ActorKind,
  BookingEventKind,
  BookingStatus,
  Currency,
  DuePartPurpose,
  LedgerAccountKind,
  LedgerTransactionKind,
  NotificationKind,
  OrderLineKind,
  OutboxStatus,
  Payment,
  PaymentProvider,
  PaymentStatus,
  RefundReason,
  RefundStatus,
  RefundTarget,
  Tender,
} from '../../generated/prisma'
import { addDays, instantAt, LocalDate, subtractMonths, todayIn } from '../../src/catalogue/availability/local-time'
import { outboxRow } from '../../src/notifications/outbox'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { CreditService } from '../../src/sales/credit/credit.service'
import { expiresOn } from '../../src/sales/credit/credit-rules'
import { CreditSpendService } from '../../src/sales/credit/credit-spend.service'
import { CreditTopUpsService } from '../../src/sales/credit/credit-top-ups.service'
import { LedgerService } from '../../src/sales/ledger/ledger.service'
import {
  adjustmentEntries,
  creditExpiryEntries,
  EntryDraft,
  LedgerActor,
  postLedger,
  refundEntries,
} from '../../src/sales/ledger/posting'
import { OrderLineDraft } from '../../src/sales/orders/order-lines'
import { AllocatedPart } from '../../src/sales/payments/allocation'
import { PaymentPostingService } from '../../src/sales/payments/payment-posting.service'
import { RefundWriter } from '../../src/sales/refunds/refund-writer.service'
import { BookingRows, bookingRows, BookingSeed, courtLookup, loadActors, writeBookings } from './booking.seed'
import { CATALOGUE_IDS } from './catalogue.seed'
import { CENTRE_IDS } from './centres.seed'
import { desk, DeskProfile, inCentre, seedDeskProfile, Tx } from './customers.seed'
import { clearSeededLedger } from './ledger.seed'
import { markOtherReminders } from './notifications.seed'
import { closeMails, fixedPrice, issuingFor, JIH_SERIES, PAYMENT_SEED_IDS, SilentMail } from './payments.seed'
import { CHECK_IN_IDS, CREDIT_IDS, PEOPLE_IDS } from './people.ids'
import { resetDeskProfiles } from './reception.seed'

const I = CREDIT_IDS
const P = PEOPLE_IDS
const ACT = CATALOGUE_IDS.activities
const H = (hour: number): number => hour * 60
const DAY_MS = 24 * 3_600_000
const VAT_RATE_BP = 2100
const RULE_MONTHS = 12
/** The last day of "a warning due": always inside the 30 days, which a plain 11 months is not after a 31-day month. */
const WARNING_DUE_IN_DAYS = 25
const WARNING_SENT_DAYS_AGO = 31
const ENDED: readonly BookingStatus[] = [BookingStatus.cancelled, BookingStatus.expired]

const OWNED: readonly string[] = [
  I.customerSquash,
  I.customerBadminton,
  I.customerCancelled,
  I.customerMixed,
  I.evaBooking,
  I.evaAddOns,
  I.debtNoShow,
]
const orderIdOf = (id: string): string => `cc5e${id.slice(4)}`

const DESK_PROFILES: readonly DeskProfile[] = [
  desk(I.warningDue, 'Roman Šťastný', '+420604501001', 'roman.stastny@example.com'),
  desk(I.lapsed, 'Marcela Holubová', '+420604501002', 'marcela.holubova@example.com'),
  desk(I.lapsesNext, 'Zdeněk Kolář', '+420604501003', 'zdenek.kolar@example.com'),
  desk(I.noEmail, 'Bohumil Říha', '+420604501004'),
  desk(I.smallBalance, 'Ivana Bartošová', '+420604501005', 'ivana.bartosova@example.com'),
]

/** Everyone whose balance this seed decides: their accounts are written back whole on every run. */
const CREDIT_PROFILES: readonly string[] = [
  P.jihCustomer,
  P.evaSvobodova,
  P.jihDebt,
  CHECK_IN_IDS.filipNovotny,
  ...DESK_PROFILES.map(({ id }) => id),
]

interface Context {
  tx: Tx
  centreId: string
  now: Date
  today: LocalDate
  timezone: string
  currency: Currency
  reception: { staffId: string; accountId: string }
  topUps: CreditTopUpsService
  spends: CreditSpendService
  posting: PaymentPostingService
  issuing: Awaited<ReturnType<typeof issuingFor>>
  mails: SilentMail[]
}

/** Credit design §10: jih's whole rule set, sever's presets in EUR. A person's change in the settings goes back on a reseed. */
async function seedSettings(client: ExtendedPrismaClient): Promise<void> {
  await inCentre(client, CENTRE_IDS.jih, (tx) =>
    tx.centreSettings.update({
      where: { centreId: CENTRE_IDS.jih },
      data: {
        creditTopUpPresetsMinor: [50_000, 100_000, 200_000, 500_000],
        creditCustomAmountAllowed: true,
        creditCustomMinMinor: 10_000,
        creditCustomMaxMinor: 2_000_000,
        creditExpiryMonths: RULE_MONTHS,
        creditPayoutAllowed: false,
      },
    }),
  )
  await inCentre(client, CENTRE_IDS.sever, (tx) =>
    tx.centreSettings.update({
      where: { centreId: CENTRE_IDS.sever },
      data: {
        creditTopUpPresetsMinor: [1_000, 2_000, 5_000],
        creditCustomAmountAllowed: false,
        creditCustomMinMinor: null,
        creditCustomMaxMinor: null,
        creditExpiryMonths: null,
        creditPayoutAllowed: false,
      },
    }),
  )
}

const transactionsOn = async (tx: Tx, accountIds: readonly string[]): Promise<string[]> => {
  const entries = await tx.ledgerEntry.findMany({
    where: { accountId: { in: [...accountIds] } },
    select: { transactionId: true },
    distinct: ['transactionId'],
    orderBy: { transactionId: 'asc' },
  })
  return entries.map(({ transactionId }) => transactionId)
}

/**
 * Takes these profiles' balances back to nothing, so a rerun posts on empty accounts. Every order that moved their credit
 * or holds a reservation on it goes whole: a person's top-up is deleted, and a person's booking paid from it is cancelled,
 * since nothing would stand behind it any more. What moved the money with no order goes too.
 */
async function clearBalances(tx: Tx, centreId: string): Promise<void> {
  const profiles = [...CREDIT_PROFILES]
  const accounts = await tx.ledgerAccount.findMany({
    where: { centreId, kind: LedgerAccountKind.customer_credit, customerProfileId: { in: profiles } },
    select: { id: true },
  })
  const accountIds = accounts.map(({ id }) => id)
  const touched = await tx.ledgerEntry.findMany({
    where: { transactionId: { in: await transactionsOn(tx, accountIds) }, account: { kind: LedgerAccountKind.order } },
    select: { account: { select: { orderId: true } } },
  })
  const reserved = await tx.payment.findMany({
    where: { centreId, customerProfileId: { in: profiles }, creditReservedMinor: { gt: 0 } },
    select: { heldOrderId: true },
  })
  const orders = [
    ...new Set([
      ...touched.flatMap(({ account }) => (account.orderId === null ? [] : [account.orderId])),
      ...reserved.flatMap(({ heldOrderId }) => (heldOrderId === null ? [] : [heldOrderId])),
    ]),
  ]
  await tx.booking.updateMany({
    where: { orderId: { in: orders }, id: { notIn: [...OWNED] }, status: { notIn: [...ENDED] } },
    data: { status: BookingStatus.cancelled },
  })
  await clearSeededLedger(tx, orders, [])
  const orderFree = await transactionsOn(tx, accountIds)
  await tx.ledgerEntry.deleteMany({ where: { transactionId: { in: orderFree } } })
  await tx.ledgerTransaction.deleteMany({ where: { id: { in: orderFree } } })
  const topUpOrders = await tx.order.findMany({
    where: { id: { in: orders }, bookings: { none: {} } },
    select: { id: true },
  })
  const topUpOrderIds = topUpOrders.map(({ id }) => id)
  await tx.orderLine.deleteMany({ where: { orderId: { in: topUpOrderIds } } })
  await tx.orderDuePart.deleteMany({ where: { orderId: { in: topUpOrderIds } } })
  await tx.order.deleteMany({ where: { id: { in: topUpOrderIds } } })
  await tx.notificationOutbox.deleteMany({
    where: { centreId, kind: NotificationKind.credit_expiry_warning, recipientProfileId: { in: profiles } },
  })
}

/** Priced by hand, so the wallet's figures hold whichever day this falls on and whatever list a person published. */
interface CreditBooking extends BookingSeed {
  amountMinor: number
  addOn?: { id: string; amountMinor: number }
  /** The half of the price kept as a fee, taken from the payment. */
  feeMinor?: number
}

function creditBookings(today: LocalDate, court: (activityId: string, name: string) => string): CreditBooking[] {
  const D = (n: number): LocalDate => addDays(today, n)
  const from = H(14)
  const to = H(15)
  const squash = (name: string) => ({ activityId: ACT.squash, resourceId: court(ACT.squash, name), from, to })
  const padel = (name: string) => ({ activityId: ACT.padel, resourceId: court(ACT.padel, name), from, to })
  const played = { story: 'played_unpaid', desk: false } as const
  return [
    {
      id: I.customerBadminton,
      activityId: ACT.badminton,
      resourceId: court(ACT.badminton, 'Kurt 1'),
      from,
      to,
      profileId: P.jihCustomer,
      date: D(-13),
      amountMinor: 27_500,
      ...played,
    },
    {
      id: I.customerSquash,
      ...squash('Kurt 2'),
      profileId: P.jihCustomer,
      date: D(-6),
      amountMinor: 37_000,
      ...played,
    },
    // Paid at the desk, then cancelled by the customer at half (`cancelCustomerBooking`).
    {
      id: I.customerCancelled,
      ...squash('Kurt 1'),
      profileId: P.jihCustomer,
      date: D(-9),
      amountMinor: 37_000,
      feeMinor: 18_500,
      story: 'paid',
      desk: true,
    },
    // The 400 Kč of §10, future: 300 from credit and 100 by card (`seedMixedBooking`).
    {
      id: I.customerMixed,
      ...padel('Kurt 2'),
      profileId: P.jihCustomer,
      date: D(9),
      amountMinor: 40_000,
      story: 'unpaid',
      desk: false,
    },
    { id: I.evaBooking, ...squash('Kurt 3'), profileId: P.evaSvobodova, date: D(-19), amountMinor: 25_000, ...played },
    {
      id: I.evaAddOns,
      ...squash('Kurt 3'),
      profileId: P.evaSvobodova,
      date: D(-11),
      amountMinor: 25_000,
      addOn: { id: CATALOGUE_IDS.addOns.squashRacket, amountMinor: 5_000 },
      ...played,
    },
    // BKG-13 at the desk: the card's 400 Kč fee, the balance a quarter of it.
    {
      id: I.debtNoShow,
      ...padel('Kurt 1'),
      profileId: I.smallBalance,
      date: D(-9),
      amountMinor: 40_000,
      story: 'no_show_unpaid',
      desk: true,
    },
  ]
}

const pricedLines = ({ id, amountMinor, addOn, from, to }: CreditBooking): OrderLineDraft[] => [
  ...fixedPrice(id, amountMinor, to - from),
  ...(addOn === undefined
    ? []
    : [
        {
          kind: OrderLineKind.add_on,
          bookingId: id,
          addOnId: addOn.id,
          priceListId: null,
          priceRowId: null,
          customerGroupId: null,
          label: null,
          quantity: 1,
          unitPriceMinor: addOn.amountMinor,
          amountMinor: addOn.amountMinor,
          vatRateBp: VAT_RATE_BP,
        },
      ]),
]

/** A fee line beside the price, as a cancellation writes it: no due part, because the payment already holds it. */
const feeLines = (centreId: string, { id, feeMinor }: CreditBooking): BookingRows['lines'] =>
  feeMinor === undefined
    ? []
    : [
        {
          centreId,
          orderId: orderIdOf(id),
          bookingId: id,
          kind: OrderLineKind.cancellation_fee,
          quantity: 1,
          unitPriceMinor: feeMinor,
          amountMinor: feeMinor,
          vatRateBp: VAT_RATE_BP,
        },
      ]

const daysAgo = (ctx: Context, days: number, hour = 10): Date =>
  instantAt(addDays(ctx.today, -days), H(hour), ctx.timezone)

async function receiptOf(ctx: Context, payment: { id: string; customerProfileId: string }): Promise<void> {
  ctx.mails.push({
    document: await ctx.issuing.billing.issueReceipt(ctx.tx, { id: payment.id }),
    kind: NotificationKind.payment_receipt,
    recipientProfileId: payment.customerProfileId,
  })
}

/**
 * A gateway payment that went through, on jih's pinned account with an id of its own. The account is born on the row
 * (`payment_gateway_tender`), so it goes through `settle` as `applyPaid` does, not `recordPaid`.
 */
async function gatewayPaid(
  ctx: Context,
  input: {
    profileId: string
    parts: readonly AllocatedPart[]
    amountMinor: number
    at: Date
    testMode: boolean
    transactionId: string
    channel?: string
    heldOrderId?: string
    creditReservedMinor?: number
  },
): Promise<Payment> {
  const { tx, centreId, currency } = ctx
  const { profileId, parts, amountMinor, at, testMode } = input
  const payment = await tx.payment.create({
    data: {
      centreId,
      customerProfileId: profileId,
      gatewayAccountId: PAYMENT_SEED_IDS.gatewayAccount,
      provider: PaymentProvider.comgate,
      providerTransactionId: input.transactionId,
      channel: input.channel ?? null,
      heldOrderId: input.heldOrderId ?? null,
      creditReservedMinor: input.creditReservedMinor ?? 0,
      tender: Tender.gateway,
      status: PaymentStatus.created,
      amountMinor,
      currency,
      testMode,
    },
  })
  await tx.paymentPart.createMany({ data: parts.map((part) => ({ centreId, paymentId: payment.id, ...part })) })
  await ctx.posting.settle(tx, payment, parts, { kind: ActorKind.customer, staffId: null }, at)
  return payment
}

/** A real top-up order with no booking and its `credit_top_up`, as the desk and the gateway both leave one. */
async function topUpOrder(
  ctx: Context,
  profileId: string,
  amountMinor: number,
  at: Date,
  staff: Context['reception'] | null,
): Promise<AllocatedPart> {
  const actor: LedgerActor = staff
    ? { kind: ActorKind.staff, staffId: staff.staffId }
    : { kind: ActorKind.customer, staffId: null }
  const order = await ctx.topUps.create(ctx.tx, {
    profileId,
    amountMinor,
    createdByStaffId: staff?.staffId ?? null,
    updatedBy: staff?.accountId ?? null,
    now: at,
  })
  await ctx.topUps.charge(ctx.tx, { ...order, profileId, amountMinor }, actor, at)
  return { orderId: order.orderId, orderDuePartId: order.duePartId, bookingId: null, amountMinor }
}

/** Cash at the desk, with its receipt. Never in test mode (§10: the seed plants no test money). */
async function deskTopUp(ctx: Context, profileId: string, amountMinor: number, at: Date): Promise<void> {
  const { reception } = ctx
  const part = await topUpOrder(ctx, profileId, amountMinor, at, reception)
  const payment = await ctx.posting.recordPaid(ctx.tx, {
    tender: Tender.cash,
    profileId,
    parts: [part],
    amountMinor,
    roundingMinor: 0,
    tenderedMinor: amountMinor,
    actor: { kind: ActorKind.staff, staffId: reception.staffId },
    updatedBy: reception.accountId,
    clientRequestId: null,
    testMode: false,
    paidAt: at,
  })
  await receiptOf(ctx, payment)
}

/** Online, with its receipt. Not test money either, though jih's account is in test mode: going live voids none of it. */
async function onlineTopUp(
  ctx: Context,
  profileId: string,
  amountMinor: number,
  at: Date,
  how: { transactionId: string; channel?: string },
): Promise<void> {
  const part = await topUpOrder(ctx, profileId, amountMinor, at, null)
  await receiptOf(ctx, await gatewayPaid(ctx, { profileId, parts: [part], amountMinor, at, testMode: false, ...how }))
}

const chargePartOf = async (ctx: Context, bookingId: string, amountMinor: number): Promise<AllocatedPart> => {
  const orderId = orderIdOf(bookingId)
  const { id } = await ctx.tx.orderDuePart.findFirstOrThrow({
    where: { orderId, purpose: DuePartPurpose.charge },
    select: { id: true },
  })
  return { orderId, orderDuePartId: id, bookingId, amountMinor }
}

/** A draw through `CreditSpendService`, whose lock and `available` check hold the seed to what the account has. */
async function spendOn(
  ctx: Context,
  profileId: string,
  bookingId: string,
  money: { amountMinor: number; at: Date; testMode?: boolean },
): Promise<void> {
  const { amountMinor, at } = money
  const payment = await ctx.spends.spend(ctx.tx, {
    profileId,
    parts: [await chargePartOf(ctx, bookingId, amountMinor)],
    amountMinor,
    actor: { kind: ActorKind.customer, staffId: null },
    updatedBy: null,
    clientRequestId: null,
    testMode: money.testMode ?? false,
    paidAt: at,
  })
  await receiptOf(ctx, payment)
}

const notPayLater = (ctx: Context, bookingId: string): Promise<unknown> =>
  ctx.tx.booking.update({ where: { id: bookingId }, data: { payLater: false } })

/**
 * The 400 Kč of §10: a gateway payment that drew 300 from credit when it was paid, in test mode like every payment on jih's
 * account today, so both receipts read `TEST-…`. The credit stays spent at go-live: only a top-up is test money.
 */
async function seedMixedBooking(ctx: Context): Promise<void> {
  const { tx, centreId } = ctx
  const bookingId = I.customerMixed
  const at = daysAgo(ctx, 1)
  await spendOn(ctx, P.jihCustomer, bookingId, { amountMinor: 30_000, at, testMode: true })
  const payment = await gatewayPaid(ctx, {
    profileId: P.jihCustomer,
    parts: [await chargePartOf(ctx, bookingId, 10_000)],
    amountMinor: 10_000,
    at,
    testMode: true,
    transactionId: 'SEED-CREDIT-MIXED',
    heldOrderId: orderIdOf(bookingId),
    creditReservedMinor: 30_000,
  })
  await receiptOf(ctx, payment)
  await tx.booking.update({
    where: { id: bookingId },
    data: { status: BookingStatus.confirmed_paid, payLater: false },
  })
  await tx.bookingEvent.create({
    data: {
      centreId,
      bookingId,
      kind: BookingEventKind.status_changed,
      fromStatus: BookingStatus.confirmed_unpaid,
      toStatus: BookingStatus.confirmed_paid,
      actorKind: ActorKind.customer,
      createdAt: at,
    },
  })
}

/**
 * "Vrácení storna": a customer's own cancellation at half, as the walk posts it: the other half back to credit, the charge
 * written down by what that reopened, the credit note. No strike, because the seeded no-show already holds test-customer
 * one below the rule, and test-customer stays free to book.
 */
async function cancelCustomerBooking(ctx: Context, at: Date): Promise<void> {
  const { tx, centreId } = ctx
  const bookingId = I.customerCancelled
  const amountMinor = 18_500
  const { orderId, orderDuePartId } = await chargePartOf(ctx, bookingId, amountMinor)
  const actor: LedgerActor = { kind: ActorKind.customer, staffId: null }
  const post = async (kind: LedgerTransactionKind, entries: EntryDraft[]): Promise<string> => {
    const posted = await postLedger(tx, { kind, actor, occurredAt: at, entries })
    if (posted === null) throw new Error('A seeded refund posts an amount.')
    return posted.transactionId
  }
  const ledgerTransactionId = await post(
    LedgerTransactionKind.refund,
    refundEntries(
      { orderId, bookingId, amountMinor, shares: [{ orderDuePartId, amountMinor }] },
      { creditProfileId: P.jihCustomer },
      0,
    ),
  )
  await post(
    LedgerTransactionKind.order_adjustment,
    adjustmentEntries(orderId, { orderDuePartId, bookingId }, 0 - amountMinor),
  )
  const payment = await tx.payment.findFirstOrThrow({
    where: { parts: { some: { bookingId } } },
    select: { id: true, customerProfileId: true },
  })
  const { id } = await tx.refund.create({
    data: {
      centreId,
      orderId,
      paymentId: payment.id,
      bookingId,
      ledgerTransactionId,
      actorKind: ActorKind.customer,
      target: RefundTarget.credit,
      tender: null,
      status: RefundStatus.accepted,
      reason: RefundReason.customer_cancelled,
      amountMinor,
      acceptedAt: at,
    },
    select: { id: true },
  })
  await receiptOf(ctx, payment)
  ctx.mails.push({
    document: await ctx.issuing.billing.issueCreditNote(tx, { id }),
    kind: NotificationKind.refund_issued,
    recipientProfileId: payment.customerProfileId,
  })
  await tx.booking.update({ where: { id: bookingId }, data: { status: BookingStatus.cancelled } })
  await tx.bookingEvent.create({
    data: {
      centreId,
      bookingId,
      kind: BookingEventKind.status_changed,
      fromStatus: BookingStatus.confirmed_paid,
      toStatus: BookingStatus.cancelled,
      actorKind: ActorKind.customer,
      details: { feeMinor: amountMinor },
      createdAt: at,
    },
  })
}

/** 2 000 in, 275 and 370 out, 185 back, 300 out: the drawing's 1 240 Kč, with the drawing's kinds of row. */
async function seedTestCustomer(ctx: Context): Promise<void> {
  const profileId = P.jihCustomer
  await onlineTopUp(ctx, profileId, 200_000, daysAgo(ctx, 20), {
    transactionId: 'SEED-CREDIT-TOPUP-GPAY',
    channel: 'google_pay',
  })
  await spendOn(ctx, profileId, I.customerBadminton, { amountMinor: 27_500, at: daysAgo(ctx, 14) })
  await notPayLater(ctx, I.customerBadminton)
  await cancelCustomerBooking(ctx, daysAgo(ctx, 10))
  await spendOn(ctx, profileId, I.customerSquash, { amountMinor: 37_000, at: daysAgo(ctx, 7) })
  await notPayLater(ctx, I.customerSquash)
  await seedMixedBooking(ctx)
}

/** Eva's card: 1 000 online, 250 for a booking, 120 for the add-on and part of a booking whose rest she paid in cash. */
async function seedEva(ctx: Context): Promise<void> {
  const profileId = P.evaSvobodova
  await onlineTopUp(ctx, profileId, 100_000, daysAgo(ctx, 25), { transactionId: 'SEED-CREDIT-TOPUP-EVA' })
  await spendOn(ctx, profileId, I.evaBooking, { amountMinor: 25_000, at: daysAgo(ctx, 20) })
  await notPayLater(ctx, I.evaBooking)
  const at = daysAgo(ctx, 12)
  await spendOn(ctx, profileId, I.evaAddOns, { amountMinor: 12_000, at })
  const { reception } = ctx
  const cash = await ctx.posting.recordPaid(ctx.tx, {
    tender: Tender.cash,
    profileId,
    parts: [await chargePartOf(ctx, I.evaAddOns, 18_000)],
    amountMinor: 18_000,
    roundingMinor: 0,
    tenderedMinor: 18_000,
    actor: { kind: ActorKind.staff, staffId: reception.staffId },
    updatedBy: reception.accountId,
    clientRequestId: null,
    testMode: false,
    paidAt: at,
  })
  await receiptOf(ctx, cash)
  await notPayLater(ctx, I.evaAddOns)
}

/** A warning in the state the send worker leaves it, under the key `credit-expiry` looks up. */
async function plantSentWarning(
  ctx: Context,
  profileId: string,
  warning: { lastDay: LocalDate; balanceMinor: number; sentAt: Date },
): Promise<void> {
  const { lastDay, balanceMinor, sentAt } = warning
  await ctx.tx.notificationOutbox.create({
    data: {
      ...outboxRow({
        centreId: ctx.centreId,
        recipientProfileId: profileId,
        language: 'cs',
        kind: NotificationKind.credit_expiry_warning,
        dedupeIds: [profileId, lastDay],
        payload: { expiresOn: lastDay, balanceMinor },
        sendAfter: sentAt,
      }),
      status: OutboxStatus.sent,
      sentAt,
    },
  })
}

/**
 * CRD-5's four people. An expiry date runs from the last movement or visit (credit design §2.8), so each person's own
 * top-up on that date stands for "last visit": no court in last year's calendar is needed for it.
 */
async function seedExpiry(ctx: Context): Promise<void> {
  const { tx, today } = ctx
  const noon = (date: LocalDate): Date => instantAt(date, H(12), ctx.timezone)
  const thirteenMonthsAgo = subtractMonths(today, 13)
  const lastDay = expiresOn(thirteenMonthsAgo, RULE_MONTHS)

  await deskTopUp(ctx, I.warningDue, 50_000, noon(subtractMonths(addDays(today, WARNING_DUE_IN_DAYS), RULE_MONTHS)))

  await deskTopUp(ctx, I.lapsed, 50_000, noon(thirteenMonthsAgo))
  const warnedOn = addDays(lastDay, -WARNING_SENT_DAYS_AGO)
  await plantSentWarning(ctx, I.lapsed, { lastDay, balanceMinor: 50_000, sentAt: noon(warnedOn) })
  await postLedger(tx, {
    kind: LedgerTransactionKind.credit_expiry,
    actor: { kind: ActorKind.system, staffId: null },
    occurredAt: noon(addDays(lastDay, 1)),
    entries: creditExpiryEntries(I.lapsed, 50_000),
  })

  await deskTopUp(ctx, I.lapsesNext, 30_000, noon(thirteenMonthsAgo))
  const sentAt = new Date(ctx.now.getTime() - WARNING_SENT_DAYS_AGO * DAY_MS)
  await plantSentWarning(ctx, I.lapsesNext, { lastDay, balanceMinor: 30_000, sentAt })

  await deskTopUp(ctx, I.noEmail, 20_000, noon(subtractMonths(today, 14)))
}

async function seedJihCredit(tx: Tx, centreId: string, now: Date): Promise<void> {
  const { timezone, currency } = await tx.centre.findUniqueOrThrow({
    where: { id: centreId },
    select: { timezone: true, currency: true },
  })
  await clearBalances(tx, centreId)
  for (const profile of DESK_PROFILES) await seedDeskProfile(tx, centreId, profile)
  await resetDeskProfiles(
    tx,
    DESK_PROFILES.map(({ id }) => id),
  )

  const today = todayIn(timezone, now)
  const seeds = creditBookings(today, await courtLookup(tx))
  const actors = await loadActors(tx, seeds)
  const lookups = { now, timezone, currency }
  const all: BookingRows[] = seeds.map((seed) => {
    const rows = bookingRows(centreId, lookups, actors, seed, pricedLines(seed), orderIdOf)
    return { ...rows, lines: [...rows.lines, ...feeLines(centreId, seed)] }
  })
  await writeBookings(tx, centreId, all, OWNED, orderIdOf, now)

  const ledger = new LedgerService()
  const credit = new CreditService()
  const posting = new PaymentPostingService(ledger)
  const ctx: Context = {
    tx,
    centreId,
    now,
    today,
    timezone,
    currency,
    reception: actors.reception,
    // Only a payout writes a refund, and the seed plants none.
    topUps: new CreditTopUpsService(credit, ledger, null as unknown as RefundWriter),
    spends: new CreditSpendService(credit, posting),
    posting,
    issuing: await issuingFor(tx, centreId, JIH_SERIES),
    mails: [],
  }
  await seedTestCustomer(ctx)
  await seedEva(ctx)
  await seedExpiry(ctx)
  // BKG-13: below their seeded 150 Kč fee, and the desk's 100 against 400. BKG-7's test-customer-limited keeps nothing.
  await deskTopUp(ctx, P.jihDebt, 10_000, daysAgo(ctx, 3))
  await deskTopUp(ctx, I.smallBalance, 10_000, daysAgo(ctx, 11))
  // "Platby dne": today, by test-reception.
  await deskTopUp(ctx, CHECK_IN_IDS.filipNovotny, 100_000, now)

  await ctx.issuing.numbers.settle(tx, now, timezone)
  await closeMails(tx, centreId, now, ctx.mails)
}

/**
 * Credit design §10, the last money seed, because its receipts number after the payments seed's. Every crown is real: a
 * `Payment`, its parts and its receipt, over the services the app posts through. Idempotent: the balances it decides are
 * written back whole. It plants no test money and no warning that is still to go out.
 */
export async function seedCredit(client: ExtendedPrismaClient): Promise<void> {
  await seedSettings(client)
  const now = new Date()
  await inCentre(client, CENTRE_IDS.jih, (tx) => seedJihCredit(tx, CENTRE_IDS.jih, now), 120_000)
  // Again here: the notifications seed ran before the money seeds wrote their upcoming bookings, so a first run left the
  // payments seed's Squash without its `skipped` reminder, to go out at the next sweep and to differ on the second run.
  await markOtherReminders(client, now)
}
