import { ApiProperty } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import { IsInt, IsOptional, Max, Min } from 'class-validator'

export interface Paginator<T> {
  data: T[]
  pageSize: number
  pageNumber: number
  pageCount: number
  total: number
}

/**
 * Deviation from the reference (review of T5): the envelope class is named per resource (`StaffMemberDto` →
 * `StaffMemberPage`). Swagger keys schemas by class name, so the reference's shared `GetManyAndCount` would make the
 * second paginated list silently overwrite the first one in openapi.json.
 */
export function GetPaginatedDto<T>(ResourceClass: new () => T) {
  class GetManyAndCount implements Paginator<T> {
    @ApiProperty({ type: [ResourceClass] })
    data: T[]

    @ApiProperty()
    pageSize: number

    @ApiProperty()
    pageNumber: number

    @ApiProperty()
    pageCount: number

    @ApiProperty()
    total: number
  }
  Object.defineProperty(GetManyAndCount, 'name', { value: `${ResourceClass.name.replace(/Dto$/, '')}Page` })
  return GetManyAndCount
}

/** Base class of every paginated list query DTO: `class ProductsQuery extends PaginatedQuery { ...filters }`. */
export class PaginatedQuery {
  // Whole numbers only, and at least one row per page: 0 made `pageCount` infinite, 1.5 a fractional offset.
  @ApiProperty({ required: false, default: 100, type: 'integer', minimum: 1, maximum: 1000 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1000)
  pageSize = 100

  @ApiProperty({ required: false, default: 0, type: 'integer', minimum: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  pageNumber = 0
}
