import { ApiProperty } from '@nestjs/swagger'
import { Transform } from 'class-transformer'
import { IsArray, IsEnum } from 'class-validator'

import { RefundStatus } from '../../../generated/prisma'
import { GetPaginatedDto, PaginatedQuery } from '../../common/dto/paginator.dto'
import { NotRequired } from '../../common/validation/not-required.decorator'
import { DeskCustomerDto } from '../desk/desk-payments.dto'
import { RefundDto } from './refunds.dto'

/** `GET /refunds`: `status` repeats, because "Ke kontrole" is two of them (G-P4). */
export class RefundsQuery extends PaginatedQuery {
  @ApiProperty({ enum: RefundStatus, enumName: 'RefundStatus', isArray: true, required: false })
  @NotRequired()
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? [value] : value))
  @IsArray()
  @IsEnum(RefundStatus, { each: true })
  status?: RefundStatus[]
}

/** A row of "Vrácení" (G-P4): the refund and whose it is. */
export class RefundRowDto extends RefundDto {
  @ApiProperty({ type: DeskCustomerDto })
  customer: DeskCustomerDto
}

export class RefundRowPage extends GetPaginatedDto(RefundRowDto) {}
