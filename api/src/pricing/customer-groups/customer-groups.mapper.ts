import { Injectable } from '@nestjs/common'

import { CustomerGroup, GroupJoinRule, GroupValidityKind, Prisma } from '../../../generated/prisma'
import { fromLocalDate, toLocalDate } from '../../catalogue/availability/local-time'
import {
  CreateCustomerGroupDto,
  CustomerGroupDto,
  GroupValidityDto,
  UpdateCustomerGroupDto,
} from './customer-groups.dto'
import { GroupJoinRuleEnum, GroupValidityKindEnum } from './customer-groups.enum'
import { GroupValidityRule } from './group-validity'

export interface CustomerGroupExtra {
  memberCount: number
}

interface CustomerGroupCreateExtra {
  centreId: string
  sortOrder: number
  updatedBy: string
}

/** The columns a validity rule is stored in (CHECK `pricing_customer_group_validity`). */
export type ValidityColumns = Pick<
  CustomerGroup,
  'validityKind' | 'validUntilDate' | 'validUntilMmdd' | 'validityMonths'
>

/** The settings an admin edits: the name and the validity rule. */
export type CustomerGroupSettings = Pick<CustomerGroup, 'name'> & ValidityColumns

const JOIN_RULES: Record<GroupJoinRule, GroupJoinRuleEnum> = {
  [GroupJoinRule.automatic]: GroupJoinRuleEnum.AUTOMATIC,
  [GroupJoinRule.manual]: GroupJoinRuleEnum.MANUAL,
  [GroupJoinRule.desk_verified]: GroupJoinRuleEnum.DESK_VERIFIED,
  [GroupJoinRule.membership]: GroupJoinRuleEnum.MEMBERSHIP,
}

const GROUP_JOIN_RULES: Record<GroupJoinRuleEnum, GroupJoinRule> = {
  [GroupJoinRuleEnum.AUTOMATIC]: GroupJoinRule.automatic,
  [GroupJoinRuleEnum.MANUAL]: GroupJoinRule.manual,
  [GroupJoinRuleEnum.DESK_VERIFIED]: GroupJoinRule.desk_verified,
  [GroupJoinRuleEnum.MEMBERSHIP]: GroupJoinRule.membership,
}

const VALIDITY_KINDS: Record<GroupValidityKind, GroupValidityKindEnum> = {
  [GroupValidityKind.permanent]: GroupValidityKindEnum.PERMANENT,
  [GroupValidityKind.until_date]: GroupValidityKindEnum.UNTIL_DATE,
  [GroupValidityKind.yearly]: GroupValidityKindEnum.YEARLY,
  [GroupValidityKind.months]: GroupValidityKindEnum.MONTHS,
  [GroupValidityKind.document]: GroupValidityKindEnum.DOCUMENT,
}

const GROUP_VALIDITY_KINDS: Record<GroupValidityKindEnum, GroupValidityKind> = {
  [GroupValidityKindEnum.PERMANENT]: GroupValidityKind.permanent,
  [GroupValidityKindEnum.UNTIL_DATE]: GroupValidityKind.until_date,
  [GroupValidityKindEnum.YEARLY]: GroupValidityKind.yearly,
  [GroupValidityKindEnum.MONTHS]: GroupValidityKind.months,
  [GroupValidityKindEnum.DOCUMENT]: GroupValidityKind.document,
}

@Injectable()
export class CustomerGroupsMapper {
  mapCustomerGroupToDto(group: CustomerGroup, extra: CustomerGroupExtra): CustomerGroupDto {
    const rule = this.ruleOfGroup(group)
    return {
      id: group.id,
      name: group.name,
      isDefault: group.joinRule === GroupJoinRule.automatic,
      joinRule: JOIN_RULES[group.joinRule],
      validity: {
        kind: VALIDITY_KINDS[rule.kind],
        untilDate: rule.untilDate,
        untilMmdd: rule.untilMmdd,
        months: rule.months,
      },
      memberCount: extra.memberCount,
      sortOrder: group.sortOrder,
      archivedAt: group.archivedAt,
    }
  }

  mapArrayCustomerGroupToDto(groups: CustomerGroup[], extras: Map<string, CustomerGroupExtra>): CustomerGroupDto[] {
    return groups.map((group) => this.mapCustomerGroupToDto(group, extras.get(group.id) ?? { memberCount: 0 }))
  }

  createCustomerGroupFromDto(
    dto: CreateCustomerGroupDto,
    extra: CustomerGroupCreateExtra,
  ): Prisma.CustomerGroupUncheckedCreateInput {
    return {
      centreId: extra.centreId,
      name: dto.name,
      sortOrder: extra.sortOrder,
      joinRule: this.joinRuleOfDto(dto.joinRule),
      ...this.validityColumnsOf(this.ruleOfDto(dto.validity)),
      updatedBy: extra.updatedBy,
    }
  }

  /** The group's settings with the request's keys applied. */
  patchCustomerGroupFromDto(dto: UpdateCustomerGroupDto, group: CustomerGroup): CustomerGroupSettings {
    return {
      name: dto.name ?? group.name,
      ...(dto.validity === undefined
        ? this.validityColumnsOf(this.ruleOfGroup(group))
        : this.validityColumnsOf(this.ruleOfDto(dto.validity))),
    }
  }

  joinRuleOfDto(joinRule: GroupJoinRuleEnum): GroupJoinRule {
    return GROUP_JOIN_RULES[joinRule]
  }

  /** A request's rule (body or query; an absent parameter is null) in the form `defaultValidUntil` takes. */
  ruleOfDto(dto: Pick<GroupValidityDto, 'kind'> & Partial<Omit<GroupValidityDto, 'kind'>>): GroupValidityRule {
    return {
      kind: GROUP_VALIDITY_KINDS[dto.kind],
      untilDate: dto.untilDate ?? null,
      untilMmdd: dto.untilMmdd ?? null,
      months: dto.months ?? null,
    }
  }

  ruleOfGroup(group: ValidityColumns): GroupValidityRule {
    return {
      kind: group.validityKind,
      untilDate: group.validUntilDate === null ? null : toLocalDate(group.validUntilDate),
      untilMmdd: group.validUntilMmdd,
      months: group.validityMonths,
    }
  }

  validityColumnsOf(rule: GroupValidityRule): ValidityColumns {
    return {
      validityKind: rule.kind,
      validUntilDate: rule.untilDate === null ? null : fromLocalDate(rule.untilDate),
      validUntilMmdd: rule.untilMmdd,
      validityMonths: rule.months,
    }
  }
}
