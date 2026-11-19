import { ActorKind, NotificationKind, Tender } from '../../../../generated/prisma'
import { addDays, instantAt, LocalDate, todayIn } from '../../../catalogue/availability/local-time'
import { GroupMembershipsService } from '../../../pricing/customer-groups/group-memberships.service'
import { PassUsesService } from '../../../products/passes/pass-uses.service'
import { ProductSalesService } from '../../../products/sales/product-sales.service'
import { VoucherSpendService } from '../../../products/vouchers/voucher-spend'
import { CreditService } from '../../../sales/credit/credit.service'
import { CreditTopUpsService } from '../../../sales/credit/credit-top-ups.service'
import { LedgerService } from '../../../sales/ledger/ledger.service'
import { OrdersService } from '../../../sales/orders/orders.service'
import { AllocatedPart } from '../../../sales/payments/allocation'
import { PaymentPostingService } from '../../../sales/payments/payment-posting.service'
import { issuingFor, SeriesPlan, SilentMail } from './sample-billing'
import { SampleTx as Tx } from './sample-tx'

const H = (hour: number): number => hour * 60

type LedgerActor = Parameters<LedgerService['post']>[1]['actor']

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
  topUps: CreditTopUpsService
  issuing: Awaited<ReturnType<typeof issuingFor>>
  mails: SilentMail[]
}

/** What a receipt and a credit top-up need of a sale context; the credit seed's own context has it too. */
type Receipts = Pick<Context, 'tx' | 'issuing' | 'mails'>
type TopUps = Receipts & Pick<Context, 'reception' | 'posting' | 'topUps'>

export const daysAgo = (ctx: Context, days: number): Date => instantAt(addDays(ctx.today, -days), H(10), ctx.timezone)

export async function receiptOf(ctx: Receipts, payment: { id: string; customerProfileId: string }): Promise<void> {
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
    // Only a payout writes a refund, and a sample plants none.
    topUps: new CreditTopUpsService(new CreditService(), ledger, null as never),
    issuing: await issuingFor(tx, centreId, series),
    mails: [],
  }
}

/** A real top-up order with no booking and its `credit_top_up`, as the desk and the gateway both leave one. */
export async function topUpOrder(
  ctx: TopUps,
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
export async function deskTopUp(ctx: TopUps, profileId: string, amountMinor: number, at: Date): Promise<void> {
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
