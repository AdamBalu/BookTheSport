import { Injectable } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { Prisma } from '../../../generated/prisma'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { SUPPORT_REQUEST_TTL_MS } from './support-grant-state'

type TenantTx = TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>['tx']

/** An active support grant at the resolved centre, as the actor context carries it (XC-20). */
export interface SupportAccess {
  grantId: string
  /** The platform admin's UserAccount id: the actor of every `support_view` row. */
  granteeAccountId: string
  validUntil: Date
}

/** `active` (customers design §2.11) as a filter: approved, not yet past `validUntil`, not revoked. */
export const activeSupportGrantWhere = (now: Date) =>
  ({
    approvedAt: { not: null },
    validUntil: { gt: now },
    declinedAt: null,
    revokedAt: null,
    deletedAt: null,
  }) satisfies Prisma.SupportGrantWhereInput

/** `pending` as a filter: neither approved, declined nor revoked, requested less than 24 h ago. */
export const pendingSupportGrantWhere = (now: Date) =>
  ({
    approvedAt: null,
    declinedAt: null,
    revokedAt: null,
    deletedAt: null,
    createdAt: { gt: new Date(now.getTime() - SUPPORT_REQUEST_TTL_MS) },
  }) satisfies Prisma.SupportGrantWhereInput

/**
 * The support side of the authorisation source (customers design §8.5): the caller's active grant at the centre `tx`
 * runs under (RLS), read only from `centre_support_grant`, like `StaffAccessReader` reads `StaffMember`. The grant binds
 * the requester's own account (ADR-0018), matched here by the token subject, never by an e-mail.
 */
@Injectable()
export class SupportGrantReader {
  async findActive(tx: TenantTx, subject: string, now: Date): Promise<SupportAccess | null> {
    const grant = await tx.supportGrant.findFirst({
      where: { ...activeSupportGrantWhere(now), granteeAccount: { keycloakSubject: subject } },
      select: { id: true, granteeAccountId: true, validUntil: true },
      orderBy: [{ validUntil: 'desc' }, { id: 'asc' }],
    })
    if (!grant?.granteeAccountId || !grant.validUntil) return null
    return { grantId: grant.id, granteeAccountId: grant.granteeAccountId, validUntil: grant.validUntil }
  }
}
