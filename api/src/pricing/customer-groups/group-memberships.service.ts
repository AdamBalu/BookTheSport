import { HttpStatus, Injectable } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import {
  CustomerGroup,
  CustomerGroupMembership,
  GroupJoinRule,
  GroupMembershipSource,
  GroupValidityKind,
} from '../../../generated/prisma'
import { AuditService } from '../../audit/audit.service'
import { StaffRoleEnum } from '../../auth/authorization/staff-role.enum'
import { fromLocalDate, LocalDate, todayIn, toLocalDate } from '../../catalogue/availability/local-time'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { exclusionViolation } from '../../common/exceptions/exclusion-violation'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { CentreContextStore } from '../../tenancy/centre-context.store'
import { CentreModuleEnum } from '../../tenancy/centre-modules'
import { ConfigScope } from '../../tenancy/config-scope'
import { requireModule } from '../../tenancy/require-module'
import { CustomerGroupsMapper } from './customer-groups.mapper'
import { defaultValidUntil } from './group-validity'

type TenantTx = TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>['tx']

const MEMBERSHIP_OVERLAP = 'pricing_group_membership_no_overlap'
/** A document's expiry entered at the desk lies at most this far ahead (customers design §2.4). */
const DOCUMENT_EXPIRY_MAX_YEARS = 10

/** The desk grants into a group of this join rule with this source (customers design §2.4). */
const GRANT_SOURCES: Partial<Record<GroupJoinRule, GroupMembershipSource>> = {
  [GroupJoinRule.manual]: GroupMembershipSource.manual,
  [GroupJoinRule.desk_verified]: GroupMembershipSource.desk_verified,
}
/** Rows managed elsewhere: a membership product's, and (for a renewal) the centre's old system's. */
const RENEW_MANAGED: readonly GroupMembershipSource[] = [
  GroupMembershipSource.membership,
  GroupMembershipSource.imported,
]

export interface GrantMembershipInput {
  profileId: string
  groupId: string
  /** The granting staff member (`grantedByStaffId`) and their role (manual groups are the centre admin's). */
  staffId: string
  role: StaffRoleEnum
  /** A `document` group's expiry as entered at the desk; every other rule forbids it. */
  validUntil: LocalDate | null
}

export interface RevokeMembershipInput {
  profileId: string
  membershipId: number
  role: StaffRoleEnum
}

export interface GrantedMembership {
  membershipId: number
  /** The customer already held the group: that membership's `validUntil` was renewed instead of a new row. */
  renewed: boolean
}

/** A row of a sold membership (passes design §2.3): its dates are the sale's, never the group's rule. */
export interface SaleMembershipInput {
  centreId: string
  profileId: string
  groupId: string
  membershipId: string
  validFrom: LocalDate
  validUntil: LocalDate
  updatedBy: string | null
}

/** The audited columns of a membership (customers design §6.3): ids, the source and dates, never personal values. */
const audited = (row: CustomerGroupMembership) => ({
  groupId: row.groupId,
  source: row.source,
  validFrom: toLocalDate(row.validFrom),
  validUntil: row.validUntil === null ? null : toLocalDate(row.validUntil),
  revokedAt: row.revokedAt,
})

const notGrantable = () =>
  new AppException(
    HttpStatus.CONFLICT,
    ErrorCodeEnum.GROUP_NOT_GRANTABLE,
    'Customers join this group automatically or through a membership product.',
  )

const managed = (message: string) =>
  new AppException(HttpStatus.CONFLICT, ErrorCodeEnum.GROUP_MEMBERSHIP_MANAGED, message)

const invalidValidity = (message: string) =>
  new AppException(HttpStatus.BAD_REQUEST, ErrorCodeEnum.INVALID_GROUP_VALIDITY, message)

/** Manual groups are granted and revoked by the centre admin (architect's call 15). */
function assertMayManage(joinRule: GroupJoinRule, role: StaffRoleEnum): void {
  if (joinRule === GroupJoinRule.manual && role !== StaffRoleEnum.CENTRE_ADMIN)
    throw new AppException(HttpStatus.FORBIDDEN, ErrorCodeEnum.FORBIDDEN, 'Your role does not allow this.')
}

/**
 * The one write path of group memberships (customers design §2.4, PRC-3, STU-1): the desk grants, renews and revokes
 * here, and student-status, passes and the importer reuse it. Validity comes only from `defaultValidUntil`. Every
 * write takes the shared configuration lock, so it never races a group archive or a validity recompute (which take it
 * exclusively); the overlap exclusion stays the backstop. Runs in the caller's tenant transaction; the caller holds the
 * profile's shared lock (customers design §6.1).
 */
@Injectable()
export class GroupMembershipsService {
  constructor(
    private readonly config: ConfigScope,
    private readonly centres: CentreContextStore,
    private readonly audit: AuditService,
    private readonly groups: CustomerGroupsMapper,
  ) {}

  /**
   * Into a non-archived manual or desk-verified group, valid from the centre's today. A current membership granted at
   * the desk (or by the customer) is renewed in place; one of a membership product or an import → 409.
   */
  async grant(tx: TenantTx, input: GrantMembershipInput): Promise<GrantedMembership> {
    await this.config.lockShared()
    const group = await tx.customerGroup.findUniqueOrThrow({ where: { id: input.groupId } })
    if (group.archivedAt !== null)
      throw new AppException(
        HttpStatus.CONFLICT,
        ErrorCodeEnum.CUSTOMER_GROUP_ARCHIVED,
        'The customer group is archived.',
      )
    if (group.validityKind === GroupValidityKind.document)
      requireModule(this.centres.modules(), CentreModuleEnum.STUDENT_STATUS)
    const source = GRANT_SOURCES[group.joinRule]
    if (source === undefined) throw notGrantable()
    assertMayManage(group.joinRule, input.role)
    const today = this.today()
    const validUntil = this.validUntilOf(group, today, input.validUntil)
    const current = await tx.customerGroupMembership.findFirst({
      where: {
        customerProfileId: input.profileId,
        groupId: group.id,
        revokedAt: null,
        OR: [{ validUntil: null }, { validUntil: { gte: fromLocalDate(today) } }],
      },
      orderBy: [{ validFrom: 'asc' }, { id: 'asc' }],
    })
    if (current !== null && RENEW_MANAGED.includes(current.source))
      throw managed('This membership is managed by a membership product or was imported; revoke it first.')
    const data = {
      source,
      validUntil: validUntil === null ? null : fromLocalDate(validUntil),
      grantedByStaffId: input.staffId,
      updatedBy: this.config.updatedBy(),
    }
    return this.withOverlapRule(async () => {
      if (current === null) {
        const created = await tx.customerGroupMembership.create({
          data: {
            ...data,
            centreId: this.config.centreId(),
            groupId: group.id,
            customerProfileId: input.profileId,
            validFrom: fromLocalDate(today),
          },
        })
        await this.record(tx, created, null, audited(created))
        return { membershipId: created.id, renewed: false }
      }
      const before = audited(current)
      if (before.validUntil === validUntil && before.source === source && current.grantedByStaffId === input.staffId)
        return { membershipId: current.id, renewed: true }
      const renewed = await tx.customerGroupMembership.update({ where: { id: current.id }, data })
      await this.record(tx, current, before, audited(renewed))
      return { membershipId: current.id, renewed: true }
    })
  }

  /**
   * A sold membership's row (MEM-1): only a sale writes into a `membership` group, and no audit entry follows, since an
   * online sale has no staff actor (passes design §10). No archived-group or join-rule check: what was paid for is
   * delivered (§8.2). The dates come from `latestEndOf`, so renewing leaves no overlap; a row with no end is refused
   * before the sale, by `hasOpenEnded`.
   */
  async grantBySale(tx: TenantTx, input: SaleMembershipInput): Promise<void> {
    await this.config.lockSharedOn(tx, input.centreId)
    await this.withOverlapRule(() =>
      tx.customerGroupMembership.create({
        data: {
          centreId: input.centreId,
          groupId: input.groupId,
          customerProfileId: input.profileId,
          source: GroupMembershipSource.membership,
          membershipId: input.membershipId,
          validFrom: fromLocalDate(input.validFrom),
          validUntil: fromLocalDate(input.validUntil),
          updatedBy: input.updatedBy,
        },
      }),
    )
  }

  /** The last day of the customer's live rows of the group, or null: where a renewal starts from. */
  async latestEndOf(tx: TenantTx, profileId: string, groupId: string): Promise<LocalDate | null> {
    const latest = await tx.customerGroupMembership.findFirst({
      where: { customerProfileId: profileId, groupId, revokedAt: null, validUntil: { not: null } },
      orderBy: { validUntil: 'desc' },
      select: { validUntil: true },
    })
    return latest?.validUntil ? toLocalDate(latest.validUntil) : null
  }

  /** A live row of the group with no end, such as an import's: a sold period could only overlap it. */
  async hasOpenEnded(tx: TenantTx, profileId: string, groupId: string): Promise<boolean> {
    const open = await tx.customerGroupMembership.findFirst({
      where: { customerProfileId: profileId, groupId, revokedAt: null, validUntil: null },
      select: { id: true },
    })
    return open !== null
  }

  /** Sets `revokedAt` (idempotent); a price the customer already confirmed stays (PRC-7). Returns the membership id. */
  async revoke(tx: TenantTx, input: RevokeMembershipInput): Promise<number> {
    await this.config.lockShared()
    const membership = await tx.customerGroupMembership.findFirstOrThrow({
      where: { id: input.membershipId, customerProfileId: input.profileId },
      include: { group: { select: { joinRule: true } } },
    })
    assertMayManage(membership.group.joinRule, input.role)
    if (membership.group.joinRule === GroupJoinRule.automatic) throw notGrantable()
    if (membership.source === GroupMembershipSource.membership || membership.membershipId !== null)
      throw managed('This membership comes from a membership product and ends with it.')
    const now = new Date()
    if (membership.revokedAt !== null && membership.revokedAt <= now) return membership.id
    const revoked = await tx.customerGroupMembership.update({
      where: { id: membership.id },
      data: { revokedAt: now, updatedBy: this.config.updatedBy() },
    })
    await this.record(tx, membership, { revokedAt: membership.revokedAt }, { revokedAt: revoked.revokedAt })
    return membership.id
  }

  /**
   * A voided sale ends its row (passes design §8.4), and only its row: a later period keeps its dates, with a gap (§15
   * case 11). A price the customer already confirmed stays (PRC-7).
   */
  async revokeBySale(
    tx: TenantTx,
    input: { centreId: string; membershipId: string; updatedBy: string },
  ): Promise<void> {
    await this.config.lockSharedOn(tx, input.centreId)
    const rows = await tx.customerGroupMembership.findMany({
      where: { membershipId: input.membershipId, revokedAt: null },
      select: { id: true, customerProfileId: true },
    })
    for (const row of rows) {
      const revoked = await tx.customerGroupMembership.update({
        where: { id: row.id },
        data: { revokedAt: new Date(), updatedBy: input.updatedBy },
        select: { revokedAt: true },
      })
      await this.record(tx, row, { revokedAt: null }, { revokedAt: revoked.revokedAt })
    }
  }

  /**
   * `defaultValidUntil` of the group's rule from today: a `document` group takes the expiry from the desk (today to
   * today + 10 years), every other rule refuses one. A rule whose end has already passed grants nothing.
   */
  private validUntilOf(group: CustomerGroup, today: LocalDate, entered: LocalDate | null): LocalDate | null {
    if (group.validityKind === GroupValidityKind.document) {
      const max = fromLocalDate(today)
      max.setUTCFullYear(max.getUTCFullYear() + DOCUMENT_EXPIRY_MAX_YEARS)
      if (entered === null || entered < today || entered > toLocalDate(max))
        throw invalidValidity('A document group needs the document’s expiry: today or later, at most 10 years ahead.')
    } else if (entered !== null) {
      throw invalidValidity('Only a document group takes an expiry date; this group computes its own.')
    }
    const validUntil = defaultValidUntil(this.groups.ruleOfGroup(group), today, entered)
    if (validUntil !== null && validUntil < today)
      throw invalidValidity('The group’s validity has already ended; change the group before granting it.')
    return validUntil
  }

  private today(): LocalDate {
    const centre = this.centres.get()
    if (!centre) throw new Error('A membership grant needs a resolved centre (CentreScope required).')
    return todayIn(centre.timezone)
  }

  private record(
    tx: TenantTx,
    membership: Pick<CustomerGroupMembership, 'id' | 'customerProfileId'>,
    oldValues: Record<string, unknown> | null,
    newValues: Record<string, unknown>,
  ): Promise<void> {
    return this.audit.record(tx, {
      entityType: 'CustomerGroupMembership',
      entityId: String(membership.id),
      oldValues,
      newValues,
      anchors: { customerProfileId: membership.customerProfileId },
    })
  }

  /** The overlap exclusion (23P01) of a membership write, mapped by the model written (ADR-0042). */
  private async withOverlapRule<T>(write: () => Promise<T>): Promise<T> {
    try {
      return await write()
    } catch (err: unknown) {
      if (exclusionViolation(err) === MEMBERSHIP_OVERLAP)
        throw new AppException(
          HttpStatus.CONFLICT,
          ErrorCodeEnum.GROUP_MEMBERSHIP_OVERLAP,
          'This customer already holds the group for part of that time.',
        )
      throw err
    }
  }
}
