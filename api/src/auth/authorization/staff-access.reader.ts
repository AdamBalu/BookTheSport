import { Injectable } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { StaffRole } from '../../../generated/prisma'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { StaffRoleEnum } from './staff-role.enum'

type TenantTx = TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>['tx']

export interface StaffAccess {
  staffMemberId: string
  /** The member's UserAccount id: the actor of audit entries and `updatedBy` (NFR-11). */
  userAccountId: string
  role: StaffRoleEnum
  canRefund: boolean
  canExport: boolean
}

const ROLES: Record<StaffRole, StaffRoleEnum> = {
  [StaffRole.reception]: StaffRoleEnum.RECEPTION,
  [StaffRole.centre_admin]: StaffRoleEnum.CENTRE_ADMIN,
}

/** The authorisation source (ERD Choice 2): the caller's active membership at the centre `tx` runs under (RLS). */
@Injectable()
export class StaffAccessReader {
  /** A deactivated membership counts as none, so revocation takes effect on the next request. */
  async findActive(tx: TenantTx, subject: string): Promise<StaffAccess | null> {
    const member = await tx.staffMember.findFirst({
      where: { deactivatedAt: null, deletedAt: null, userAccount: { keycloakSubject: subject } },
      select: { id: true, userAccountId: true, role: true, canRefund: true, canExport: true },
    })
    if (!member) return null
    return {
      staffMemberId: member.id,
      userAccountId: member.userAccountId,
      role: ROLES[member.role],
      canRefund: member.canRefund,
      canExport: member.canExport,
    }
  }
}
