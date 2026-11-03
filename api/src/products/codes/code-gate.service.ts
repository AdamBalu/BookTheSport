import { HttpStatus, Injectable } from '@nestjs/common'

import { Prisma } from '../../../generated/prisma'
import { LocalDate, todayIn, toLocalDate } from '../../catalogue/availability/local-time'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { AppConfigService } from '../../config/app-config.service'
import { mergedProfileIds } from '../../customer/merged-profiles'
import { LedgerService } from '../../sales/ledger/ledger.service'
import { protectingPaymentWhere } from '../../sales/orders/orders.service'
import { TenantTx } from '../../sales/settlement/settlement.port'
import { CentreContextStore, ResolvedCentre } from '../../tenancy/centre-context.store'
import { CentreModuleEnum } from '../../tenancy/centre-modules'
import { requireModule } from '../../tenancy/require-module'
import { DiscountRuleFacts } from '../discounts/discount-inputs'
import { discountRefusalOf } from '../discounts/discount-limits'
import { holdingVoid } from '../passes/pass-uses.service'
import { voucherCodeLookupHashes } from '../vouchers/voucher-code'
import { CodeActor } from './code-attempts'
import { CodeAttemptsService } from './code-attempts.service'
import { CodeReasonEnum } from './codes.enum'

const DISCOUNT_SELECT = {
  id: true,
  version: true,
  validFrom: true,
  validTo: true,
  maxUses: true,
  maxUsesPerCustomer: true,
  archivedAt: true,
  discountRule: { select: { id: true, kind: true, value: true, stackable: true, activityId: true } },
} satisfies Prisma.DiscountCodeSelect

type DiscountRow = Prisma.DiscountCodeGetPayload<{ select: typeof DISCOUNT_SELECT }>

/** A usable voucher as a checkout or the desk reads it. Never its code or hash. */
interface GatedVoucher {
  id: string
  last4: string | null
  remainingMinor: number
  validUntil: LocalDate | null
}

/** A discount code the gate let through, with what confirming it needs. */
export interface GatedDiscount {
  id: string
  version: number
  limited: boolean
  rule: DiscountRuleFacts
}

/** What a code turned out to be. `not_valid` is the one reason that counts as a guess. */
export type CodeResolution =
  | { kind: 'discount'; code: DiscountRow }
  | { kind: 'voucher'; voucher: GatedVoucher }
  | { kind: 'refused'; reason: CodeReasonEnum; of: 'voucher' | null; voided?: boolean }

/** A wrong or unknown code: `CodeRouteInterceptor` counts it once the request's transaction has rolled back. */
export class WrongCodeException extends AppException {
  constructor(readonly actor: CodeActor) {
    super(HttpStatus.CONFLICT, ErrorCodeEnum.CODE_NOT_VALID, 'This code is not valid.')
  }
}

const REFUSALS: Record<Exclude<CodeReasonEnum, CodeReasonEnum.NOT_VALID>, [ErrorCodeEnum, string]> = {
  [CodeReasonEnum.EXPIRED]: [ErrorCodeEnum.CODE_EXPIRED, 'This code has expired.'],
  [CodeReasonEnum.USED_UP]: [ErrorCodeEnum.CODE_USED_UP, 'This code has been used up.'],
  [CodeReasonEnum.NOT_FOR_ACTIVITY]: [
    ErrorCodeEnum.CODE_NOT_FOR_ACTIVITY,
    'This code does not apply to this activity.',
  ],
  [CodeReasonEnum.EMPTY]: [ErrorCodeEnum.VOUCHER_EMPTY, 'This voucher has nothing left.'],
  [CodeReasonEnum.NOT_READY]: [ErrorCodeEnum.VOUCHER_NOT_READY, 'This voucher is not ready yet.'],
}

/** A right code that can't be used now says why; no attempt is counted, since whoever has it can already spend it. */
const refusal = (resolved: CodeResolution): AppException => {
  if (resolved.kind === 'refused' && resolved.voided) return holdingVoid()
  const reason = resolved.kind === 'refused' ? resolved.reason : CodeReasonEnum.NOT_VALID
  if (reason === CodeReasonEnum.NOT_VALID)
    return new AppException(HttpStatus.CONFLICT, ErrorCodeEnum.CODE_NOT_VALID, 'This code is not valid.')
  const [code, message] = REFUSALS[reason]
  return new AppException(HttpStatus.CONFLICT, code, message)
}

/**
 * One field takes both kinds of code, so one gate does (VOU-3, passes design §2.6): every route that takes a code comes
 * through here, or it is an unlimited oracle. It only reads; `CodeRouteInterceptor` and `CodesService` count a failure
 * after the transaction this runs in. Wrong and unknown read the same.
 */
@Injectable()
export class CodeGate {
  constructor(
    private readonly centres: CentreContextStore,
    private readonly attempts: CodeAttemptsService,
    private readonly ledger: LedgerService,
    private readonly config: AppConfigService,
  ) {}

  /** What this code is. 429 CODE_ATTEMPTS_BLOCKED during a block, whatever the code. */
  async resolve(tx: TenantTx, code: string, actor: CodeActor, now: Date = new Date()): Promise<CodeResolution> {
    const centre = this.centre()
    if (await this.attempts.blocked(tx, centre.id, actor, now))
      throw new AppException(
        HttpStatus.TOO_MANY_REQUESTS,
        ErrorCodeEnum.CODE_ATTEMPTS_BLOCKED,
        'Too many attempts; try again later.',
      )
    const discount = await tx.discountCode.findFirst({
      where: { centreId: centre.id, code: code.trim() },
      select: DISCOUNT_SELECT,
    })
    if (discount) return { kind: 'discount', code: discount }
    const voucher = await this.voucherOf(tx, centre.id, code)
    if (!voucher) return { kind: 'refused', reason: CodeReasonEnum.NOT_VALID, of: null }
    // `CodeCheckDto` has no reason for this, so the check reads `empty`; what would spend it reads `HOLDING_VOID`.
    if (voucher.voidedAt !== null) return { kind: 'refused', reason: CodeReasonEnum.EMPTY, of: 'voucher', voided: true }
    const today = todayIn(centre.timezone, now)
    const validUntil = voucher.validUntil === null ? null : toLocalDate(voucher.validUntil)
    if (validUntil !== null && today > validUntil)
      return { kind: 'refused', reason: CodeReasonEnum.EXPIRED, of: 'voucher' }
    // What it can spend: a live gateway payment's reservation is already gone, wherever the code is read (§4.1).
    const remainingMinor = await this.ledger.voucherAvailable(tx, voucher.id, now)
    if (remainingMinor <= 0) return { kind: 'refused', reason: CodeReasonEnum.EMPTY, of: 'voucher' }
    return { kind: 'voucher', voucher: { id: voucher.id, last4: voucher.codeLast4, remainingMinor, validUntil } }
  }

  /** The keyed hash first, then the plain one a native code issued before the pepper still has (review 2, finding 3). */
  private async voucherOf(tx: TenantTx, centreId: string, code: string) {
    for (const codeHash of voucherCodeLookupHashes(code, this.config.voucherCodePepper)) {
      const voucher = await tx.giftVoucher.findFirst({
        where: { centreId, codeHash },
        select: { id: true, codeLast4: true, validUntil: true, voidedAt: true },
      })
      if (voucher) return voucher
    }
    return null
  }

  /**
   * Why this discount code can't be used by this actor now, or null. `activityId` null: the desk names none. A customer's
   * own uses count their live gateway payments too: a use is spent only at `PAID`, so several orders could each start with
   * a code limited to one per customer. `maxUses` stays as design §4.1 has it: in flight it may overrun.
   */
  async discountRefusal(
    tx: TenantTx,
    code: DiscountRow,
    ctx: { activityId: string | null; customerProfileId: string | null; now: Date },
  ): Promise<CodeReasonEnum | null> {
    const usesOf = (where: Prisma.DiscountCodeRedemptionWhereInput) =>
      tx.discountCodeRedemption.count({ where: { discountCodeId: code.id, ...where } })
    return discountRefusalOf(
      {
        archived: code.archivedAt !== null,
        validFrom: code.validFrom === null ? null : toLocalDate(code.validFrom),
        validTo: code.validTo === null ? null : toLocalDate(code.validTo),
        activityId: code.discountRule.activityId,
        maxUses: code.maxUses,
        maxUsesPerCustomer: code.maxUsesPerCustomer,
        uses: code.maxUses === null ? 0 : await usesOf({}),
        usesByCustomer:
          code.maxUsesPerCustomer === null || ctx.customerProfileId === null
            ? 0
            : (await usesOf({ customerProfileId: ctx.customerProfileId })) +
              (await this.liveUsesOf(tx, code.id, ctx.customerProfileId, ctx.now)),
      },
      { today: todayIn(this.centre().timezone, ctx.now), activityId: ctx.activityId },
    )
  }

  /** This customer's live gateway payments started on this code, a merged duplicate's among them. */
  private async liveUsesOf(tx: TenantTx, codeId: string, profileId: string, now: Date): Promise<number> {
    return tx.payment.count({
      where: {
        ...protectingPaymentWhere(now),
        customerProfileId: { in: [profileId, ...(await mergedProfileIds(tx, profileId))] },
        checkoutSnapshot: { path: ['discountCodeId'], equals: codeId },
      },
    })
  }

  /**
   * The discount code of a price check or a confirmation, usable now, or the refusal. A voucher's code in the discount
   * field is no guess, so it is refused without being counted. `spending` is a confirmation or a payment start: under a
   * limit per customer, one customer's parallel orders take this code's use one at a time, until the transaction ends.
   */
  async discountFor(
    tx: TenantTx,
    code: string,
    ctx: { activityId: string; actor: CodeActor; now: Date; spending?: boolean },
  ): Promise<GatedDiscount> {
    requireModule(this.centres.modules(), CentreModuleEnum.VOUCHERS)
    const resolved = await this.resolve(tx, code, ctx.actor, ctx.now)
    if (resolved.kind === 'refused' && resolved.of === null) throw new WrongCodeException(ctx.actor)
    if (resolved.kind !== 'discount') throw refusal(resolved)
    const { customerProfileId } = ctx.actor
    if (ctx.spending === true && resolved.code.maxUsesPerCustomer !== null && customerProfileId !== null)
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`code-use:${resolved.code.id}:${customerProfileId}`}, 0))`
    const reason = await this.discountRefusal(tx, resolved.code, {
      activityId: ctx.activityId,
      customerProfileId: ctx.actor.customerProfileId,
      now: ctx.now,
    })
    if (reason !== null) throw refusal({ kind: 'refused', reason, of: null })
    const { id, version, maxUses, maxUsesPerCustomer, discountRule } = resolved.code
    const { activityId: _activityId, ...rule } = discountRule
    return { id, version, limited: maxUses !== null || maxUsesPerCustomer !== null, rule }
  }

  /**
   * The voucher of the desk's payment, usable now, or the refusal. A discount code is no guess and does not apply here
   * (D6), so it is refused without being counted, as a voucher's code in the discount field is.
   */
  async voucherFor(tx: TenantTx, code: string, actor: CodeActor, now: Date = new Date()): Promise<GatedVoucher> {
    const resolved = await this.resolve(tx, code, actor, now)
    if (resolved.kind === 'voucher') return resolved.voucher
    if (resolved.kind === 'refused' && resolved.of === null) throw new WrongCodeException(actor)
    throw refusal(resolved)
  }

  /**
   * The use, spent at confirmation (design §2.5): one row, and with a limit the `version` read at the check, so the last
   * use goes to one order and a confirmation that read an old limit loses (409 CONFLICT, the transaction rolls back).
   * An unlimited code takes no such guard: its parallel confirmations have nothing to lose to each other.
   */
  async redeem(
    tx: TenantTx,
    discount: GatedDiscount,
    use: { orderId: string; customerProfileId: string; updatedBy: string },
  ): Promise<void> {
    const centreId = this.centre().id
    if (discount.limited) {
      const { count } = await tx.discountCode.updateMany({
        where: { id: discount.id, version: discount.version },
        data: { version: { increment: 1 }, updatedBy: use.updatedBy },
      })
      if (count === 0)
        throw new AppException(HttpStatus.CONFLICT, ErrorCodeEnum.CONFLICT, 'This code has just changed; try again.')
    }
    await tx.discountCodeRedemption.create({
      data: {
        centreId,
        discountCodeId: discount.id,
        orderId: use.orderId,
        customerProfileId: use.customerProfileId,
      },
      select: { id: true },
    })
  }

  /**
   * The use of a discount a gateway payment carried, at `PAID` (design §4.1). The customer paid the price shown, so no limit
   * refuses it: in-flight payments can overrun `maxUses` by at most their number. A notification has no resolved centre.
   */
  async redeemPaid(
    tx: TenantTx,
    use: { centreId: string; discountCodeId: string; orderId: string; customerProfileId: string },
  ): Promise<void> {
    await tx.discountCodeRedemption.create({ data: use, select: { id: true } })
  }

  private centre(): ResolvedCentre {
    const centre = this.centres.get()
    if (!centre) throw new Error('A code route ran without a resolved centre.')
    return centre
  }
}
