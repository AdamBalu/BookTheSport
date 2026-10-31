import { Injectable } from '@nestjs/common'

import { Prisma, StaffMember, StaffRole, UserAccount } from '../../generated/prisma'
import { StaffRoleEnum } from '../auth/authorization/staff-role.enum'
import { InviteStaffDto, StaffMemberDto, UpdateStaffDto } from './staff.dto'

type StaffMemberWithAccount = StaffMember & { userAccount: UserAccount }

/** What an invitation grants; the names never reach the membership. */
type StaffGrant = Pick<InviteStaffDto, 'role' | 'canRefund' | 'canExport'>

interface StaffMemberExtra {
  centreId: string
  userAccountId: string
  /** The acting UserAccount id (NFR-11: never an e-mail), or null when none is known. */
  updatedBy: string | null
}

type StaffActorExtra = Pick<StaffMemberExtra, 'updatedBy'> & { now: Date }

interface StaffMemberNames {
  firstName: string | null
  lastName: string | null
}

const HIDDEN_NAMES: StaffMemberNames = { firstName: null, lastName: null }

const ROLES: Record<StaffRole, StaffRoleEnum> = {
  [StaffRole.reception]: StaffRoleEnum.RECEPTION,
  [StaffRole.centre_admin]: StaffRoleEnum.CENTRE_ADMIN,
}

const STAFF_ROLES: Record<StaffRoleEnum, StaffRole> = {
  [StaffRoleEnum.RECEPTION]: StaffRole.reception,
  [StaffRoleEnum.CENTRE_ADMIN]: StaffRole.centre_admin,
}

@Injectable()
export class StaffMapper {
  /**
   * GDPR (review of T5): the account's own name is shown once the member has signed in with 2FA at this centre;
   * before that only the names the admin typed (`names`, in the invitation answer) or null, never the name an
   * existing account registered.
   */
  mapStaffMemberToDto(member: StaffMemberWithAccount, names?: StaffMemberNames): StaffMemberDto {
    const admin = member.role === StaffRole.centre_admin
    const accountErased = member.userAccount.erasureRequestedAt !== null
    const shown = accountErased
      ? HIDDEN_NAMES
      : (names ?? (member.activatedAt === null ? HIDDEN_NAMES : member.userAccount))
    return {
      id: member.id,
      firstName: shown.firstName,
      lastName: shown.lastName,
      email: accountErased ? null : member.userAccount.email,
      accountErased,
      role: ROLES[member.role],
      canRefund: admin || member.canRefund,
      canExport: admin || member.canExport,
      twoFactorActive: member.activatedAt !== null,
      lastSignInAt: member.lastSignInAt,
      invitationSentAt: member.invitationSentAt,
      deactivatedAt: member.deactivatedAt,
    }
  }

  mapArrayStaffMemberToDto(members: StaffMemberWithAccount[]): StaffMemberDto[] {
    return members.map((member) => this.mapStaffMemberToDto(member))
  }

  mapStaffRoleFromDto(role: StaffRoleEnum): StaffRole {
    return STAFF_ROLES[role]
  }

  createStaffMemberFromDto(dto: StaffGrant, extra: StaffMemberExtra): Prisma.StaffMemberUncheckedCreateInput {
    return {
      centreId: extra.centreId,
      userAccountId: extra.userAccountId,
      role: STAFF_ROLES[dto.role],
      canRefund: dto.canRefund,
      canExport: dto.canExport,
      updatedBy: extra.updatedBy,
    }
  }

  /** A deactivated member invited again: the new role and permissions, active, the setup e-mail still to be sent. */
  reactivateStaffMemberFromDto(
    dto: StaffGrant,
    extra: Pick<StaffMemberExtra, 'updatedBy'>,
  ): Prisma.StaffMemberUpdateInput {
    return {
      role: STAFF_ROLES[dto.role],
      canRefund: dto.canRefund,
      canExport: dto.canExport,
      deactivatedAt: null,
      invitationSentAt: null,
      updatedBy: extra.updatedBy,
    }
  }

  /** Only the keys the request carries; `deactivated` keeps an existing deactivation instant. */
  patchStaffMemberFromDto(
    dto: UpdateStaffDto,
    member: StaffMember,
    extra: StaffActorExtra,
  ): Prisma.StaffMemberUpdateInput {
    const deactivatedAt =
      dto.deactivated === undefined ? undefined : dto.deactivated ? (member.deactivatedAt ?? extra.now) : null
    return {
      ...(dto.role !== undefined ? { role: STAFF_ROLES[dto.role] } : {}),
      ...(dto.canRefund !== undefined ? { canRefund: dto.canRefund } : {}),
      ...(dto.canExport !== undefined ? { canExport: dto.canExport } : {}),
      ...(deactivatedAt !== undefined ? { deactivatedAt } : {}),
      updatedBy: extra.updatedBy,
    }
  }
}
