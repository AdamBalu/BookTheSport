import { HttpStatus, Injectable } from '@nestjs/common'
import { Transactional, TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { Prisma } from '../../../generated/prisma'
import { AuditService } from '../../audit/audit.service'
import { ActorContextStore } from '../../auth/authorization/actor-context.store'
import { StaffAccess } from '../../auth/authorization/staff-access.reader'
import { activeSupportGrantWhere, pendingSupportGrantWhere } from '../../auth/authorization/support-grant.reader'
import { SupportGrantHours, SupportGrantStateEnum } from '../../auth/authorization/support-grant-state'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { SupportGrantDto } from './support-grants.dto'
import { SUPPORT_GRANT_SELECT, SupportGrantsMapper } from './support-grants.mapper'

/** The centre admin's screen lists the latest requests (customers design §4.1). */
const LIST_MAX = 20
const HOUR_MS = 3_600_000

/** A grant's audit values (customers design §6.3): its state and `validUntil`, never the reason. */
type AuditState = Record<string, unknown> & { state: SupportGrantStateEnum }

const notPending = () =>
  new AppException(
    HttpStatus.CONFLICT,
    ErrorCodeEnum.SUPPORT_GRANT_NOT_PENDING,
    'This support request is no longer waiting for a decision.',
  )
const notActive = () =>
  new AppException(HttpStatus.CONFLICT, ErrorCodeEnum.SUPPORT_GRANT_NOT_ACTIVE, 'This support access is not active.')

/**
 * XC-20 (customers design §2.11, §6.2): the centre admin approves a pending request for 24, 48 or 72 h, declines it, or
 * revokes an active grant. Each is one conditional update with the state in its `where` (count 0 → 409), never
 * read-then-write, so two racing approvals change it once. Audited with the state and `validUntil` only.
 */
@Injectable()
export class SupportGrantsService {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly actors: ActorContextStore,
    private readonly audit: AuditService,
    private readonly mapper: SupportGrantsMapper,
  ) {}

  async getAll(): Promise<SupportGrantDto[]> {
    const grants = await this.txHost.tx.supportGrant.findMany({
      select: SUPPORT_GRANT_SELECT,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: LIST_MAX,
    })
    return this.mapper.mapArraySupportGrantToDto(grants, { now: new Date() })
  }

  @Transactional()
  async approve(grantId: string, hours: SupportGrantHours): Promise<SupportGrantDto> {
    const now = new Date()
    const staff = this.staff()
    const validUntil = new Date(now.getTime() + hours * HOUR_MS)
    await this.transition(grantId, pendingSupportGrantWhere(now), notPending, {
      data: { approvedAt: now, validUntil, grantedByStaffId: staff.staffMemberId },
      from: { state: SupportGrantStateEnum.PENDING, validUntil: null },
      to: { state: SupportGrantStateEnum.ACTIVE, validUntil },
    })
    return this.read(grantId, now)
  }

  @Transactional()
  async decline(grantId: string): Promise<SupportGrantDto> {
    const now = new Date()
    await this.transition(grantId, pendingSupportGrantWhere(now), notPending, {
      data: { declinedAt: now },
      from: { state: SupportGrantStateEnum.PENDING },
      to: { state: SupportGrantStateEnum.DECLINED },
    })
    return this.read(grantId, now)
  }

  @Transactional()
  async revoke(grantId: string): Promise<SupportGrantDto> {
    const now = new Date()
    await this.transition(grantId, activeSupportGrantWhere(now), notActive, {
      data: { revokedAt: now },
      from: { state: SupportGrantStateEnum.ACTIVE },
      to: { state: SupportGrantStateEnum.REVOKED },
    })
    return this.read(grantId, now)
  }

  /** The conditional update, then its audit entry; an unknown or another centre's id is a 404 (RLS hides it). */
  private async transition(
    grantId: string,
    state: Prisma.SupportGrantWhereInput,
    conflict: () => AppException,
    change: { data: Prisma.SupportGrantUncheckedUpdateManyInput; from: AuditState; to: AuditState },
  ): Promise<void> {
    const tx = this.txHost.tx
    const { count } = await tx.supportGrant.updateMany({
      where: { id: grantId, ...state },
      data: { ...change.data, updatedBy: this.staff().userAccountId },
    })
    if (count === 0) {
      await tx.supportGrant.findUniqueOrThrow({ where: { id: grantId }, select: { id: true } })
      throw conflict()
    }
    await this.audit.record(tx, {
      entityType: 'SupportGrant',
      entityId: grantId,
      oldValues: change.from,
      newValues: change.to,
    })
  }

  private async read(grantId: string, now: Date): Promise<SupportGrantDto> {
    const grant = await this.txHost.tx.supportGrant.findUniqueOrThrow({
      where: { id: grantId },
      select: SUPPORT_GRANT_SELECT,
    })
    return this.mapper.mapSupportGrantToDto(grant, { now })
  }

  private staff(): StaffAccess {
    const { staff } = this.actors.get()
    if (!staff) throw new Error('A support grant decision needs a staff actor (Access.staff, centre_admin).')
    return staff
  }
}
