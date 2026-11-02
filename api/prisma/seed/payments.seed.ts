import {
  ActorKind,
  BillingDocument,
  BillingDocumentKind,
  BookingEventKind,
  BookingStatus,
  Country,
  DuePartPurpose,
  LedgerTransactionKind,
  NotificationKind,
  NotificationOutcome,
  NumberSeries,
  OrderLineKind,
  OutboxStatus,
  PaymentProvider,
  PaymentStatus,
  RefundReason,
  RefundStatus,
  RefundTarget,
  Tender,
} from '../../generated/prisma'
import { lateCancelRule, strikesOf, strikesSince } from '../../src/booking/bookings/strikes'
import { addDays, LocalDate, todayIn } from '../../src/catalogue/availability/local-time'
import { AppConfigService } from '../../src/config/app-config.service'
import { outboxRow } from '../../src/notifications/outbox'
import { GatewaySecretCipher } from '../../src/payments/gateway-account/gateway-secret.cipher'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { BillingService } from '../../src/sales/billing/billing.service'
import { localYearOf } from '../../src/sales/billing/default-number-series'
import { formatNumber } from '../../src/sales/billing/number-pattern'
import { NumberSeriesService } from '../../src/sales/billing/number-series.service'
import { owedRows } from '../../src/sales/ledger/balances'
import { adjustmentEntries, EntryDraft, LedgerActor, postLedger, refundEntries } from '../../src/sales/ledger/posting'
import { OrderLineDraft } from '../../src/sales/orders/order-lines'
import { seedDefaultNumberSeries } from './billing.seed'
import { BookingRows, bookingRows, BookingSeed, courtLookup, loadActors, writeBookings } from './booking.seed'
import { CATALOGUE_IDS } from './catalogue.seed'
import { CENTRE_IDS } from './centres.seed'
import { inCentre, Tx } from './customers.seed'
import { SeededPaymentFacts } from './ledger.seed'
import { CUSTOMER_DATA_IDS, PEOPLE_IDS } from './people.ids'

/** `fa500000-…`: fixed ids of this seed's bookings; each booking's order is the id with the prefix `fa5e`. */
const bookingId = (n: number): string => `fa500000-0000-4000-8000-${String(n).padStart(12, '0')}`
const orderIdOf = (id: string): string => `fa5e${id.slice(4)}`

/** The rows §9 of the payments design names; tests and specs address them by these ids. */
export const PAYMENT_SEED_IDS = {
  gatewayAccount: 'fa510000-0000-4000-8000-000000000001',
  squashByCard: bookingId(1),
  deskCash: [bookingId(11), bookingId(12), bookingId(13)],
  deskTerminal: [bookingId(21), bookingId(22)],
  refundedToCredit: bookingId(31),
  refundNeedsCheck: bookingId(32),
  refundFailed: bookingId(33),
  playedUnpaid: bookingId(41),
  anonymisedFee: bookingId(42),
} as const
const I = PAYMENT_SEED_IDS
const OWNED: readonly string[] = [
  I.squashByCard,
  ...I.deskCash,
  ...I.deskTerminal,
  I.refundedToCredit,
  I.refundNeedsCheck,
  I.refundFailed,
  I.playedUnpaid,
  I.anonymisedFee,
]

/** The simulator's merchants (`FAKE_COMGATE_ACCOUNTS`). Nothing real has them. */
const JIH_MERCHANT = { merchantId: 'fake-merchant-1', secret: 'fake-secret-1-not-real' } as const
export const STENA_MERCHANT = { merchantId: 'fake-merchant-2', secret: 'fake-secret-2-not-real' } as const
/** `.example.env`'s keyring entry, which Joi refuses in stage and production: a seeded secret opens only with it. */
const SEEDED_KEY_REF = 'dev-placeholder'
const SEEDED_KEY = 'REVWLU9OTFktUEFZTUVOVC1LRVktTk9ULVNFQ1JFVCE='

export type SeriesPlan = Readonly<Record<BillingDocumentKind, { pattern: string; first: number }>>

export const JIH_SERIES: SeriesPlan = {
  [BillingDocumentKind.receipt]: { pattern: 'JIH-{YYYY}-{NNNNNN}', first: 123 },
  [BillingDocumentKind.invoice]: { pattern: 'F{YYYY}-{NNNN}', first: 33 },
  [BillingDocumentKind.credit_note]: { pattern: 'O{YYYY}-{NNNN}', first: 1 },
}
const SEVER_SERIES: SeriesPlan = {
  [BillingDocumentKind.receipt]: { pattern: 'SEV-{YYYY}-{NNNNNN}', first: 1 },
  [BillingDocumentKind.invoice]: { pattern: 'SF{YYYY}-{NNNN}', first: 1 },
  [BillingDocumentKind.credit_note]: { pattern: 'SO{YYYY}-{NNNN}', first: 1 },
}

export interface CompanySeed {
  legalName: string
  ico: string
  dic: string
  addressLines: string[]
  country: Country
  vatPayer: boolean
}

const JIH_COMPANY: CompanySeed = {
  legalName: 'Sportcentrum Jih s.r.o.',
  ico: '87654321',
  dic: 'CZ87654321',
  addressLines: ['Jižní 12', '140 00 Praha 4'],
  country: Country.CZ,
  vatPayer: true,
}
const SEVER_COMPANY: CompanySeed = {
  legalName: 'Sportcentrum Sever s.r.o.',
  ico: '35757442',
  dic: 'SK2020123456',
  addressLines: ['Severná 5', '811 01 Bratislava'],
  country: Country.SK,
  vatPayer: true,
}

const INVOICE_BUYER = {
  companyName: 'Firma s.r.o.',
  ico: '12345678',
  dic: 'CZ12345678',
  addressLines: ['Průmyslová 5', '100 00 Praha 10'],
}

const ACT = CATALOGUE_IDS.activities
const P = PEOPLE_IDS
const DAY_MS = 24 * 3_600_000
const H = (hour: number): number => hour * 60
const VAT_RATE_BP = 2100
/** Before customer-data's anonymisation, three years back. */
const ANONYMISED_FEE_DAYS_AGO = -1_200

export interface SilentMail {
  document: BillingDocument
  kind: NotificationKind
  recipientProfileId: string
}

/**
 * Hands `BillingService` the numbers in the seed's own order. A seeded document keeps its number from run to run, because
 * `clearSeededLedger` freed it; `nextNumber` only goes up, so `next` never moves the series, and `settle` does once, at the
 * end. A number a person's document holds is skipped.
 */
class SeededNumbers {
  private readonly cursor = new Map<BillingDocumentKind, number>()
  private readonly highest = new Map<BillingDocumentKind, number>()

  constructor(
    private readonly series: readonly NumberSeries[],
    private readonly plan: SeriesPlan,
    private readonly taken: Set<string>,
  ) {
    for (const kind of Object.values(BillingDocumentKind)) this.cursor.set(kind, plan[kind].first)
  }

  startAt(kind: BillingDocumentKind, n: number): void {
    this.cursor.set(kind, n)
  }

  next(
    _tx: unknown,
    kind: BillingDocumentKind,
    issuedAt: Date,
    timezone: string,
  ): Promise<{ seriesId: string; number: string }> {
    const row = this.series.find((series) => series.kind === kind)
    if (!row) throw new Error(`The centre has no ${kind} number series.`)
    const year = localYearOf(issuedAt, timezone)
    let n = this.cursor.get(kind) ?? this.plan[kind].first
    while (this.taken.has(formatNumber(row.pattern, year, n))) n += 1
    const number = formatNumber(row.pattern, year, n)
    this.taken.add(number)
    this.cursor.set(kind, n + 1)
    this.highest.set(kind, Math.max(this.highest.get(kind) ?? 0, n))
    return Promise.resolve({ seriesId: row.id, number })
  }

  /** Where each series continues: past every number issued here, and never below where a person left it this year. */
  async settle(tx: Tx, now: Date, timezone: string): Promise<void> {
    const year = localYearOf(now, timezone)
    for (const row of this.series) {
      const reached = Math.max(this.plan[row.kind].first, (this.highest.get(row.kind) ?? 0) + 1)
      await tx.numberSeries.update({
        where: { id: row.id },
        data: year > row.year ? { year, nextNumber: reached } : { nextNumber: Math.max(row.nextNumber, reached) },
      })
    }
  }
}

/** The company, and the centre's own patterns over the default series. */
export async function seedCompanyAndSeries(
  tx: Tx,
  centreId: string,
  company: CompanySeed,
  plan: SeriesPlan,
): Promise<void> {
  await tx.centreCompany.upsert({ where: { centreId }, create: { centreId, ...company }, update: company })
  for (const kind of Object.values(BillingDocumentKind)) {
    const data = { pattern: plan[kind].pattern }
    await tx.numberSeries.update({ where: { centreId_kind: { centreId, kind } }, data })
  }
}

/** After every seed's clear: what is still numbered then is a person's, and every other number is free again. */
export async function issuingFor(
  tx: Tx,
  centreId: string,
  plan: SeriesPlan,
): Promise<{ numbers: SeededNumbers; billing: BillingService }> {
  const series = await tx.numberSeries.findMany({ where: { centreId } })
  const kept = await tx.billingDocument.findMany({ where: { centreId }, select: { number: true } })
  const numbers = new SeededNumbers(series, plan, new Set(kept.map((document) => document.number)))
  // Only a staff invoice writes an audit entry, and the seed's is the customer's.
  return { numbers, billing: new BillingService(numbers as unknown as NumberSeriesService, null as never) }
}

/** A centre on a simulator's merchant, in test mode. A person's connected account is archived. */
export async function seedTestGateway(
  tx: Tx,
  centreId: string,
  { id, merchantId, secret }: { id: string; merchantId: string; secret: string },
  now: Date,
): Promise<string> {
  await tx.paymentGatewayAccount.updateMany({
    where: { centreId, archivedAt: null, id: { not: id } },
    data: { archivedAt: now },
  })
  const provider = PaymentProvider.comgate
  const config = {
    payments: {
      secretKeys: new Map([[SEEDED_KEY_REF, Buffer.from(SEEDED_KEY, 'base64')]]),
      secretKeyId: SEEDED_KEY_REF,
    },
  } as unknown as AppConfigService
  const { ciphertext, keyRef } = new GatewaySecretCipher(config).encrypt({ centreId, provider, merchantId }, secret)
  const values = {
    provider,
    merchantId,
    secretCiphertext: ciphertext,
    keyRef,
    testMode: true,
    wentLiveAt: null,
    archivedAt: null,
  }
  await tx.paymentGatewayAccount.upsert({ where: { id }, create: { id, centreId, ...values }, update: values })
  return id
}

/** A fixed price, so §9's figures hold whichever day this falls on and whatever list a person published. */
export const fixedPrice = (id: string, amountMinor: number, minutes: number): OrderLineDraft[] => [
  {
    kind: OrderLineKind.court_time,
    bookingId: id,
    addOnId: null,
    priceListId: null,
    priceRowId: null,
    customerGroupId: null,
    label: null,
    quantity: minutes,
    unitPriceMinor: amountMinor,
    amountMinor,
    vatRateBp: VAT_RATE_BP,
  },
]

interface MoneySeed extends BookingSeed {
  amountMinor: number
  payment?: SeededPaymentFacts
}

interface StaffRow {
  staffId: string
  accountId: string
}

interface JihContext {
  centreId: string
  now: Date
  today: LocalDate
  reception: StaffRow
  refundStaff: StaffRow
  gatewayAccountId: string
}

function moneySeeds(ctx: JihContext, court: (activityId: string, name: string) => string): MoneySeed[] {
  const { now, today, reception, refundStaff, gatewayAccountId } = ctx
  const yesterday = new Date(now.getTime() - DAY_MS)
  const D = (n: number): LocalDate => addDays(today, n)
  const padel = (from: number): Pick<MoneySeed, 'activityId' | 'resourceId' | 'from' | 'to'> => ({
    activityId: ACT.padel,
    resourceId: court(ACT.padel, 'Kurt 2'),
    from: H(from),
    to: H(from + 1),
  })
  const desk = (id: string, from: number, amountMinor: number, payment: SeededPaymentFacts): MoneySeed => ({
    id,
    ...padel(from),
    profileId: P.martinKratky,
    date: D(7),
    story: 'paid',
    desk: true,
    amountMinor,
    payment,
  })
  const online = (id: string, from: number, amountMinor: number, transactionId: string): MoneySeed => ({
    id,
    ...padel(from),
    profileId: P.jihWatch,
    date: D(8),
    story: 'paid',
    desk: false,
    amountMinor,
    payment: {
      tender: Tender.gateway,
      staffId: null,
      at: yesterday,
      gateway: { accountId: gatewayAccountId, transactionId },
    },
  })
  const [cash1, cash2, cash3] = I.deskCash
  const [terminal1, terminal2] = I.deskTerminal
  const cash = { tender: Tender.cash, staffId: reception.staffId, at: now }
  const terminal = { tender: Tender.card_terminal, staffId: refundStaff.staffId, at: now }
  return [
    // A held 400 CZK Squash paid by card: test mode, so a TEST-… receipt (plan P9).
    {
      ...online(I.squashByCard, 12, 40_000, 'SEED-SQUASH-CARD'),
      activityId: ACT.squash,
      resourceId: court(ACT.squash, 'Kurt 6'),
      date: D(5),
    },
    // Desk today: 3 cash, 1 200 CZK, by test-reception; 2 terminal, 700 CZK, by test-reception-refund.
    desk(cash1, 8, 40_000, cash),
    desk(cash2, 9, 40_000, cash),
    desk(cash3, 10, 40_000, cash),
    desk(terminal1, 11, 30_000, terminal),
    desk(terminal2, 12, 40_000, terminal),
    // Taken yesterday, so it stays out of today's figures; a refund to credit is no row of the day either way.
    {
      ...desk(I.refundedToCredit, 8, 40_000, { tender: Tender.cash, staffId: refundStaff.staffId, at: yesterday }),
      date: D(8),
    },
    online(I.refundNeedsCheck, 9, 30_000, 'SEED-REFUND-NEEDS-CHECK'),
    online(I.refundFailed, 10, 35_000, 'SEED-REFUND-FAILED'),
    // Charge-part debt: a played, unpaid pay-later booking of test-customer-trusted (§13 item 10).
    {
      id: I.playedUnpaid,
      activityId: ACT.tenis,
      resourceId: court(ACT.tenis, 'Kurt 4'),
      profileId: P.jihTrusted,
      date: D(-4),
      from: H(10),
      to: H(11),
      story: 'played_unpaid',
      desk: false,
      amountMinor: 40_000,
    },
    // "Nezaplaceno": an open no-show fee on the profile customer-data anonymised, from before it was anonymised.
    {
      id: I.anonymisedFee,
      activityId: ACT.padel,
      resourceId: court(ACT.padel, 'Kurt 1'),
      profileId: CUSTOMER_DATA_IDS.anonymised,
      date: D(ANONYMISED_FEE_DAYS_AGO),
      from: H(10),
      to: H(11),
      story: 'no_show_unpaid',
      desk: true,
      amountMinor: 30_000,
    },
  ]
}

/**
 * A staff refund of a whole paid booking that was then cancelled, as the walk posts it: the refund and the write-down of
 * what it reopened. A `failed` one also carries its reversal: the money is back on the order, overpaid, for "Vrátit znovu".
 */
async function seedRefund(
  tx: Tx,
  ctx: JihContext,
  rows: BookingRows,
  refund: { target: RefundTarget; tender: Tender | null; status: RefundStatus; reason: RefundReason },
): Promise<string> {
  const { booking } = rows
  const { now, refundStaff } = ctx
  const { orderId } = booking
  const { id: orderDuePartId } = await tx.orderDuePart.findFirstOrThrow({
    where: { orderId, purpose: DuePartPurpose.charge },
    select: { id: true },
  })
  const payment = await tx.payment.findFirstOrThrow({
    where: { parts: { some: { bookingId: booking.id } } },
    select: { id: true, amountMinor: true },
  })
  const { amountMinor } = payment
  const actor: LedgerActor = { kind: ActorKind.staff, staffId: refundStaff.staffId }
  const entries = refundEntries(
    { orderId, bookingId: booking.id, amountMinor, shares: [{ orderDuePartId, amountMinor }] },
    refund.tender === null ? { creditProfileId: booking.bookerProfileId } : { tender: refund.tender },
    0,
  )
  const post = async (kind: LedgerTransactionKind, drafts: EntryDraft[]): Promise<string> => {
    const posted = await postLedger(tx, { kind, actor, occurredAt: now, entries: drafts })
    if (posted === null) throw new Error('A seeded refund posts an amount.')
    return posted.transactionId
  }
  const ledgerTransactionId = await post(LedgerTransactionKind.refund, entries)
  await post(
    LedgerTransactionKind.order_adjustment,
    adjustmentEntries(orderId, { orderDuePartId, bookingId: booking.id }, 0 - amountMinor),
  )
  const reversalTransactionId =
    refund.status === RefundStatus.failed
      ? await post(
          LedgerTransactionKind.refund,
          entries.map((entry) => ({ ...entry, amountMinor: 0 - entry.amountMinor })),
        )
      : null
  const accepted = refund.status === RefundStatus.accepted
  const { id } = await tx.refund.create({
    data: {
      centreId: ctx.centreId,
      orderId,
      paymentId: payment.id,
      bookingId: booking.id,
      ledgerTransactionId,
      reversalTransactionId,
      staffId: refundStaff.staffId,
      actorKind: ActorKind.staff,
      target: refund.target,
      tender: refund.tender,
      status: refund.status,
      reason: refund.reason,
      amountMinor,
      sendAttempts: accepted ? 0 : 1,
      acceptedAt: accepted ? now : null,
      updatedBy: refundStaff.accountId,
    },
    select: { id: true },
  })
  await tx.booking.update({ where: { id: booking.id }, data: { status: BookingStatus.cancelled } })
  await tx.bookingEvent.create({
    data: {
      centreId: ctx.centreId,
      bookingId: booking.id,
      kind: BookingEventKind.status_changed,
      fromStatus: BookingStatus.confirmed_paid,
      toStatus: BookingStatus.cancelled,
      actorKind: ActorKind.staff,
      actorAccountId: refundStaff.accountId,
      createdAt: now,
    },
  })
  return id
}

/** Every document this seed issued stays silent: a seeded payment's mail is long gone, and a reseed must not send it. */
export async function closeMails(tx: Tx, centreId: string, now: Date, mails: readonly SilentMail[]): Promise<void> {
  await tx.notificationOutbox.createMany({
    data: mails.map(({ document, kind, recipientProfileId }) => ({
      ...outboxRow({
        centreId,
        recipientProfileId,
        language: document.language,
        kind,
        dedupeIds: [document.id],
        payload: { billingDocumentId: document.id },
        sendAfter: now,
      }),
      status: OutboxStatus.skipped,
      outcome: NotificationOutcome.stale,
    })),
    skipDuplicates: true,
  })
}

/** A receipt for every paid payment that has none, oldest first, numbered up to where `firstReceipt` starts. */
async function issueHistoryReceipts(
  tx: Tx,
  centreId: string,
  { numbers, billing }: { numbers: SeededNumbers; billing: BillingService },
  firstReceipt: number,
): Promise<SilentMail[]> {
  const payments = await tx.payment.findMany({
    where: {
      centreId,
      status: PaymentStatus.paid,
      tender: { in: [Tender.cash, Tender.card_terminal, Tender.gateway] },
      documents: { none: { kind: BillingDocumentKind.receipt } },
    },
    select: { id: true, customerProfileId: true },
    orderBy: [{ paidAt: 'asc' }, { id: 'asc' }],
  })
  numbers.startAt(BillingDocumentKind.receipt, Math.max(1, firstReceipt - payments.length))
  const mails: SilentMail[] = []
  for (const { id, customerProfileId } of payments)
    mails.push({
      document: await billing.issueReceipt(tx, { id }),
      kind: NotificationKind.payment_receipt,
      recipientProfileId: customerProfileId,
    })
  return mails
}

async function seedJihMoney(tx: Tx, centreId: string, now: Date): Promise<void> {
  const { timezone, currency } = await tx.centre.findUniqueOrThrow({
    where: { id: centreId },
    select: { timezone: true, currency: true },
  })
  await seedCompanyAndSeries(tx, centreId, JIH_COMPANY, JIH_SERIES)
  const { reception } = await loadActors(tx, [], 'test-reception')
  const { reception: refundStaff } = await loadActors(tx, [], 'test-reception-refund')
  const ctx: JihContext = {
    centreId,
    now,
    today: todayIn(timezone, now),
    reception,
    refundStaff,
    gatewayAccountId: await seedTestGateway(tx, centreId, { id: I.gatewayAccount, ...JIH_MERCHANT }, now),
  }
  const seeds = moneySeeds(ctx, await courtLookup(tx))
  const actors = await loadActors(tx, seeds)
  const lookups = { now, timezone, currency }
  const all: BookingRows[] = seeds.map(({ amountMinor, payment, ...seed }) => ({
    ...bookingRows(centreId, lookups, actors, seed, fixedPrice(seed.id, amountMinor, seed.to - seed.from), orderIdOf),
    ...(payment === undefined ? {} : { payment }),
  }))
  await writeBookings(tx, centreId, all, OWNED, orderIdOf, now)

  const rowsOf = (id: string): BookingRows => {
    const rows = all.find(({ booking }) => booking.id === id)
    if (!rows) throw new Error(`Seeded booking ${id} is missing.`)
    return rows
  }
  const creditRefund = await seedRefund(tx, ctx, rowsOf(I.refundedToCredit), {
    target: RefundTarget.credit,
    tender: null,
    status: RefundStatus.accepted,
    reason: RefundReason.closure,
  })
  for (const [id, status] of [
    [I.refundNeedsCheck, RefundStatus.needs_check],
    [I.refundFailed, RefundStatus.failed],
  ] as const)
    await seedRefund(tx, ctx, rowsOf(id), {
      target: RefundTarget.original_method,
      tender: Tender.gateway,
      status,
      reason: RefundReason.customer_request,
    })

  const issuing = await issuingFor(tx, centreId, JIH_SERIES)
  const { billing } = issuing
  const paymentOf = (id: string) =>
    tx.payment.findFirstOrThrow({
      where: { parts: { some: { bookingId: id } } },
      select: { id: true, customerProfileId: true },
    })
  // §9's first desk receipt is the series' 123 (plan P9); everything older is numbered below it.
  const mails: SilentMail[] = []
  for (const id of [...I.deskCash, ...I.deskTerminal]) {
    const { id: paymentId, customerProfileId } = await paymentOf(id)
    mails.push({
      document: await billing.issueReceipt(tx, { id: paymentId }),
      kind: NotificationKind.payment_receipt,
      recipientProfileId: customerProfileId,
    })
  }
  mails.push(...(await issueHistoryReceipts(tx, centreId, issuing, JIH_SERIES[BillingDocumentKind.receipt].first)))
  const [, invoiced] = I.deskTerminal
  await billing.issueInvoice(tx, { id: (await paymentOf(invoiced)).id }, INVOICE_BUYER, { kind: ActorKind.customer })
  mails.push({
    document: await billing.issueCreditNote(tx, { id: creditRefund }),
    kind: NotificationKind.refund_issued,
    recipientProfileId: rowsOf(I.refundedToCredit).booking.bookerProfileId,
  })
  await issuing.numbers.settle(tx, now, timezone)
  await closeMails(tx, centreId, now, mails)
  await keepTestCustomerBookable(tx, centreId, timezone, now)
}

/**
 * test-customer books online at any hour of any day (payments design §9): whatever a person left unpaid and past due on
 * their own orders is written down, and strikes they added that reach the rule are lifted. The seeded stories alone never
 * block: the only unpaid one is the Tennis six days out.
 */
async function keepTestCustomerBookable(tx: Tx, centreId: string, timezone: string, now: Date): Promise<void> {
  const profileId = P.jihCustomer
  for (const { orderId, duePartId, bookingId: id, outstandingMinor } of await owedRows(tx, [profileId], now))
    await postLedger(tx, {
      kind: LedgerTransactionKind.order_adjustment,
      actor: { kind: ActorKind.system, staffId: null },
      occurredAt: now,
      entries: adjustmentEntries(orderId, { orderDuePartId: duePartId, bookingId: id }, 0 - outstandingMinor),
    })
  const rule = await lateCancelRule(tx, centreId)
  if (rule.count === 0) return
  const { strikes } = await strikesOf(tx, profileId, strikesSince(rule, null, timezone, now))
  if (strikes >= rule.count)
    await tx.customerProfile.update({ where: { id: profileId }, data: { bookingLimitLiftedAt: now } })
}

/** Sever: company and series, EUR, no gateway, so online is not offered (PAY-1) and the desk works. */
async function seedSeverMoney(tx: Tx, centreId: string, now: Date): Promise<void> {
  const { timezone } = await tx.centre.findUniqueOrThrow({ where: { id: centreId }, select: { timezone: true } })
  await tx.paymentGatewayAccount.updateMany({ where: { centreId, archivedAt: null }, data: { archivedAt: now } })
  await seedCompanyAndSeries(tx, centreId, SEVER_COMPANY, SEVER_SERIES)
  const issuing = await issuingFor(tx, centreId, SEVER_SERIES)
  const first = SEVER_SERIES[BillingDocumentKind.receipt].first
  const mails = await issueHistoryReceipts(tx, centreId, issuing, first)
  await issuing.numbers.settle(tx, now, timezone)
  await closeMails(tx, centreId, now, mails)
}

/**
 * Payments design §9, the last money seed, after every seed that writes bookings: the companies, the series with their own
 * patterns, jih's gateway account on the simulator, a receipt for every seeded paid payment, the card's own stories, and
 * test-customer free to book. Documents are born unrendered: `payments-work` renders them (in dev, through
 * `npm run notifications:loop`), and they send no mail.
 */
export async function seedPayments(client: ExtendedPrismaClient): Promise<void> {
  await seedDefaultNumberSeries(client)
  const now = new Date()
  // A hundred documents, read and written one by one.
  await inCentre(client, CENTRE_IDS.jih, (tx) => seedJihMoney(tx, CENTRE_IDS.jih, now), 120_000)
  await inCentre(client, CENTRE_IDS.sever, (tx) => seedSeverMoney(tx, CENTRE_IDS.sever, now))
}
