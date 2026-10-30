import { Injectable } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { DataAccessKind } from '../../generated/prisma'
import { ActorContextStore } from '../auth/authorization/actor-context.store'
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

  /** A staff member opened the customer card: at most one `card_view` per actor and profile per 5 minutes. */
  async recordCardView(tx: TenantTx, profileId: string): Promise<void> {
    const centreId = this.centreId()
    const { staff } = this.actors.get()
    // Fail closed: only staff of the resolved centre open a card here (support reads go through recordSupport).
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
   * A platform admin read customers under a support grant (XC-20): one `support_view` per profile, never coalesced.
   * The caller must have verified that `grantId` is active now and was granted to this actor (T7's support guard): this
   * method only records it, and the log has no foreign key that would catch a wrong id.
   */
  async recordSupport(tx: TenantTx, profileIds: readonly string[], grantId: string): Promise<void> {
    if (profileIds.length === 0) return
    const centreId = this.centreId()
    const actor = this.actors.get()
    // Fail closed: only a platform admin with 2FA reads under a grant.
    if (!actor.platformAdmin) throw new Error('A support view needs a platform admin actor.')
    const account = await tx.userAccount.findUniqueOrThrow({
      where: { keycloakSubject: actor.subject },
      select: { id: true },
    })
    const now = new Date()
    await tx.personalDataAccess.createMany({
      data: profileIds.map((customerProfileId) => ({
        centreId,
        actorAccountId: account.id,
        customerProfileId,
        supportGrantId: grantId,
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
