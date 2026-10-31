import { ApiProperty, IntersectionType } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import { IsEnum, IsInt, IsUUID, Max, Min } from 'class-validator'

import { PaginatedQuery } from '../../common/dto/paginator.dto'
import { IsLocalDate } from '../../common/validation/is-local-date.decorator'
import { NotRequired } from '../../common/validation/not-required.decorator'
import {
  ActorKindEnum,
  AuditActionEnum,
  AuditCategoryEnum,
  AuditChangeKindEnum,
  AuditObjectEnum,
} from './audit-log.enum'

const PAGE_SIZE_DEFAULT = 50
const PAGE_SIZE_MAX = 100

/** The log's search (design §2.2): no free text, so no personal value in a query string. */
export class AuditLogFilterDto {
  /** First day, in the centre's calendar; default 30 days back. */
  @ApiProperty({ required: false, format: 'date' })
  @NotRequired()
  @IsLocalDate()
  from?: string

  /** Last day, in the centre's calendar; default today. At most 92 days from `from`, else 400 VALIDATION_FAILED. */
  @ApiProperty({ required: false, format: 'date' })
  @NotRequired()
  @IsLocalDate()
  to?: string

  @ApiProperty({ required: false, enum: AuditCategoryEnum, enumName: 'AuditCategory' })
  @NotRequired()
  @IsEnum(AuditCategoryEnum)
  category?: AuditCategoryEnum

  /** An `AuditLogActorDto.accountId`; another centre's staff matches nothing. */
  @ApiProperty({ required: false, format: 'uuid' })
  @NotRequired()
  @IsUUID()
  actorAccountId?: string

  /** Another centre's profile answers 404. Follows merges: the survivor and everything merged into it. */
  @ApiProperty({ required: false, format: 'uuid' })
  @NotRequired()
  @IsUUID()
  customerId?: string
}

export class AuditLogQueryDto extends IntersectionType(PaginatedQuery, AuditLogFilterDto) {
  @ApiProperty({ required: false, default: PAGE_SIZE_DEFAULT, type: 'integer', minimum: 1, maximum: PAGE_SIZE_MAX })
  @NotRequired()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(PAGE_SIZE_MAX)
  override pageSize = PAGE_SIZE_DEFAULT
}

export class AuditLogActorRefDto {
  @ApiProperty({ enum: ActorKindEnum, enumName: 'ActorKind' })
  kind: ActorKindEnum

  /** A staff member's short name; null for any other kind and for an account gone or anchored. */
  @ApiProperty({ type: String, nullable: true })
  name: string | null
}

/** Where a booking sits now, so the calendar opens on its day and activity. */
export class AuditBookingSlotDto {
  /** The booking's day in the centre's calendar. */
  @ApiProperty({ format: 'date' })
  date: string

  @ApiProperty({ format: 'uuid' })
  activityId: string
}

export class AuditLogObjectDto {
  @ApiProperty({ enum: AuditObjectEnum, enumName: 'AuditObject' })
  type: AuditObjectEnum

  @ApiProperty()
  id: string

  /**
   * The object's current name; null when it has none of its own, is gone (`deleted`), or is a staff member who has not
   * activated yet (type `staff`: names stay hidden until then, ADR-0023).
   */
  @ApiProperty({ type: String, nullable: true })
  label: string | null

  /** The row was hard-deleted, so it has no label ("Smazaný záznam"). */
  @ApiProperty()
  deleted: boolean

  /** The customer the row is about: the survivor after a merge. */
  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  customerId: string | null

  /** Only on a booking's row. */
  @ApiProperty({ required: false, type: AuditBookingSlotDto })
  bookingSlot?: AuditBookingSlotDto
}

export class AuditChangeDto {
  /** The path of the value, e.g. `rows.0.priceMinor`. */
  @ApiProperty()
  field: string

  @ApiProperty({ enum: AuditChangeKindEnum, enumName: 'AuditChangeKind' })
  kind: AuditChangeKindEnum

  @ApiProperty({ type: String, nullable: true })
  from: string | null

  @ApiProperty({ type: String, nullable: true })
  to: string | null
}

export class AuditLogRowDto {
  /** `audit:12`, `event:34` or `view:56`: stable, so a client can de-duplicate pages. */
  @ApiProperty()
  id: string

  @ApiProperty()
  at: Date

  @ApiProperty({ enum: AuditCategoryEnum, enumName: 'AuditCategory' })
  category: AuditCategoryEnum

  @ApiProperty({ enum: AuditActionEnum, enumName: 'AuditAction' })
  action: AuditActionEnum

  @ApiProperty({ type: AuditLogActorRefDto })
  actor: AuditLogActorRefDto

  @ApiProperty({ type: AuditLogObjectDto })
  object: AuditLogObjectDto

  @ApiProperty({ type: [AuditChangeDto] })
  changes: AuditChangeDto[]

  /** The changes past the row's cap ("a další 3"). */
  @ApiProperty()
  moreChanges: number
}

/** One choice of the "Personál" filter: deactivated and anchored members too (design §14.1 call 6). */
export class AuditLogActorDto {
  @ApiProperty({ format: 'uuid' })
  accountId: string

  @ApiProperty({ type: String, nullable: true })
  name: string | null

  @ApiProperty()
  deactivated: boolean
}
