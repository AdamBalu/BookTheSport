import { HttpStatus, Injectable } from '@nestjs/common'
import { Transactional, TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { ActorKind, LedgerTransactionKind, PassAdjustReason, PassUseKind } from '../../../generated/prisma'
import { AuditService } from '../../audit/audit.service'
import { ActorContextStore } from '../../auth/authorization/actor-context.store'
import { StaffAccess } from '../../auth/authorization/staff-access.reader'
import { todayIn } from '../../catalogue/availability/local-time'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { CustomerProfileLock } from '../../customer/profile-lock'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { LedgerService } from '../../sales/ledger/ledger.service'
import { deskDrawEntries } from '../../sales/ledger/product-postings'
import { TenantTx } from '../../sales/settlement/settlement.port'
import { CentreContextStore, ResolvedCentre } from '../../tenancy/centre-context.store'
import { adjustmentLedger } from '../passes/pass-coverage'
import {
  holdingVoid,
  LockedAllowance,
  LockedPass,
  passNotApplicable,
  PassUsesService,
  remainingOf,
  usedThroughBooking,
  validOn,
} from '../passes/pass-uses.service'
import { AdjustPassReqDto, DrawPassReqDto, HoldingPassDto } from './holdings.dto'
import { HoldingsService } from './holdings.service'

/**
 * The desk's writes on a pass with no booking (passes design §2.2): `draw`, a visit to a service that is not booked, and
 * the admin's `adjust`, which is how a mistaken draw is undone. A write about a person, so `LIVE_PROFILE` applies; a
 * merged duplicate's pass is its survivor's to use. A repeat of a request id answers the pass as it stands.
 */
@Injectable()
export class PassDeskService {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly actors: ActorContextStore,
    private readonly centres: CentreContextStore,
    private readonly profiles: CustomerProfileLock,
    private readonly ledger: LedgerService,
    private readonly uses: PassUsesService,
    private readonly audit: AuditService,
    private readonly holdings: HoldingsService,
  ) {}

  @Transactional()
  async draw(passId: string, body: DrawPassReqDto): Promise<HoldingPassDto> {
    const tx = this.txHost.tx
    const replayed = await this.replayOf(tx, body.clientRequestId)
    if (replayed !== null) return this.holdings.getPass(replayed)
    const { pass, allowance } = await this.begin(tx, passId, body.allowanceId)
    // With Rezervace off, nothing books a court, so a customer's pass is used at the desk (centre modules design §2, 16).
    if (usedThroughBooking(allowance.activity, this.centre().modules.reservations))
      throw new AppException(
        HttpStatus.CONFLICT,
        ErrorCodeEnum.PASS_USE_NEEDS_BOOKING,
        'Court time goes through a booking.',
      )
    await this.drawCore(tx, pass, allowance, body.uses, body.clientRequestId, new Date())
    return this.holdings.getPass(passId)
  }

  /**
   * One draw on a pass the caller holds locked (`PassUsesService.lock`): a desk visit, and an entry with no booking (centre
   * modules design §6.2). Whether the service may be drawn at the desk at all is the caller's to say. Answers the use's uid.
   */
  async drawCore(
    tx: TenantTx,
    pass: LockedPass,
    allowance: LockedAllowance,
    uses: number,
    clientRequestId: string,
    now: Date,
  ): Promise<string> {
    if (!validOn(pass, todayIn(this.centre().timezone, now))) throw passNotApplicable('This pass is not valid today.')
    const available = (await this.uses.available(tx, pass, now)).get(allowance.id) ?? 0
    if (uses > available) throw passNotApplicable('This pass has too few uses left.')
    const valueMinor = await this.uses.valueOfDraw(tx, pass, allowance, uses)
    return this.move(tx, pass, allowance, {
      kind: PassUseKind.desk_visit,
      delta: 0 - uses,
      valueMinor,
      reason: null,
      clientRequestId,
      action: 'drawn',
      now,
    })
  }

  /**
   * One draw made at `drawnAt` taken back as a recording error, on a pass the caller holds locked (centre modules design
   * §6.3): the use, and what that draw took, even the last use's remainder, so the account stands as it did before it. A draw
   * an admin has already corrected gives back no value a second time (`adjustmentLedger`).
   */
  async undoDrawCore(
    tx: TenantTx,
    pass: LockedPass,
    allowance: LockedAllowance,
    drawnAt: Date,
    clientRequestId: string,
    now: Date,
  ): Promise<void> {
    if (remainingOf(allowance) + 1 > allowance.usesGranted)
      throw passNotApplicable('This is more uses than the pass was granted.')
    const { undoable } = adjustmentLedger(await this.historyOf(tx, allowance))
    await this.move(tx, pass, allowance, {
      kind: PassUseKind.adjustment,
      delta: 1,
      valueMinor: undoable > 0 ? 0 - (await this.ledger.passDrawnAt(tx, pass.id, drawnAt)) : 0,
      reason: PassAdjustReason.recording_error,
      clientRequestId,
      action: 'adjusted',
      now,
    })
  }

  /**
   * Never below what is reserved, never above what was granted. Goodwill carries no value, so a void gives back only what
   * paid, unplayed uses are worth: up gives value back only for what undoes a mistaken draw with no booking, and down takes
   * uses with no value behind them first (`adjustmentLedger`).
   */
  @Transactional()
  async adjust(passId: string, body: AdjustPassReqDto): Promise<HoldingPassDto> {
    const tx = this.txHost.tx
    const replayed = await this.replayOf(tx, body.clientRequestId)
    if (replayed !== null) return this.holdings.getPass(replayed)
    const { pass, allowance } = await this.begin(tx, passId, body.allowanceId)
    const now = new Date()
    const available = (await this.uses.available(tx, pass, now)).get(allowance.id) ?? 0
    if (0 - body.delta > available) throw passNotApplicable('This pass has too few uses left.')
    if (remainingOf(allowance) + body.delta > allowance.usesGranted)
      throw passNotApplicable('This is more uses than the pass was granted.')
    const valueMinor = await this.adjustmentValue(tx, pass, allowance, body)
    await this.move(tx, pass, allowance, {
      kind: PassUseKind.adjustment,
      delta: body.delta,
      valueMinor,
      reason: body.reason,
      clientRequestId: body.clientRequestId,
      action: 'adjusted',
      now,
    })
    return this.holdings.getPass(passId)
  }

  private async adjustmentValue(
    tx: TenantTx,
    pass: LockedPass,
    allowance: LockedAllowance,
    { delta, reason }: AdjustPassReqDto,
  ): Promise<number> {
    const { unbacked, undoable } = adjustmentLedger(await this.historyOf(tx, allowance))
    if (delta < 0) return this.uses.valueOfDraw(tx, pass, allowance, 0 - delta, Math.max(0, 0 - delta - unbacked))
    return reason === PassAdjustReason.recording_error ? 0 - Math.min(delta, undoable) * allowance.valuePerUseMinor : 0
  }

  private historyOf(tx: TenantTx, allowance: LockedAllowance) {
    return tx.passUse.findMany({
      where: { allowanceId: allowance.id },
      orderBy: { id: 'asc' },
      select: { kind: true, delta: true, reason: true },
    })
  }

  /** The request's id is locked first, because a first draw leaves a double tap nothing else to wait on. */
  private async replayOf(tx: TenantTx, clientRequestId: string): Promise<string | null> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`pass-write:${clientRequestId}`}, 0))`
    const row = await tx.passUse.findFirst({
      where: { clientRequestId },
      select: { allowance: { select: { passId: true } } },
    })
    return row?.allowance.passId ?? null
  }

  private async begin(
    tx: TenantTx,
    passId: string,
    allowanceId: string,
  ): Promise<{ pass: LockedPass; allowance: LockedAllowance }> {
    const { holderProfileId, holder } = await tx.pass.findUniqueOrThrow({
      where: { id: passId },
      select: { holderProfileId: true, holder: { select: { mergedIntoId: true } } },
    })
    await this.profiles.share(tx, holder.mergedIntoId ?? holderProfileId)
    const pass = await this.uses.lock(tx, passId)
    if (pass.voidedAt !== null) throw holdingVoid()
    const allowance = pass.allowances.find((row) => row.id === allowanceId)
    if (!allowance)
      throw new AppException(HttpStatus.NOT_FOUND, ErrorCodeEnum.NOT_FOUND, 'This pass has no such service.')
    return { pass, allowance }
  }

  private async move(
    tx: TenantTx,
    pass: LockedPass,
    allowance: LockedAllowance,
    change: {
      kind: PassUseKind
      delta: number
      valueMinor: number
      reason: AdjustPassReqDto['reason'] | null
      clientRequestId: string
      action: 'drawn' | 'adjusted'
      now: Date
    },
  ): Promise<string> {
    const staff = this.staff()
    const actor = { kind: ActorKind.staff, staffId: staff.staffMemberId }
    const { delta, valueMinor, reason, clientRequestId, kind, action, now } = change
    await this.ledger.post(tx, {
      kind: LedgerTransactionKind.pass_settlement,
      actor,
      occurredAt: now,
      entries: deskDrawEntries(pass.id, valueMinor),
    })
    const passUseId = await this.uses.write(
      tx,
      allowance,
      { kind, delta, bookingId: null, reason, clientRequestId },
      actor,
      this.centre().id,
    )
    const remaining = remainingOf(allowance)
    await this.audit.record(tx, {
      entityType: 'Pass',
      entityId: pass.id,
      oldValues: { remaining },
      newValues: { remaining: remaining + delta, action, allowanceId: allowance.id, uses: delta, reason },
      anchors: { customerProfileId: pass.holder.mergedIntoId ?? pass.holderProfileId },
    })
    return passUseId
  }

  private staff(): StaffAccess {
    const { staff } = this.actors.get()
    if (!staff) throw new Error('A desk write on a pass needs a staff actor (Access.staff).')
    return staff
  }

  private centre(): ResolvedCentre {
    const centre = this.centres.get()
    if (!centre) throw new Error('A desk write on a pass needs a resolved centre.')
    return centre
  }
}
