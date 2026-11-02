import { HttpStatus, Injectable } from '@nestjs/common'

import { ActorKind, DuePartPurpose, Payment } from '../../../generated/prisma'
import { LocalDate } from '../../catalogue/availability/local-time'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { mergedProfileIds } from '../../customer/merged-profiles'
import type { Quote } from '../../pricing/engine/pricing.types'
import { CodeGate } from '../../products/codes/code-gate.service'
import { PassOffer, ProductsTenders } from '../../products/tenders/products-tenders.service'
import { VoucherSpendService } from '../../products/vouchers/voucher-spend'
import { allocateItems } from '../../sales/payments/allocation'
import { TenantTx } from '../../sales/settlement/settlement.port'
import { CentreContextStore } from '../../tenancy/centre-context.store'
import { CheckoutOptions } from './checkout.service'
import { allocateTenders, openMinorOf } from './tender-allocation'

/** Whose passes, for what, on which date of play. */
export interface PassContext {
  profileId: string
  activityId: string
  date: LocalDate
  now: Date
}

/** A court of an order with its quote and what cards cover of it. `key`: a booking id once held, else a resource id. */
export interface TenderQuote {
  key: string
  minutes: number
  quote: Omit<Quote, 'trace'>
  cardsMinor: number
}

/** The voucher of a checkout, in figures: never its code. */
export interface CheckoutVoucher {
  voucherId: string
  last4: string | null
  availableMinor: number
  reservedMinor: number
  amountMinor: number
  remainingAfterMinor: number
}

/** What `apply` draws: a plan just read, or the one a gateway payment stored (§4.1). */
export interface TendersToApply {
  pass: Pick<PassOffer, 'passId' | 'usesNeeded' | 'courts'> | null
  voucher: Pick<CheckoutVoucher, 'voucherId' | 'amountMinor'> | null
  remainderMinor: number
}

/** Whose money and on what, for `apply` and the check before it. */
export interface TenderContext extends PassContext {
  courts: readonly TenderQuote[]
}

/** Steps 2 and 3 for these courts, and what they leave. */
export interface CheckoutTenders {
  pass: PassOffer | null
  voucher: CheckoutVoucher | null
  remainderMinor: number
}

const CUSTOMER = { kind: ActorKind.customer, staffId: null }

/** The lines a pass covers: add-ons never (passes design §2.2). */
const PLAY_KINDS: ReadonlySet<Quote['lines'][number]['kind']> = new Set(['court_time', 'surcharge', 'discount'])

const coverageCourtOf = ({ key, minutes, quote }: TenderQuote) => ({
  key,
  minutes,
  playMinor: quote.lines.reduce((sum, line) => (PLAY_KINDS.has(line.kind) ? sum + line.amountMinor : sum), 0),
  totalMinor: quote.totalMinor,
  settledByOthersMinor: 0,
})

/** What step 2 takes of each court: the pass's covered sum or the cards'. */
const tenderCourtsOf = (courts: readonly TenderQuote[], pass: TendersToApply['pass']) =>
  courts.map(({ key, quote, cardsMinor }) => ({
    key,
    totalMinor: quote.totalMinor,
    coveredMinor: pass?.courts.find((court) => court.key === key)?.coveredMinor ?? cardsMinor,
  }))

const refused = (code: ErrorCodeEnum, message: string, details?: string[]) =>
  new AppException(HttpStatus.CONFLICT, code, message, details)
const notApplicable = () => refused(ErrorCodeEnum.PASS_NOT_APPLICABLE, 'This pass cannot be used for this booking.')
const tendersChanged = (remainderMinor: number) =>
  refused(ErrorCodeEnum.TENDERS_CHANGED, 'The amounts have changed since they were shown.', [String(remainderMinor)])

/**
 * The fixed tender order at checkout (passes design §4.1): one plan for the price check and the confirmation, so what was
 * shown is what is compared. Cards and a discount come in as facts; a voucher's code goes through `CodeGate`.
 */
@Injectable()
export class CheckoutTendersService {
  constructor(
    private readonly codes: CodeGate,
    private readonly products: ProductsTenders,
    private readonly vouchers: VoucherSpendService,
    private readonly centres: CentreContextStore,
  ) {}

  /** The options with the passes offered on these courts (§2.2), for an answer that shows the checkout. */
  async withOffers(
    tx: TenantTx,
    options: CheckoutOptions,
    ctx: PassContext,
    courts: readonly TenderQuote[],
  ): Promise<CheckoutOptions> {
    return { ...options, passOffers: await this.offersOf(tx, ctx, courts.map(coverageCourtOf)) }
  }

  /** The hold's question before any price is known: could one of the caller's passes take a court this long? */
  async hasPassOffer(tx: TenantTx, ctx: PassContext, courtMinutes: readonly number[]): Promise<boolean> {
    const courts = courtMinutes.map((minutes, i) => ({
      key: String(i),
      minutes,
      playMinor: 1,
      totalMinor: 1,
      settledByOthersMinor: 0,
    }))
    return (await this.offersOf(tx, ctx, courts)).length > 0
  }

  /**
   * Steps 2 and 3. A pass goes with neither a discount (§2.5) nor cards (§4.1); a voucher needs the activity's switch.
   * `reserving`: a gateway payment is about to reserve these in columns, read by the next start, so the read and that write
   * happen under the pass's and the voucher's locks. Otherwise two starts both reserve the last use and one customer pays
   * for nothing, to get the money back at `PAID`.
   */
  async plan(
    tx: TenantTx,
    ctx: PassContext & {
      ip: string | null
      reserving?: boolean
      voucherAccepted: boolean
      courts: readonly TenderQuote[]
      discounted: boolean
      cards: boolean
      passId: string | undefined
      voucherCode: string | undefined
    },
  ): Promise<CheckoutTenders> {
    if (ctx.reserving === true && ctx.passId !== undefined) await this.products.lockPass(tx, ctx.passId)
    const pass = ctx.passId === undefined ? null : await this.passOf(tx, { ...ctx, passId: ctx.passId })
    const gated =
      ctx.voucherCode === undefined || ctx.ip === null
        ? null
        : await this.codes.voucherFor(tx, ctx.voucherCode, { customerProfileId: ctx.profileId, ip: ctx.ip }, ctx.now)
    if (gated !== null && !ctx.voucherAccepted)
      throw refused(ErrorCodeEnum.PAYMENT_METHOD_UNAVAILABLE, 'A voucher cannot pay for this booking.')
    const voucher =
      gated !== null && ctx.reserving === true
        ? { ...gated, remainingMinor: await this.vouchers.available(tx, gated.id, ctx.now) }
        : gated
    const { voucherMinor, remainderMinor } = allocateTenders(
      tenderCourtsOf(ctx.courts, pass),
      voucher?.remainingMinor ?? 0,
    )
    return {
      pass,
      voucher:
        voucher === null
          ? null
          : {
              voucherId: voucher.id,
              last4: voucher.last4,
              availableMinor: voucher.remainingMinor,
              reservedMinor: await this.products.voucherReservedMinor(tx, voucher.id, voucher.remainingMinor),
              amountMinor: voucherMinor,
              remainingAfterMinor: voucher.remainingMinor - voucherMinor,
            },
      remainderMinor,
    }
  }

  /**
   * Whether what a gateway payment reserved can still be drawn, under the pass's and the voucher's locks, which `apply` then
   * holds on to (§4.1). False only after a restore, a void or a mistaken direct write: `confirmPaid` then revives nothing.
   */
  async stillAvailable(tx: TenantTx, { pass, voucher }: TendersToApply, ctx: TenderContext): Promise<boolean> {
    if (pass !== null && !(await this.products.applies(tx, await this.passDraw(tx, pass, ctx), ctx.now))) return false
    if (voucher === null) return true
    return voucher.amountMinor <= (await this.vouchers.available(tx, voucher.voucherId, ctx.now))
  }

  /**
   * The tenders of a confirmation, or of `PAID` from the stored plan (§4.1), after the charge: the pass's settlements, then
   * the voucher across what they leave of the courts in display order, each under its own lock. The answer is the voucher's
   * payment, for its receipt after `syncPaid`.
   */
  async apply(
    tx: TenantTx,
    { pass, voucher, remainderMinor }: TendersToApply,
    ctx: TenderContext & {
      orderId: string
      centreId: string
      updatedBy: string | null
      /** The customer, confirming; nobody in person at `PAID`, which also passes on the gateway payment's mode. */
      paid?: { actor: { kind: ActorKind; staffId: null }; testMode: boolean }
    },
  ): Promise<Payment | null> {
    const actor = ctx.paid?.actor ?? CUSTOMER
    const voucherMinor = voucher?.amountMinor ?? 0
    if (pass === null && voucherMinor === 0) return null
    const { id: duePartId } = await tx.orderDuePart.findFirstOrThrow({
      where: { orderId: ctx.orderId, purpose: DuePartPurpose.charge },
      select: { id: true },
    })
    if (pass !== null)
      await this.products.apply(
        tx,
        { ...(await this.passDraw(tx, pass, ctx)), orderId: ctx.orderId, duePartId, centreId: ctx.centreId },
        actor,
        ctx.now,
      )
    if (voucher === null || voucherMinor === 0) return null
    const parts = allocateItems(
      [{ duePartId, bookingId: null, amountMinor: voucherMinor }],
      tenderCourtsOf(ctx.courts, pass).map((court) => ({
        orderId: ctx.orderId,
        duePartId,
        bookingId: court.key,
        outstandingMinor: openMinorOf(court),
      })),
    )
    if (parts === null) throw new Error('A voucher takes no more than the courts leave open.')
    return this.vouchers
      .spend(tx, voucher.voucherId, {
        profileId: ctx.profileId,
        parts,
        amountMinor: voucherMinor,
        actor,
        updatedBy: ctx.updatedBy,
        clientRequestId: null,
        testMode: ctx.paid?.testMode ?? false,
        paidAt: ctx.now,
      })
      .catch((err: unknown) => {
        // Another order spent it after the plan read it: the amounts are no longer what was shown.
        if (err instanceof AppException && err.code === ErrorCodeEnum.PAYMENT_AMOUNT_MISMATCH)
          throw tendersChanged(voucherMinor + remainderMinor - Number(err.details?.[0] ?? 0))
        throw err
      })
  }

  /** The courts the plan covers and no others: uses given back meanwhile must not cover a court the customer paid for. */
  private async passDraw(tx: TenantTx, pass: NonNullable<TendersToApply['pass']>, ctx: TenderContext) {
    return {
      holderIds: await this.holdersOf(tx, ctx.profileId),
      activityId: ctx.activityId,
      date: ctx.date,
      passId: pass.passId,
      expectedUses: pass.usesNeeded,
      courts: ctx.courts.filter(({ key }) => pass.courts.some((court) => court.key === key)).map(coverageCourtOf),
    }
  }

  private async holdersOf(tx: TenantTx, profileId: string): Promise<string[]> {
    return [profileId, ...(await mergedProfileIds(tx, profileId))]
  }

  private async offersOf(
    tx: TenantTx,
    ctx: PassContext,
    courts: Parameters<ProductsTenders['offers']>[2],
  ): Promise<PassOffer[]> {
    if (!this.centres.modules().passes) return []
    return this.products.offers(
      tx,
      { holderIds: await this.holdersOf(tx, ctx.profileId), activityId: ctx.activityId, date: ctx.date },
      courts,
      ctx.now,
    )
  }

  /** Not the caller's, not applicable or covering no court: one refusal (§8.6). */
  private async passOf(
    tx: TenantTx,
    ctx: PassContext & { passId: string; discounted: boolean; cards: boolean; courts: readonly TenderQuote[] },
  ): Promise<PassOffer> {
    if (ctx.discounted)
      throw refused(ErrorCodeEnum.DISCOUNT_NOT_WITH_PASS, 'A discount code cannot be used with a pass.')
    if (ctx.cards) throw notApplicable()
    const offers = await this.offersOf(tx, ctx, ctx.courts.map(coverageCourtOf))
    const offer = offers.find(({ passId }) => passId === ctx.passId)
    if (!offer) throw notApplicable()
    return offer
  }
}
