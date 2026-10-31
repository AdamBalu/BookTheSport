import { ApiProperty } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import { IsBoolean, IsDefined, IsEnum, IsIn, IsInt, IsObject, ValidateIf, ValidateNested } from 'class-validator'

import { IncludeArchivedQuery } from '../../common/dto/include-archived.dto'
import { IsLocalDate } from '../../common/validation/is-local-date.decorator'
import { NotRequired } from '../../common/validation/not-required.decorator'
import { PlainName } from '../../common/validation/plain-name.decorator'
import { GroupJoinRuleEnum, GroupValidityKindEnum } from './customer-groups.enum'

/** Pricing design §2.1: a group's name and the bounds of its validity parameters. */
const NAME_MIN = 1
const NAME_MAX = 40
export const MMDD_MIN = 101
export const MMDD_MAX = 1231
export const MONTHS_MIN = 1
export const MONTHS_MAX = 60

/** The join rules an admin creates; `automatic` is the default group's alone. */
const CREATABLE_JOIN_RULES = [
  GroupJoinRuleEnum.MANUAL,
  GroupJoinRuleEnum.DESK_VERIFIED,
  GroupJoinRuleEnum.MEMBERSHIP,
] as const

/** `null` is validated as "explicitly none"; any other value must pass the rest. */
const UnlessNull = () => ValidateIf((_dto, value) => value !== null)

export class CustomerGroupQueryDto extends IncludeArchivedQuery {}

/**
 * A group's validity rule (XC-26): exactly its kind's parameter, the others null; `document` only for `desk_verified`;
 * `permanent` only for `membership`, whose product sets the dates; `untilDate` today or later, `untilMmdd` a calendar
 * day, `months` 1–60. Else 400 INVALID_GROUP_VALIDITY.
 */
export class GroupValidityDto {
  @ApiProperty({ enum: GroupValidityKindEnum, enumName: 'GroupValidityKind' })
  @IsEnum(GroupValidityKindEnum)
  kind: GroupValidityKindEnum

  /** `until_date`: every membership ends on this centre-local date. */
  @ApiProperty({ type: String, nullable: true, format: 'date' })
  @UnlessNull()
  @IsLocalDate()
  untilDate: string | null

  /** `yearly`: the next such day (MMDD, e.g. 630 = 30 June) on or after the grant date. */
  @ApiProperty({ type: Number, nullable: true, minimum: MMDD_MIN, maximum: MMDD_MAX, example: 630 })
  @UnlessNull()
  @IsInt()
  untilMmdd: number | null

  /** `months`: grant date + N months − 1 day. */
  @ApiProperty({ type: Number, nullable: true, minimum: MONTHS_MIN, maximum: MONTHS_MAX })
  @UnlessNull()
  @IsInt()
  months: number | null
}

/** `GET …/:groupId/impact`: a `GroupValidityDto` as a query string; an absent parameter is null. */
export class GroupValidityQueryDto {
  @ApiProperty({ enum: GroupValidityKindEnum, enumName: 'GroupValidityKind' })
  @IsEnum(GroupValidityKindEnum)
  kind: GroupValidityKindEnum

  @ApiProperty({ required: false, format: 'date' })
  @NotRequired()
  @IsLocalDate()
  untilDate?: string

  @ApiProperty({ required: false, type: Number, minimum: MMDD_MIN, maximum: MMDD_MAX, example: 630 })
  @NotRequired()
  @Type(() => Number)
  @IsInt()
  untilMmdd?: number

  @ApiProperty({ required: false, type: Number, minimum: MONTHS_MIN, maximum: MONTHS_MAX })
  @NotRequired()
  @Type(() => Number)
  @IsInt()
  months?: number
}

export class CustomerGroupDto {
  @ApiProperty()
  id: string

  /** Raw text: clients render it as text only (XC-19). */
  @ApiProperty()
  name: string

  /** The centre's `automatic` group ("Všichni"): locked, first column, everyone is in it. */
  @ApiProperty()
  isDefault: boolean

  @ApiProperty({ enum: GroupJoinRuleEnum, enumName: 'GroupJoinRule' })
  joinRule: GroupJoinRuleEnum

  @ApiProperty({ type: GroupValidityDto })
  validity: GroupValidityDto

  /** Memberships valid today; for the default group, the centre's customer profiles. */
  @ApiProperty()
  memberCount: number

  @ApiProperty()
  sortOrder: number

  @ApiProperty({ type: Date, nullable: true })
  archivedAt: Date | null
}

/** Appended last; the join rule is fixed after creation. */
export class CreateCustomerGroupDto {
  @ApiProperty({ minLength: NAME_MIN, maxLength: NAME_MAX })
  @PlainName(NAME_MIN, NAME_MAX)
  name: string

  @ApiProperty({ enum: CREATABLE_JOIN_RULES, enumName: 'CreatableGroupJoinRule' })
  @IsIn(CREATABLE_JOIN_RULES)
  joinRule: (typeof CREATABLE_JOIN_RULES)[number]

  @ApiProperty({ type: GroupValidityDto })
  @IsObject()
  @ValidateNested()
  @Type(() => GroupValidityDto)
  validity: GroupValidityDto
}

/**
 * Any subset. A new `validity` applies to new members at once; `applyToExisting: true` (which needs `validity`) also
 * recomputes the existing members' `validUntil` today, after the admin has seen `/impact` (XC-26).
 */
export class UpdateCustomerGroupDto {
  @ApiProperty({ required: false, minLength: NAME_MIN, maxLength: NAME_MAX })
  @NotRequired()
  @PlainName(NAME_MIN, NAME_MAX)
  name?: string

  @ApiProperty({ required: false, type: GroupValidityDto })
  @ValidateIf((dto: UpdateCustomerGroupDto) => dto.validity !== undefined || dto.applyToExisting === true)
  @IsDefined({
    message: ({ value }: { value: unknown }) =>
      value === null ? 'validity must not be null.' : 'validity must be given with applyToExisting.',
  })
  @IsObject()
  @ValidateNested()
  @Type(() => GroupValidityDto)
  validity?: GroupValidityDto

  /** Default false: existing members keep their validity ("Jen pro nové členy"). */
  @ApiProperty({ required: false, default: false })
  @NotRequired()
  @IsBoolean()
  applyToExisting?: boolean
}

/**
 * What `applyToExisting` would do with the rule, over the memberships valid today that no pass grants (pricing design
 * §4): how many change, how many of them end earlier, how many would end before today, and the one new `validUntil`
 * they all share, if any ("Všem 612 se platnost změní na 30. 6. 2027; 41 z nich tím skupinu ztratí dříve").
 */
export class GroupValidityImpactDto {
  @ApiProperty()
  memberCount: number

  @ApiProperty()
  endEarlierCount: number

  @ApiProperty()
  endedCount: number

  /** Members whose recomputed end would overlap another membership of theirs in the group: the recompute answers 409. */
  @ApiProperty()
  conflictCount: number

  @ApiProperty({ type: String, nullable: true, format: 'date' })
  uniformValidUntil: string | null

  /** False for `document`: the expiry is each member's document's, entered at the desk. */
  @ApiProperty()
  recomputable: boolean
}
