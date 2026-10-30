import { ApiProperty } from '@nestjs/swagger'
import { Transform, Type } from 'class-transformer'
import { IsNumber, IsOptional, IsUUID, Max, Min } from 'class-validator'

import { PaginatedQuery } from '../../common/dto/paginator.dto'
import { DataJobFailureEnum, RestoreStatusEnum, SnapshotKindEnum, SnapshotStatusEnum } from './snapshots.enum'

/** One export of one centre (design §7): aggregates only, never a download link (XC-20). */
export class CentreSnapshotDto {
  @ApiProperty({ format: 'uuid' })
  id: string

  @ApiProperty({ enum: SnapshotKindEnum, enumName: 'SnapshotKind' })
  kind: SnapshotKindEnum

  @ApiProperty({ enum: SnapshotStatusEnum, enumName: 'SnapshotStatus' })
  status: SnapshotStatusEnum

  /** Of the encrypted archive, once ready. */
  @ApiProperty({ type: Number, nullable: true })
  byteSize: number | null

  @ApiProperty()
  createdAt: Date

  @ApiProperty({ type: Date, nullable: true })
  finishedAt: Date | null

  @ApiProperty({ type: Date, nullable: true })
  expiresAt: Date | null

  @ApiProperty({ enum: DataJobFailureEnum, enumName: 'DataJobFailure', nullable: true })
  failureCode: DataJobFailureEnum | null
}

/** One restore of a snapshot into a suspended or absent centre (design §7). */
export class CentreRestoreDto {
  @ApiProperty({ format: 'uuid' })
  id: string

  @ApiProperty({ format: 'uuid' })
  centreId: string

  @ApiProperty({ format: 'uuid' })
  snapshotId: string

  @ApiProperty({ enum: RestoreStatusEnum, enumName: 'RestoreStatus' })
  status: RestoreStatusEnum

  @ApiProperty({ enum: DataJobFailureEnum, enumName: 'DataJobFailure', nullable: true })
  failureCode: DataJobFailureEnum | null

  @ApiProperty()
  createdAt: Date

  @ApiProperty({ type: Date, nullable: true })
  finishedAt: Date | null
}

/** The restore dialog lists a few recent snapshots; a page size of 0 would make `pageCount` infinite. */
const SNAPSHOT_PAGE_SIZE = 20
const SNAPSHOT_PAGE_SIZE_MAX = 100

export class CentreSnapshotQueryDto extends PaginatedQuery {
  @ApiProperty({ required: false, default: SNAPSHOT_PAGE_SIZE, type: Number })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  @Max(SNAPSHOT_PAGE_SIZE_MAX)
  override pageSize = SNAPSHOT_PAGE_SIZE
}

export class CreateRestoreDto {
  /** A snapshot of this database or, through the shared store, of another one (design §6). */
  @ApiProperty({ format: 'uuid' })
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.toLowerCase() : value))
  @IsUUID()
  snapshotId: string
}
