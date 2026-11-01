import { HttpStatus, Injectable } from '@nestjs/common'

import { LedgerAccountKind, LedgerTransactionKind, PassUseKind, PaymentMethod } from '../../../generated/prisma'
import { fromLocalDate, LocalDate, todayIn, toLocalDate } from '../../catalogue/availability/local-time'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { LedgerService } from '../../sales/ledger/ledger.service'
import { passSettlementEntries, reversalEntries } from '../../sales/ledger/product-postings'
import { TenantTx } from '../../sales/settlement/settlement.port'
import { CoverageCourt, drawValue, PassCoverage, passCoverage } from '../passes/pass-coverage'
import {
  hasStarted,
  LockedAllowance,
  LockedPass,
  passNotApplicable,
  PassUsesService,
  remainingOf,
  validOn,
} from '../passes/pass-uses.service'

type LedgerActor = Parameters<LedgerService['post']>[1]['actor']

/** Whose passes count, and for what play (passes design §2.2): the holder or a profile merged into them. */
interface PassContext {
  holderIds: readonly string[]
  activityId: string
  date: LocalDate
}

/** What a move asks of the pass a booking stands on: whose it may be, and the court as it would be at the target. */
export interface PassFitPlan extends PassContext {
  court: CoverageCourt
}

/** One pass that can cover at least one of the courts. */
export interface PassOffer extends PassCoverage {
  passId: string
  /** What a gateway payment reserves on (`Payment.reservedAllowanceId`). */
  allowanceId: string
  name: string
  validUntil: string | null
  usesGranted: number
  remaining: number
  /** Held by a payment on its way; `remaining` is already less it. */
  reservedUses: number
}

/** A booking's pass, as its panels show it. */
export interface HeldPassUse {
  passName: string
  uses: number
  /** What the pass settled of the booking, net of what came back. */
  coveredMinor: number
}

/** What a draw asks of a pass: `applies` reads this, `apply` writes it. */
interface PassDraw extends PassContext {
  passId: string
  expectedUses: number
  courts: readonly CoverageCourt[]
}

const usableAllowance = (pass: LockedPass, activityId: string): LockedAllowance | null => {
  const allowance = pass.allowances.find((row) => row.activityId === activityId)
  return allowance?.activity.paymentMethods.includes(PaymentMethod.pass) ? allowance : null
}

const applies = (pass: LockedPass, context: Pick<PassContext, 'holderIds' | 'date'>): boolean =>
  pass.voidedAt === null && context.holderIds.includes(pass.holderProfileId) && validOn(pass, context.date)

/** What a pass would cover of one court now, or null: anything less than that court whole leaves it on no pass. */
const fitOf = (
  pass: LockedPass,
  allowance: LockedAllowance | null,
  plan: Pick<PassContext, 'holderIds' | 'date'> & { court: CoverageCourt },
  usesLeft: number,
): PassCoverage | null => {
  if (allowance === null || !applies(pass, plan)) return null
  const coverage = passCoverage([plan.court], { minutesPerUse: allowance.minutesPerUse, usesLeft })
  return coverage.courts.length === 0 ? null : coverage
}

/**
 * What booking asks of a pass (passes design §8.1): booking keeps every booking write and calls this in its transaction,
 * with the order locked. It posts and records uses; `syncPaid` and the audit stay with the caller. A court's `key` is its
 * booking.
 */
@Injectable()
export class ProductsTenders {
  constructor(
    private readonly ledger: LedgerService,
    private readonly uses: PassUsesService,
  ) {}

  /** The passes that can cover at least one of these courts, soonest to expire first, less live reservations. */
  async offers(tx: TenantTx, context: PassContext, courts: readonly CoverageCourt[], now: Date): Promise<PassOffer[]> {
    const date = fromLocalDate(context.date)
    const rows = await tx.pass.findMany({
      where: {
        holderProfileId: { in: [...context.holderIds] },
        voidedAt: null,
        validFrom: { lte: date },
        OR: [{ validUntil: null }, { validUntil: { gte: date } }],
        allowances: { some: { activityId: context.activityId } },
      },
      orderBy: [{ validUntil: { sort: 'asc', nulls: 'last' } }, { id: 'asc' }],
      select: {
        id: true,
        validFrom: true,
        validUntil: true,
        centre: { select: { timezone: true } },
        product: { select: { name: true } },
        orderLine: { select: { label: true } },
        allowances: {
          where: { activityId: context.activityId },
          select: {
            id: true,
            usesGranted: true,
            minutesPerUse: true,
            activity: { select: { paymentMethods: true } },
            uses: { select: { delta: true } },
          },
        },
      },
    })
    const reserved = await this.ledger.reservedUsesOf(
      tx,
      rows.flatMap((row) => row.allowances.map((allowance) => allowance.id)),
      now,
    )
    return rows.flatMap((row): PassOffer[] => {
      const [allowance] = row.allowances
      if (!hasStarted(row, now) || !allowance?.activity.paymentMethods.includes(PaymentMethod.pass)) return []
      const usesLeft = Math.max(0, remainingOf(allowance) - (reserved.get(allowance.id) ?? 0))
      const coverage = passCoverage(courts, { minutesPerUse: allowance.minutesPerUse, usesLeft })
      if (coverage.courts.length === 0) return []
      return [
        {
          ...coverage,
          passId: row.id,
          allowanceId: allowance.id,
          name: row.orderLine?.label ?? row.product.name,
          validUntil: row.validUntil === null ? null : toLocalDate(row.validUntil),
          usesGranted: allowance.usesGranted,
          remaining: usesLeft,
          reservedUses: reserved.get(allowance.id) ?? 0,
        },
      ]
    })
  }

  /**
   * Covers what fits (E2–E5): one `pass_settlement` and one `PassUse` per court, re-read under the pass's lock. Anyone
   * else's pass, or one that does not apply, reads the same (passes design §8.6). A figure that moved since the screen
   * asked is 409 `TENDERS_CHANGED`.
   */
  async apply(
    tx: TenantTx,
    plan: PassDraw & { orderId: string; duePartId: string; centreId: string },
    actor: LedgerActor,
    now: Date,
  ): Promise<PassCoverage> {
    const { pass, allowance, coverage } = await this.drawable(tx, plan, now)
    await this.draw(tx, pass, allowance, coverage, plan, actor, now)
    return coverage
  }

  /** One `pass_settlement` and one `PassUse` per court; a use that leaves the whole pass at 0 takes what is left (E18). */
  private async draw(
    tx: TenantTx,
    pass: LockedPass,
    allowance: LockedAllowance,
    coverage: PassCoverage,
    plan: { orderId: string; duePartId: string; centreId: string },
    actor: LedgerActor,
    now: Date,
  ): Promise<void> {
    let balanceMinor = (await this.ledger.passBalances(tx, [pass.id])).get(pass.id) ?? 0
    let wholePassLeft = pass.allowances.reduce((sum, row) => sum + remainingOf(row), 0)
    let version = allowance.version
    for (const court of coverage.courts) {
      wholePassLeft -= court.uses
      const valueMinor = drawValue({
        uses: court.uses,
        valuePerUseMinor: allowance.valuePerUseMinor,
        usesLeftAfter: wholePassLeft,
        balanceMinor,
      })
      balanceMinor -= valueMinor
      await this.ledger.post(tx, {
        kind: LedgerTransactionKind.pass_settlement,
        actor,
        occurredAt: now,
        entries: passSettlementEntries({
          orderId: plan.orderId,
          duePart: { orderDuePartId: plan.duePartId, bookingId: court.key },
          passId: pass.id,
          coveredMinor: court.coveredMinor,
          valueMinor,
        }),
      })
      await this.uses.write(
        tx,
        { id: allowance.id, version },
        {
          kind: PassUseKind.booking,
          delta: 0 - court.uses,
          bookingId: court.key,
          reason: null,
          clientRequestId: null,
        },
        actor,
        plan.centreId,
      )
      version += 1
    }
  }

  /**
   * A move (passes design §5): this booking's settlement reversed and drawn again at the new length, date and price, for
   * any cause, since a new price at the same length still needs a new `c`. What no longer fits stays returned, and the
   * caller's `syncPaid` reopens the play. Null when the booking stands on no pass.
   */
  async reapply(
    tx: TenantTx,
    plan: PassFitPlan & { bookingId: string; orderId: string; duePartId: string; centreId: string },
    actor: LedgerActor,
    now: Date,
  ): Promise<{ passId: string; returnedUses: number; drawnUses: number } | null> {
    const returned = await this.returnUses(tx, { bookingId: plan.bookingId, centreId: plan.centreId }, actor, now)
    if (returned === null) return null
    const pass = await this.uses.lock(tx, returned.passId)
    const allowance = usableAllowance(pass, plan.activityId)
    const usesLeft = allowance === null ? 0 : ((await this.uses.available(tx, pass, now)).get(allowance.id) ?? 0)
    const coverage = fitOf(pass, allowance, plan, usesLeft)
    if (allowance !== null && coverage !== null) await this.draw(tx, pass, allowance, coverage, plan, actor, now)
    return { passId: returned.passId, returnedUses: returned.uses, drawnUses: coverage?.usesNeeded ?? 0 }
  }

  /** What `reapply` would draw, nothing written: the move's preview. Null when no pass would stand on the booking. */
  async usesAfterMove(
    tx: TenantTx,
    plan: PassFitPlan & { bookingId: string },
    now: Date,
  ): Promise<{ uses: number; coveredMinor: number } | null> {
    const held = await this.heldByBooking(tx, plan.bookingId)
    if (held === null) return null
    const pass = await this.uses.read(tx, held.passId)
    const allowance = usableAllowance(pass, plan.activityId)
    if (allowance === null) return null
    const reserved = (await this.ledger.reservedUsesOf(tx, [allowance.id], now)).get(allowance.id) ?? 0
    const usesLeft = Math.max(0, remainingOf(allowance) + held.uses - reserved)
    const coverage = fitOf(pass, allowance, plan, usesLeft)
    return coverage === null ? null : { uses: coverage.usesNeeded, coveredMinor: coverage.coveredMinor }
  }

  /** The figures a preview needs of the pass a booking stands on: what it settled and its uses; zeros with none. */
  async standingOn(
    tx: TenantTx,
    bookingId: string,
    now: Date,
  ): Promise<{ passMinor: number; passUses: number; passDead: boolean }> {
    const held = await this.heldByBooking(tx, bookingId)
    if (held === null) return { passMinor: 0, passUses: 0, passDead: false }
    return {
      passMinor: (await this.ledger.tenderEntriesOf(tx, bookingId)).passMinor,
      passUses: held.uses,
      passDead: await this.passDead(tx, held.passId, now),
    }
  }

  /** Voided, or past its last day by the centre's calendar: whatever came back onto it could never be spent. */
  private async passDead(tx: TenantTx, passId: string, now: Date): Promise<boolean> {
    const { voidedAt, validUntil, centre } = await tx.pass.findUniqueOrThrow({
      where: { id: passId },
      select: { voidedAt: true, validUntil: true, centre: { select: { timezone: true } } },
    })
    return voidedAt !== null || (validUntil !== null && toLocalDate(validUntil) < todayIn(centre.timezone, now))
  }

  /**
   * An ended booking's uses at no fee: `returnUses`, but null when the pass is voided or expired, read under its lock so a
   * void waits or has already landed. The use then stays earned and no value moves onto the pass.
   */
  async returnUnlessDead(
    tx: TenantTx,
    plan: { bookingId: string; centreId: string },
    actor: LedgerActor,
    now: Date,
  ): Promise<{ passId: string; uses: number } | null> {
    const held = await this.heldByBooking(tx, plan.bookingId)
    if (held === null) return null
    await this.uses.lock(tx, held.passId)
    return (await this.passDead(tx, held.passId, now)) ? null : this.returnUses(tx, plan, actor, now)
  }

  /** The pass's lock until the transaction ends, for a caller about to reserve on it. No such pass locks nothing. */
  lockPass(tx: TenantTx, passId: string): Promise<void> {
    return this.uses.lockRow(tx, passId)
  }

  /** Whether `apply` would go through now, with the pass locked until the transaction ends. It writes nothing. */
  async applies(tx: TenantTx, plan: PassDraw, now: Date): Promise<boolean> {
    try {
      await this.drawable(tx, plan, now)
      return true
    } catch (err: unknown) {
      if (err instanceof AppException) return false
      throw err
    }
  }

  /** The pass under its lock, re-read: refused when it is not the holder's, does not apply, or no longer has these uses. */
  private async drawable(tx: TenantTx, plan: PassDraw, now: Date) {
    const pass = await this.uses.lock(tx, plan.passId)
    const allowance = usableAllowance(pass, plan.activityId)
    if (allowance === null || !applies(pass, plan) || !hasStarted(pass, now))
      throw passNotApplicable('This pass does not apply to this booking.')
    const usesLeft = (await this.uses.available(tx, pass, now)).get(allowance.id) ?? 0
    const coverage = passCoverage(plan.courts, { minutesPerUse: allowance.minutesPerUse, usesLeft })
    if (coverage.courts.length === 0) throw passNotApplicable('This pass has too few uses for this booking.')
    if (coverage.usesNeeded !== plan.expectedUses)
      throw new AppException(HttpStatus.CONFLICT, ErrorCodeEnum.TENDERS_CHANGED, 'The figures have changed.', [
        String(coverage.usesNeeded),
      ])
    return { pass, allowance, coverage }
  }

  /** The pass and uses a booking stands on now, or null: uses drawn less uses returned. */
  async heldByBooking(tx: TenantTx, bookingId: string): Promise<{ passId: string; uses: number } | null> {
    const rows = await tx.passUse.findMany({
      where: { bookingId },
      select: { delta: true, allowance: { select: { passId: true } } },
    })
    const drawn = new Map<string, number>()
    for (const { delta, allowance } of rows) drawn.set(allowance.passId, (drawn.get(allowance.passId) ?? 0) - delta)
    const standing = [...drawn].find(([, uses]) => uses > 0)
    return standing ? { passId: standing[0], uses: standing[1] } : null
  }

  /** Per booking, the name as sold and the uses it stands on, for its panels; a booking with none has no key. */
  async passUsesOf(tx: TenantTx, bookingIds: readonly string[]): Promise<Map<string, HeldPassUse>> {
    if (bookingIds.length === 0) return new Map()
    const rows = await tx.passUse.findMany({
      where: { bookingId: { in: [...bookingIds] } },
      select: {
        bookingId: true,
        delta: true,
        allowance: {
          select: { pass: { select: { product: { select: { name: true } }, orderLine: { select: { label: true } } } } },
        },
      },
    })
    const settled = await tx.ledgerEntry.groupBy({
      by: ['bookingId'],
      where: {
        bookingId: { in: [...bookingIds] },
        account: { kind: LedgerAccountKind.order },
        transaction: { kind: LedgerTransactionKind.pass_settlement },
      },
      _sum: { amountMinor: true },
      orderBy: { bookingId: 'asc' },
    })
    const coveredOf = new Map(settled.map((row) => [row.bookingId, 0 - Number(row._sum.amountMinor ?? 0)]))
    const held = new Map<string, HeldPassUse>()
    for (const { bookingId, delta, allowance } of rows) {
      if (bookingId === null) continue
      const { pass } = allowance
      held.set(bookingId, {
        passName: pass.orderLine?.label ?? pass.product.name,
        uses: (held.get(bookingId)?.uses ?? 0) - delta,
        coveredMinor: coveredOf.get(bookingId) ?? 0,
      })
    }
    for (const [bookingId, { uses }] of held) if (uses <= 0) held.delete(bookingId)
    return held
  }

  /** What voucher money settled on the booking, net of refunds. */
  async voucherMinorOf(tx: TenantTx, bookingId: string): Promise<number> {
    return (await this.ledger.tenderEntriesOf(tx, bookingId)).voucherMinor
  }

  /** What live payments hold of a voucher, given what it has available: the checkout says so when above 0 (§13.3). */
  async voucherReservedMinor(tx: TenantTx, voucherId: string, availableMinor: number): Promise<number> {
    const balances = await this.ledger.voucherBalances(tx, [voucherId])
    return Math.max(0, (balances.get(voucherId) ?? 0) - availableMinor)
  }

  /**
   * "Vrátit vstupy": the pass settlement reversed as it stands (§3: read back, never recomputed) and the uses returned.
   * Null when the booking stands on no pass.
   */
  async returnUses(
    tx: TenantTx,
    plan: { bookingId: string; centreId: string },
    actor: LedgerActor,
    now: Date,
  ): Promise<{ passId: string; uses: number } | null> {
    const { bookingId, centreId } = plan
    const held = await this.heldByBooking(tx, bookingId)
    if (held === null) return null
    const pass = await this.uses.lock(tx, held.passId)
    const drawn = await tx.passUse.findFirstOrThrow({
      where: { bookingId, kind: PassUseKind.booking },
      orderBy: { id: 'desc' },
      select: { allowanceId: true },
    })
    const allowance = pass.allowances.find((row) => row.id === drawn.allowanceId)
    if (!allowance) throw new Error('A use names an allowance of its pass.')
    const { entries } = await this.ledger.tenderEntriesOf(tx, bookingId)
    await this.ledger.post(tx, {
      kind: LedgerTransactionKind.pass_settlement,
      actor,
      occurredAt: now,
      entries: reversalEntries(entries),
    })
    await this.uses.write(
      tx,
      allowance,
      { kind: PassUseKind.return, delta: held.uses, bookingId, reason: null, clientRequestId: null },
      actor,
      centreId,
    )
    return held
  }
}
