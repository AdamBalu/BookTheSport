import { HttpStatus, Injectable } from '@nestjs/common'

import { CentreStatus } from '../../../generated/prisma'
import { AuditService } from '../../audit/audit.service'
import { activeSupportGrantWhere, pendingSupportGrantWhere } from '../../auth/authorization/support-grant.reader'
import { SupportGrantStateEnum } from '../../auth/authorization/support-grant-state'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { AppConfigService } from '../../config/app-config.service'
import { PlatformDb } from '../db/platform-db.service'
import { PlatformActor } from '../platform-actor.service'
import { CreateSupportRequestReqDto, PlatformSupportRequestDto } from './support-requests.dto'
import { SUPPORT_REQUEST_SELECT, SupportRequestModel, SupportRequestsMapper } from './support-requests.mapper'

/** "Moje žádosti" lists the caller's requests of the last 30 days (customers design §4.1). */
const MINE_WINDOW_MS = 30 * 24 * 3_600_000

/**
 * XC-20 (customers design §2.11, §8.5): a platform admin asks one centre for access to its customer data. The request
 * binds the caller's own `UserAccount` (`PlatformActor`, by token subject; ADR-0018), never an e-mail. Each method is
 * `PlatformActor.accountId()` (its own step) and then one `PlatformDb.run` step as `bts_platform`.
 */
@Injectable()
export class SupportRequestsService {
  constructor(
    private readonly platformDb: PlatformDb,
    private readonly actor: PlatformActor,
    private readonly audit: AuditService,
    private readonly mapper: SupportRequestsMapper,
    private readonly config: AppConfigService,
  ) {}

  /**
   * One open request or active grant per centre and platform admin (409 SUPPORT_REQUEST_OPEN), checked under a
   * transaction-scoped advisory lock on the pair, so two concurrent requests create one row. A suspended centre → 409.
   */
  async create(centreId: string, dto: CreateSupportRequestReqDto): Promise<PlatformSupportRequestDto> {
    const accountId = await this.actor.accountId()
    return this.platformDb.run(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`support:${centreId}:${accountId}`}, 0))`
      const centre = await tx.centre.findUniqueOrThrow({
        where: { id: centreId, deletedAt: null },
        select: { status: true },
      })
      if (centre.status === CentreStatus.suspended) {
        throw new AppException(HttpStatus.CONFLICT, ErrorCodeEnum.CENTRE_SUSPENDED, 'This centre is suspended.')
      }
      const now = new Date()
      const open = await tx.supportGrant.findFirst({
        where: {
          centreId,
          granteeAccountId: accountId,
          OR: [pendingSupportGrantWhere(now), activeSupportGrantWhere(now)],
        },
        select: { id: true },
      })
      if (open) {
        throw new AppException(
          HttpStatus.CONFLICT,
          ErrorCodeEnum.SUPPORT_REQUEST_OPEN,
          'You already have an open request or an active access at this centre.',
        )
      }
      // createdAt from the api clock: the 24 h lapse is measured on it (support-grant-state.ts).
      const request = await tx.supportGrant.create({
        data: { centreId, granteeAccountId: accountId, reason: dto.reason, createdAt: now, updatedBy: accountId },
        select: SUPPORT_REQUEST_SELECT,
      })
      await this.audit.recordPlatform(
        tx,
        {
          entityType: 'SupportGrant',
          entityId: request.id,
          oldValues: null,
          newValues: { state: SupportGrantStateEnum.PENDING, validUntil: null },
        },
        accountId,
      )
      return this.mapper.mapSupportRequestToDto(request, this.extra(now))
    })
  }

  async getMine(): Promise<PlatformSupportRequestDto[]> {
    const accountId = await this.actor.accountId()
    const now = new Date()
    const requests: SupportRequestModel[] = await this.platformDb.run((tx) =>
      tx.supportGrant.findMany({
        where: {
          granteeAccountId: accountId,
          deletedAt: null,
          createdAt: { gte: new Date(now.getTime() - MINE_WINDOW_MS) },
        },
        select: SUPPORT_REQUEST_SELECT,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      }),
    )
    return this.mapper.mapArraySupportRequestToDto(requests, this.extra(now))
  }

  private extra(now: Date) {
    return {
      now,
      publicWeb: this.config.publicWeb,
      baseDomains: this.config.tenancy.centreBaseDomains,
      env: this.config.system.env,
    }
  }
}
