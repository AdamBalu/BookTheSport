import { HttpStatus, Injectable } from '@nestjs/common'
import { Transactional, TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { ActorKind, LedgerTransactionKind, PassUseKind } from '../../../generated/prisma'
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
import {
  holdingVoid,
  LockedAllowance,
  LockedPass,
  passNotApplicable,
  PassUsesService,
  remainingOf,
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
    if (allowance.activity.bookable)
      throw new AppException(
        HttpStatus.CONFLICT,
        ErrorCodeEnum.PASS_USE_NEEDS_BOOKING,
        'Court time goes through a booking.',
      )
    const now = new Date()
    if (!validOn(pass, todayIn(this.centre().timezone, now))) throw passNotApplicable('This pass is not valid today.')
    const available = (await this.uses.available(tx, pass, now)).get(allowance.id) ?? 0
    if (body.uses > available) throw passNotApplicable('This pass has too few uses left.')
    const valueMinor = await this.uses.valueOfDraw(tx, pass, allowance, body.uses)
    await this.move(tx, pass, allowance, {
      kind: PassUseKind.desk_visit,
      delta: 0 - body.uses,
      valueMinor,
      reason: null,
      clientRequestId: body.clientRequestId,
      action: 'drawn',
      now,
    })
    return this.holdings.getPass(passId)
  }

  /** Same value rule as a draw, only the delta's value: down draws it, up gives it back. Never below what is reserved. */
  @Transactional()
  async adjust(passId: string, body: AdjustPassReqDto): Promise<HoldingPassDto> {
    const tx = this.txHost.tx
    const replayed = await this.replayOf(tx, body.clientRequestId)
    if (replayed !== null) return this.holdings.getPass(replayed)
    const { pass, allowance } = await this.begin(tx, passId, body.allowanceId)
    const now = new Date()
    const available = (await this.uses.available(tx, pass, now)).get(allowance.id) ?? 0
    if (0 - body.delta > available) throw passNotApplicable('This pass has too few uses left.')
    const valueMinor =
      body.delta < 0
        ? await this.uses.valueOfDraw(tx, pass, allowance, 0 - body.delta)
        : 0 - body.delta * allowance.valuePerUseMinor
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
  ): Promise<void> {
    const staff = this.staff()
    const actor = { kind: ActorKind.staff, staffId: staff.staffMemberId }
    const { delta, valueMinor, reason, clientRequestId, kind, action, now } = change
    await this.ledger.post(tx, {
      kind: LedgerTransactionKind.pass_settlement,
      actor,
      occurredAt: now,
      entries: deskDrawEntries(pass.id, valueMinor),
    })
    await this.uses.write(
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
