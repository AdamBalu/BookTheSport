import { ApiProperty } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import { IsNumber, IsOptional, Max, Min } from 'class-validator'

export interface Paginator<T> {
  data: T[]
  pageSize: number
  pageNumber: number
  pageCount: number
  total: number
}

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
  return GetManyAndCount
}

/** Base class of every paginated list query DTO: `class ProductsQuery extends PaginatedQuery { ...filters }`. */
export class PaginatedQuery {
  @ApiProperty({ required: false, default: 100, type: Number })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Max(1000)
  pageSize = 100

  @ApiProperty({ required: false, default: 0, type: Number })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  pageNumber = 0
}
