import { ApiProperty } from '@nestjs/swagger'
import { Transform } from 'class-transformer'
import { IsArray, IsEnum } from 'class-validator'

import { RefundStatus } from '../../../generated/prisma'
import { BillingDocumentDto } from '../../common/dto/billing-document.dto'
import { GetPaginatedDto, PaginatedQuery } from '../../common/dto/paginator.dto'
import { NotRequired } from '../../common/validation/not-required.decorator'
import { DeskCustomerDto } from '../desk/desk-payments.dto'
import { RefundDto } from './refunds.dto'

/** The two blocks of "Vrácení" (G-P4). */
export enum RefundSectionEnum {
  CHECK = 'check',
  OTHER = 'other',
}

/**
 * `GET /refunds`: `status` repeats. `section` is a block of the page: "check" is what needs a person, `needs_check` and a
 * `failed` refund whose payment still has money to refund; "other" is the rest, a `failed` one with nothing left included.
 */
export class RefundsQuery extends PaginatedQuery {
  @ApiProperty({ enum: RefundSectionEnum, enumName: 'RefundSection', required: false })
  @NotRequired()
  @IsEnum(RefundSectionEnum)
  section?: RefundSectionEnum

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

  /** A payout's credit note (G-KC8): no other row shows a document. */
  @ApiProperty({ type: BillingDocumentDto, nullable: true })
  document: BillingDocumentDto | null
}

export class RefundRowPage extends GetPaginatedDto(RefundRowDto) {}
