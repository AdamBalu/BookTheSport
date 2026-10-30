import { ApiProperty } from '@nestjs/swagger'
import { IsUUID } from 'class-validator'

import { ProfileSideDto } from '../card/customer-card.dto'
import { MergeFillEnum, MergeRefusalEnum } from './merge.enum'

/** `GET /customers/:customerId/merge-preview?duplicateId=`: the path names the survivor. */
export class MergePreviewQuery {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  duplicateId: string
}

/** `POST /customers/:customerId/merge`: the path names the survivor, the body the profile merged into it. */
export class MergeReqDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  duplicateId: string
}

/** The counts of rows each merge step moves, keyed by the steps' count names (`bookings`, `orders`, `watches`, …). */
const MOVE_COUNTS = { type: 'object', additionalProperties: { type: 'integer' } } as const

/** CUS-4: both sides and every count, shown before the confirm (a merge cannot be undone, owner question Q2). */
export class MergePreviewDto {
  @ApiProperty({ type: ProfileSideDto })
  survivor: ProfileSideDto

  @ApiProperty({ type: ProfileSideDto })
  duplicate: ProfileSideDto

  @ApiProperty()
  allowed: boolean

  @ApiProperty({ enum: MergeRefusalEnum, enumName: 'MergeRefusal', nullable: true })
  refusal: MergeRefusalEnum | null

  /** The core counts (`memberships`, `notes`) plus every registered step's preview counts. */
  @ApiProperty({ ...MOVE_COUNTS, example: { memberships: 1, notes: 0, bookings: 2, orders: 2, watches: 0 } })
  moves: Record<string, number>

  /** Overlapping memberships the merge revokes (the one valid longer survives). */
  @ApiProperty({ type: 'integer' })
  revokedMemberships: number

  @ApiProperty({ enum: MergeFillEnum, enumName: 'MergeFill', isArray: true })
  fills: MergeFillEnum[]

  /** The duplicate's block moves to the survivor (a merge never drops a block). */
  @ApiProperty()
  carriesBlock: boolean
}

export class MergeResultDto {
  @ApiProperty({ format: 'uuid' })
  survivorId: string

  @ApiProperty({ ...MOVE_COUNTS, example: { memberships: 1, notes: 0, bookings: 2, orders: 2, watches: 0 } })
  moved: Record<string, number>
}
