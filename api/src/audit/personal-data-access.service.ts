import { Injectable } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { DataAccessKind } from '../../generated/prisma'
import { ActorContextStore } from '../auth/authorization/actor-context.store'
import { SupportAccess } from '../auth/authorization/support-grant.reader'
import { ExtendedPrismaClient } from '../prisma/prisma.client'
import { CentreContextStore } from '../tenancy/centre-context.store'

type TenantTx = TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>['tx']

/** One `card_view` per actor and profile per window: refetches after an action would otherwise drown the log. */
export const CARD_VIEW_COALESCE_MS = 5 * 60 * 1000

/**
 * XC-16, CUS-5, XC-20 (ADR draft C): the append-only log of who viewed whose personal data, written in the request's
 * transaction. A row holds who, whom, the kind and the support grant, never content. `createdAt` comes from the api's
 * clock, the same one the coalescing window is measured on.
 */
@Injectable()
export class PersonalDataAccessService {
  constructor(
    private readonly actors: ActorContextStore,
    private readonly centres: CentreContextStore,
  ) {}

  /**
   * The customer card was opened: by staff, at most one `card_view` per actor and profile per 5 minutes; under a support
   * grant, one `support_view` every time (customers design §8.2).
   */
  async recordCardView(tx: TenantTx, profileId: string): Promise<void> {
    const centreId = this.centreId()
    const { staff, support } = this.actors.get()
    if (!staff && support) return this.writeSupport(tx, [profileId], support)
    // Fail closed: only staff of the resolved centre or a support reader open a card.
    if (!staff) throw new Error('A card view needs a staff actor.')
    const now = new Date()
    const recent = await tx.personalDataAccess.findFirst({
      where: {
        actorAccountId: staff.userAccountId,
        customerProfileId: profileId,
        kind: DataAccessKind.card_view,
        createdAt: { gt: new Date(now.getTime() - CARD_VIEW_COALESCE_MS) },
      },
      select: { id: true },
    })
    if (recent) return
    await tx.personalDataAccess.create({
      data: {
        centreId,
        actorAccountId: staff.userAccountId,
        customerProfileId: profileId,
        kind: DataAccessKind.card_view,
        createdAt: now,
      },
    })
  }

  /**
   * A read on one of the four support routes (`SUPPORT_ROUTES`) returned these profiles (XC-20): under a support grant,
   * one `support_view` per profile, never coalesced; for staff nothing (staff search, lists and history are not logged,
   * owner Q1). The grant is the one `AccessGuard` found active for this actor at this centre (`ActorContext.support`),
   * never an id a caller passes: the log has no foreign key that would catch a wrong one.
   */
  async recordSupportRead(tx: TenantTx, profileIds: readonly string[]): Promise<void> {
    const { staff, support } = this.actors.get()
    if (staff) return
    // Fail closed: a support route admits staff or a support reader only.
    if (!support) throw new Error('A support view needs a platform admin actor with an active grant.')
    await this.writeSupport(tx, profileIds, support)
  }

  private async writeSupport(tx: TenantTx, profileIds: readonly string[], support: SupportAccess): Promise<void> {
    if (profileIds.length === 0) return
    const centreId = this.centreId()
    const now = new Date()
    await tx.personalDataAccess.createMany({
      data: profileIds.map((customerProfileId) => ({
        centreId,
        actorAccountId: support.granteeAccountId,
        customerProfileId,
        supportGrantId: support.grantId,
        kind: DataAccessKind.support_view,
        createdAt: now,
      })),
    })
  }

  private centreId(): string {
    const centre = this.centres.get()
    if (!centre) throw new Error('A personal-data view needs a resolved centre.')
    return centre.id
  }
}
