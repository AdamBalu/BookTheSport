import { HttpStatus, Injectable } from '@nestjs/common'

import {
  BookingStatus,
  DuePartPurpose,
  LedgerTransactionKind,
  OrderLineKind,
  PassUseKind,
  Prisma,
} from '../../../generated/prisma'
import { AuditService } from '../../audit/audit.service'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { GroupMembershipsService } from '../../pricing/customer-groups/group-memberships.service'
import { LedgerService } from '../../sales/ledger/ledger.service'
import { importedVoidEntries, voidEntries } from '../../sales/ledger/product-postings'
import { TenantTx } from '../../sales/settlement/settlement.port'
import { holdingVoid, LockedPass, PassUsesService, remainingOf } from '../passes/pass-uses.service'
import { VoucherSpendService } from '../vouchers/voucher-spend'

type LedgerActor = Parameters<LedgerService['post']>[1]['actor']

/** Which holding, as the void routes name it. */
export type HoldingRef =
  { kind: 'pass'; id: string } | { kind: 'voucher'; id: string } | { kind: 'membership'; id: string }

/** The sale behind a holding: where its money was charged. */
export interface HoldingSale {
  orderId: string
  duePartId: string
  centreId: string
  customerProfileId: string
}

/** Whose a holding is, for its audit line. A voucher from the old system names nobody. */
interface HoldingScope {
  centreId: string
  customerProfileId: string | null
}

/** Who voids it. An imported holding's void has no refund to carry its reason, so its audit line does. */
interface VoidBy {
  actor: LedgerActor
  updatedBy: string
  now: Date
  reason?: string
}

/** How much a membership gives back; a pass or a voucher gives back what it still holds. */
interface HoldingVoid extends VoidBy {
  amountMinor: number | null
}

const SOLD_ON = {
  orderLine: {
    select: {
      order: {
        select: {
          id: true,
          centreId: true,
          customerProfileId: true,
          dueParts: { where: { purpose: DuePartPurpose.charge }, select: { id: true } },
        },
      },
    },
  },
} as const

type SoldOn = Prisma.OrderLineGetPayload<{ select: (typeof SOLD_ON)['orderLine']['select'] }> | null

/**
 * A booking whose uses can still come back: not yet completed by the completion job and not ended. A no-show at fee 0
 * returns uses even after the booking's end, so the clock is not the test.
 */
const NOT_PLAYED: readonly BookingStatus[] = [
  BookingStatus.confirmed_unpaid,
  BookingStatus.confirmed_paid,
  BookingStatus.checked_in,
]

const notRefundable = (message: string) =>
  new AppException(HttpStatus.CONFLICT, ErrorCodeEnum.HOLDING_NOT_REFUNDABLE, message)

/** Imported: no order line, so no money to walk. The old system took it, and settling it is outside (passes design §8.4). */
function saleFrom(orderLine: SoldOn): HoldingSale {
  if (orderLine === null) throw notRefundable('This holding was not sold through this system.')
  const { id, centreId, customerProfileId, dueParts } = orderLine.order
  const [part] = dueParts
  if (!part) throw new Error('A product line has its order, and its order a charge part.')
  return { orderId: id, duePartId: part.id, centreId, customerProfileId }
}

/**
 * The holding's half of a void (passes design §8.4): what stops it being used, and the `order_adjustment` that makes the
 * order overpaid. The money goes back through `RefundsService`, which the caller in `src/payments/products/` runs in the
 * same transaction, having locked the holding's order. Refund permission and replay are the caller's too.
 */
@Injectable()
export class HoldingVoids {
  constructor(
    private readonly ledger: LedgerService,
    private readonly uses: PassUsesService,
    private readonly vouchers: VoucherSpendService,
    private readonly groups: GroupMembershipsService,
    private readonly audit: AuditService,
  ) {}

  /** Gone or foreign is a 404 (P2025 through the filter). A free-time pass goes with its membership, never alone. */
  async saleOf(tx: TenantTx, ref: HoldingRef): Promise<HoldingSale> {
    switch (ref.kind) {
      case 'pass': {
        const pass = await tx.pass.findUniqueOrThrow({
          where: { id: ref.id },
          select: { membershipId: true, ...SOLD_ON },
        })
        if (pass.membershipId !== null) throw notRefundable('A free-time pass goes with its membership.')
        return saleFrom(pass.orderLine)
      }
      case 'voucher':
        return saleFrom((await tx.giftVoucher.findUniqueOrThrow({ where: { id: ref.id }, select: SOLD_ON })).orderLine)
      case 'membership':
        return saleFrom((await tx.membership.findUniqueOrThrow({ where: { id: ref.id }, select: SOLD_ON })).orderLine)
    }
  }

  /**
   * A holding the old system sold: no order line, and no membership behind it, since a free-time pass has none either. Null
   * for one sold here. Gone or foreign is a 404.
   */
  async importedOf(tx: TenantTx, ref: HoldingRef): Promise<HoldingScope | null> {
    switch (ref.kind) {
      case 'pass': {
        const pass = await tx.pass.findUniqueOrThrow({
          where: { id: ref.id },
          select: { centreId: true, orderLineId: true, membershipId: true, holderProfileId: true },
        })
        return pass.orderLineId === null && pass.membershipId === null
          ? { centreId: pass.centreId, customerProfileId: pass.holderProfileId }
          : null
      }
      case 'voucher': {
        const voucher = await tx.giftVoucher.findUniqueOrThrow({
          where: { id: ref.id },
          select: { centreId: true, orderLineId: true },
        })
        return voucher.orderLineId === null ? { centreId: voucher.centreId, customerProfileId: null } : null
      }
      case 'membership': {
        const membership = await tx.membership.findUniqueOrThrow({
          where: { id: ref.id },
          select: { centreId: true, orderLineId: true, customerProfileId: true },
        })
        return membership.orderLineId === null
          ? { centreId: membership.centreId, customerProfileId: membership.customerProfileId }
          : null
      }
    }
  }

  /**
   * What an imported holding's void takes off the books, refusing as the void does. A pass may hold no value and still have
   * uses to end. 0 for a membership: nothing of it is in the ledger.
   */
  async importedValue(tx: TenantTx, ref: HoldingRef): Promise<number> {
    if (ref.kind !== 'pass') return (await this.refundable(tx, ref)) ?? 0
    const pass = await this.uses.read(tx, ref.id)
    if (pass.voidedAt !== null) throw holdingVoid()
    await this.assertNoUsesAhead(tx, ref.id)
    const valueMinor = (await this.ledger.passBalances(tx, [ref.id])).get(ref.id) ?? 0
    if (valueMinor === 0 && pass.allowances.every((allowance) => remainingOf(allowance) === 0))
      throw notRefundable('This holding has nothing left.')
    return valueMinor
  }

  /**
   * Voids an imported holding with no refund (passes design §8.4): the old system took the money, and settling it is outside.
   * What it still holds leaves against its opening, so the books and `verify`'s identity stay true. Under the holding's lock,
   * as a sold one's void: a draw waits, then reads the void.
   */
  async voidImported(tx: TenantTx, ref: HoldingRef, change: VoidBy): Promise<void> {
    const holding = await this.importedOf(tx, ref)
    if (holding === null) throw notRefundable('This holding was sold through this system: refund it with its void.')
    switch (ref.kind) {
      case 'pass': {
        const pass = await this.uses.lock(tx, ref.id)
        const amountMinor = await this.importedValue(tx, ref)
        await this.postBack(tx, { kind: 'pass', passId: ref.id }, amountMinor, change)
        await this.endPass(tx, pass, holding, amountMinor, change)
        return
      }
      case 'voucher': {
        await this.vouchers.available(tx, ref.id, change.now)
        const amountMinor = await this.importedValue(tx, ref)
        await this.postBack(tx, { kind: 'gift_voucher', voucherId: ref.id }, amountMinor, change)
        await this.markVoucherVoid(tx, ref.id, holding, amountMinor, change)
        return
      }
      case 'membership':
        await this.endMembership(tx, ref.id, holding, 0, change)
    }
  }

  /**
   * What voiding it now gives back: what a pass or a voucher still holds, whatever a live payment reserves, since that
   * payment reads the void at `PAID` and goes back as `too_late`. Null for a membership, where staff enter the amount.
   */
  async refundable(tx: TenantTx, ref: HoldingRef): Promise<number | null> {
    switch (ref.kind) {
      case 'pass': {
        const { voidedAt } = await tx.pass.findUniqueOrThrow({ where: { id: ref.id }, select: { voidedAt: true } })
        if (voidedAt !== null) throw holdingVoid()
        await this.assertNoUsesAhead(tx, ref.id)
        return this.holdsValue((await this.ledger.passBalances(tx, [ref.id])).get(ref.id) ?? 0)
      }
      case 'voucher': {
        const { voidedAt } = await tx.giftVoucher.findUniqueOrThrow({
          where: { id: ref.id },
          select: { voidedAt: true },
        })
        if (voidedAt !== null) throw holdingVoid()
        return this.holdsValue((await this.ledger.voucherBalances(tx, [ref.id])).get(ref.id) ?? 0)
      }
      case 'membership': {
        const { voidedAt } = await tx.membership.findUniqueOrThrow({
          where: { id: ref.id },
          select: { voidedAt: true },
        })
        if (voidedAt !== null) throw holdingVoid()
        return null
      }
    }
  }

  /** Voids it and answers the amount the caller refunds. Under the holding's lock: a draw waits, then reads the void. */
  async void(tx: TenantTx, ref: HoldingRef, sale: HoldingSale, change: HoldingVoid): Promise<number> {
    switch (ref.kind) {
      case 'pass': {
        const pass = await this.uses.lock(tx, ref.id)
        const amountMinor = await this.amountOf(tx, ref, change)
        await this.post(tx, sale, { kind: 'pass', passId: ref.id }, amountMinor, change)
        await this.endPass(tx, pass, sale, amountMinor, change)
        return amountMinor
      }
      case 'voucher': {
        await this.vouchers.available(tx, ref.id, change.now)
        const amountMinor = await this.amountOf(tx, ref, change)
        await this.endVoucher(tx, ref.id, sale, amountMinor, change)
        return amountMinor
      }
      case 'membership':
        return this.voidMembership(tx, ref, sale, change)
    }
  }

  /**
   * Going live (credit design §2.9): the holding's row, and a membership's free-time passes, locked until commit. Under it
   * a draw has either landed, so `courtsToCome` reads it, or waits and then reads the void.
   */
  async lockForSwitch(tx: TenantTx, ref: HoldingRef, now: Date): Promise<void> {
    if (ref.kind === 'voucher') {
      await this.vouchers.available(tx, ref.id, now)
      return
    }
    for (const id of await this.passIdsOf(tx, ref)) await this.uses.lock(tx, id)
  }

  /** The bookings still to come that stand on this holding's uses. A court already played keeps its use. */
  async courtsToCome(tx: TenantTx, ref: HoldingRef, now: Date): Promise<{ bookingId: string; orderId: string }[]> {
    if (ref.kind === 'voucher') return []
    const passIds = await this.passIdsOf(tx, ref)
    const rows = await tx.booking.findMany({
      where: {
        status: { in: [...NOT_PLAYED] },
        startsAt: { gt: now },
        passUses: { some: { allowance: { passId: { in: passIds } } } },
      },
      orderBy: { id: 'asc' },
      select: { id: true, orderId: true },
    })
    return rows.map(({ id, orderId }) => ({ bookingId: id, orderId }))
  }

  /**
   * The void of test money at the switch: what `void` does, less its refusals, since a switch can't stop on them. Nothing
   * left on it voids at 0; a use on a court in play keeps its booking. The caller returned what is still to come, under
   * `lockForSwitch`, and reverses the money. A membership gives back `change.amountMinor`; the others what they hold.
   */
  async voidAtSwitch(tx: TenantTx, ref: HoldingRef, sale: HoldingSale, change: HoldingVoid): Promise<number> {
    switch (ref.kind) {
      case 'pass': {
        const pass = await this.uses.lock(tx, ref.id)
        const amountMinor = (await this.ledger.passBalances(tx, [ref.id])).get(ref.id) ?? 0
        await this.post(tx, sale, { kind: 'pass', passId: ref.id }, amountMinor, change)
        await this.endPass(tx, pass, sale, amountMinor, change)
        return amountMinor
      }
      case 'voucher': {
        const amountMinor = (await this.ledger.voucherBalances(tx, [ref.id])).get(ref.id) ?? 0
        await this.endVoucher(tx, ref.id, sale, amountMinor, change)
        return amountMinor
      }
      case 'membership':
        return this.voidMembership(tx, ref, sale, change)
    }
  }

  /**
   * What the draws the switch returned to a voucher staff had already voided put on it: it leaves as a void's money does, so
   * nothing stays on a dead voucher. Answers the amount, for the caller to take off the order. Under `lockForSwitch`.
   */
  async drainVoided(
    tx: TenantTx,
    voucherId: string,
    sale: HoldingSale,
    change: Omit<HoldingVoid, 'amountMinor'>,
  ): Promise<number> {
    const amountMinor = (await this.ledger.voucherBalances(tx, [voucherId])).get(voucherId) ?? 0
    await this.post(tx, sale, { kind: 'gift_voucher', voucherId }, amountMinor, { ...change, amountMinor })
    return amountMinor
  }

  private async passIdsOf(tx: TenantTx, ref: HoldingRef): Promise<string[]> {
    if (ref.kind === 'pass') return [ref.id]
    const passes = await tx.pass.findMany({
      where: { membershipId: ref.id, voidedAt: null },
      orderBy: { id: 'asc' },
      select: { id: true },
    })
    return passes.map(({ id }) => id)
  }

  /**
   * `POST /payments/:id/refunds` on a holding's money (§8.4): the money would go back while the holding stays usable, so
   * it is the void's. What stays open is the re-issue of a void's failed refund: the holding is gone and the order reads
   * overpaid, so up to that much may go back. Goodwill above it is refused, or a void's uses would be refunded too.
   */
  async assertPaymentRefundable(tx: TenantTx, orderIds: readonly string[], amountMinor: number): Promise<void> {
    const lines = await tx.orderLine.findMany({
      where: { orderId: { in: [...orderIds] }, kind: OrderLineKind.product },
      select: {
        passes: { select: { voidedAt: true } },
        memberships: { select: { voidedAt: true } },
        giftVouchers: { select: { voidedAt: true } },
      },
    })
    if (lines.length === 0) return
    const voided = lines.every((line) =>
      [...line.passes, ...line.memberships, ...line.giftVouchers].some((holding) => holding.voidedAt !== null),
    )
    if (amountMinor > (voided ? await this.ledger.overpaidOf(tx, orderIds) : 0))
      throw notRefundable('This payment bought a holding: void the holding to refund it.')
  }

  /**
   * A free cancel, a no-show at no fee or a move would post its reversal onto the voided pass, where nobody could spend
   * the value or void it again. So staff give those uses back first, and the void then refunds the whole rest. A
   * membership's free-time pass is not asked: it holds no value, and §8.4 has its use keep its booking.
   */
  private async assertNoUsesAhead(tx: TenantTx, passId: string): Promise<void> {
    const uses = await tx.passUse.findMany({
      where: { allowance: { passId }, booking: { status: { in: [...NOT_PLAYED] } } },
      select: { bookingId: true, delta: true },
    })
    const drawn = new Map<string, number>()
    for (const { bookingId, delta } of uses)
      if (bookingId !== null) drawn.set(bookingId, (drawn.get(bookingId) ?? 0) - delta)
    const bookingIds = [...drawn].filter(([, net]) => net > 0).map(([bookingId]) => bookingId)
    if (bookingIds.length > 0)
      throw new AppException(
        HttpStatus.CONFLICT,
        ErrorCodeEnum.PASS_HAS_UPCOMING_USES,
        'This pass has uses on bookings not yet played; give those uses back first.',
        bookingIds.sort(),
      )
  }

  private holdsValue(balanceMinor: number): number {
    if (balanceMinor === 0) throw notRefundable('This holding has no value left.')
    return balanceMinor
  }

  private async amountOf(tx: TenantTx, ref: HoldingRef, change: HoldingVoid): Promise<number> {
    const amountMinor = (await this.refundable(tx, ref)) ?? change.amountMinor
    if (amountMinor === null) throw new Error('A membership is voided with the amount staff entered.')
    return amountMinor
  }

  private async post(
    tx: TenantTx,
    sale: HoldingSale,
    holding: Parameters<typeof voidEntries>[0]['holding'],
    amountMinor: number,
    { actor, now }: HoldingVoid,
  ): Promise<void> {
    await this.ledger.post(tx, {
      kind: LedgerTransactionKind.order_adjustment,
      actor,
      occurredAt: now,
      entries: voidEntries({ orderId: sale.orderId, orderDuePartId: sale.duePartId, holding, amountMinor }),
    })
  }

  private async postBack(
    tx: TenantTx,
    holding: Parameters<typeof importedVoidEntries>[0],
    amountMinor: number,
    { actor, now }: VoidBy,
  ): Promise<void> {
    await this.ledger.post(tx, {
      kind: LedgerTransactionKind.order_adjustment,
      actor,
      occurredAt: now,
      entries: importedVoidEntries(holding, amountMinor),
    })
  }

  /** By the void's own actor, since a restore's walk has no staff of the centre (`TestMoneyWalk`). */
  private auditVoid(
    tx: TenantTx,
    centreId: string,
    { actor, updatedBy, reason }: VoidBy,
    change: Parameters<AuditService['recordAs']>[2],
  ): Promise<void> {
    const said = reason === undefined ? change : { ...change, newValues: { ...change.newValues, reason } }
    return this.audit.recordAs(tx, centreId, said, actor.kind, updatedBy)
  }

  private async endVoucher(
    tx: TenantTx,
    voucherId: string,
    sale: HoldingSale,
    amountMinor: number,
    change: HoldingVoid,
  ): Promise<void> {
    await this.post(tx, sale, { kind: 'gift_voucher', voucherId }, amountMinor, change)
    await this.markVoucherVoid(tx, voucherId, sale, amountMinor, change)
  }

  private async markVoucherVoid(
    tx: TenantTx,
    voucherId: string,
    scope: HoldingScope,
    amountMinor: number,
    change: VoidBy,
  ): Promise<void> {
    const { codeLast4 } = await tx.giftVoucher.update({
      where: { id: voucherId },
      data: { voidedAt: change.now },
      select: { codeLast4: true },
    })
    await this.auditVoid(tx, scope.centreId, change, {
      entityType: 'GiftVoucher',
      entityId: voucherId,
      oldValues: { voidedAt: null },
      newValues: { voidedAt: change.now, last4: codeLast4, amountMinor },
      anchors: { customerProfileId: scope.customerProfileId },
    })
  }

  /** Group row revoked, free-time pass voided; a use already drawn keeps its booking. Later periods stand. */
  private async voidMembership(tx: TenantTx, ref: HoldingRef, sale: HoldingSale, change: HoldingVoid): Promise<number> {
    const amountMinor = await this.amountOf(tx, ref, change)
    await this.post(tx, sale, { kind: 'membership' }, amountMinor, change)
    await this.endMembership(tx, ref.id, sale, amountMinor, change)
    return amountMinor
  }

  /** Written only over a row not yet voided: an imported one has no order to lock, so a double tap ends here. */
  private async endMembership(
    tx: TenantTx,
    membershipId: string,
    scope: HoldingScope,
    amountMinor: number,
    change: VoidBy,
  ): Promise<void> {
    const { count } = await tx.membership.updateMany({
      where: { id: membershipId, voidedAt: null },
      data: { voidedAt: change.now },
    })
    if (count === 0) throw holdingVoid()
    await this.groups.revokeBySale(tx, { centreId: scope.centreId, membershipId, updatedBy: change.updatedBy })
    const freePasses = await tx.pass.findMany({
      where: { membershipId, voidedAt: null },
      orderBy: { id: 'asc' },
      select: { id: true },
    })
    for (const { id } of freePasses) await this.endPass(tx, await this.uses.lock(tx, id), scope, 0, change)
    await this.auditVoid(tx, scope.centreId, change, {
      entityType: 'Membership',
      entityId: membershipId,
      oldValues: { voidedAt: null },
      newValues: { voidedAt: change.now, amountMinor },
      anchors: { customerProfileId: scope.customerProfileId },
    })
  }

  /** What is left goes by `adjustment` uses, which post nothing: the void's entry has already taken the value. */
  private async endPass(
    tx: TenantTx,
    pass: LockedPass,
    { centreId }: HoldingScope,
    amountMinor: number,
    change: VoidBy,
  ): Promise<void> {
    const { actor, now } = change
    let uses = 0
    for (const allowance of pass.allowances) {
      const remaining = remainingOf(allowance)
      if (remaining === 0) continue
      uses += remaining
      await this.uses.write(
        tx,
        allowance,
        { kind: PassUseKind.adjustment, delta: 0 - remaining, bookingId: null, reason: null, clientRequestId: null },
        actor,
        centreId,
      )
    }
    await tx.pass.update({ where: { id: pass.id }, data: { voidedAt: now }, select: { id: true } })
    await this.auditVoid(tx, centreId, change, {
      entityType: 'Pass',
      entityId: pass.id,
      oldValues: { remaining: uses },
      newValues: { remaining: 0, action: 'voided', uses: 0 - uses, amountMinor },
      anchors: { customerProfileId: pass.holder.mergedIntoId ?? pass.holderProfileId },
    })
  }
}
