import { ApiProperty } from '@nestjs/swagger'
import { IsUUID } from 'class-validator'

import { Currency } from '../../../generated/prisma'
import { GetPaginatedDto, PaginatedQuery, Paginator } from '../../common/dto/paginator.dto'
import { IsLocalDate } from '../../common/validation/is-local-date.decorator'
import { NotRequired } from '../../common/validation/not-required.decorator'
import { DeskCustomerDto } from '../desk/desk-payments.dto'
import { DailyItemKindEnum, DailyMethodEnum, DailyRowKindEnum } from './daily-payments.enum'

export class DailyPaymentsQuery extends PaginatedQuery {
  /** The day, in the centre's calendar. */
  @ApiProperty({ format: 'date' })
  @IsLocalDate()
  date: string

  @ApiProperty({ required: false, format: 'uuid' })
  @NotRequired()
  @IsUUID()
  staffMemberId?: string
}

export class DailyPaymentsExportReqDto {
  @ApiProperty({ format: 'date' })
  @IsLocalDate()
  date: string

  @ApiProperty({ required: false, format: 'uuid' })
  @NotRequired()
  @IsUUID()
  staffMemberId?: string
}

export class DailyItemDto {
  @ApiProperty({ enum: DailyItemKindEnum, enumName: 'DailyItemKind' })
  kind: DailyItemKindEnum

  /** The courts of a booking, or the labels of a product line; empty where the kind says it all. */
  @ApiProperty({ type: [String] })
  names: string[]

  /** A booking paid together with a fee: "Rezervace Kurt 5 + dluh". */
  @ApiProperty()
  withFee: boolean
}

export class DailyRowDto {
  @ApiProperty({ format: 'uuid' })
  id: string

  @ApiProperty({ enum: DailyRowKindEnum, enumName: 'DailyRowKind' })
  kind: DailyRowKindEnum

  /** What the row's drawer opens. Null only for a refund with no payment behind it. */
  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  paymentId: string | null

  /** When the money was paid, or the refund accepted. */
  @ApiProperty()
  at: Date

  @ApiProperty({ type: DeskCustomerDto })
  customer: DeskCustomerDto

  @ApiProperty({ type: DailyItemDto })
  item: DailyItemDto

  @ApiProperty({ enum: DailyMethodEnum, enumName: 'DailyMethod' })
  method: DailyMethodEnum

  /** Null for online money and for a system refund. */
  @ApiProperty({ type: String, nullable: true })
  staffName: string | null

  /** What the tender took; negative for a refund. */
  @ApiProperty({ type: 'integer' })
  amountMinor: number

  @ApiProperty({ type: String, nullable: true })
  documentNumber: string | null

  /** Marked on the screen and left out of every sum. */
  @ApiProperty()
  testMode: boolean
}

export class DailyMethodSumDto {
  @ApiProperty({ enum: DailyMethodEnum, enumName: 'DailyMethod' })
  method: DailyMethodEnum

  /** Payments that count; refunds and test rows have their own counts. */
  @ApiProperty({ type: 'integer' })
  count: number

  @ApiProperty({ type: 'integer' })
  refundCount: number

  /** Test rows, none of which is in `sumMinor`. */
  @ApiProperty({ type: 'integer' })
  testCount: number

  /** Net of refunds. */
  @ApiProperty({ type: 'integer' })
  sumMinor: number
}

export class DailyStaffSumDto {
  @ApiProperty({ format: 'uuid' })
  staffMemberId: string

  @ApiProperty({ type: String, nullable: true })
  name: string | null

  @ApiProperty({ type: 'integer' })
  count: number

  @ApiProperty({ type: 'integer' })
  refundCount: number

  /** Net of refunds. */
  @ApiProperty({ type: 'integer' })
  sumMinor: number
}

export class DailyStaffOptionDto {
  @ApiProperty({ format: 'uuid' })
  staffMemberId: string

  @ApiProperty()
  name: string
}

/** Cash in and out only. No opening balance and no expected state: the system does not know the float (design D3). */
export class DailyDrawerDto {
  @ApiProperty({ type: 'integer' })
  cashInMinor: number

  @ApiProperty({ type: 'integer' })
  cashOutMinor: number

  @ApiProperty({ type: 'integer' })
  cashNetMinor: number
}

const DailyRowPage = GetPaginatedDto(DailyRowDto)

export class DailyPaymentsDto {
  @ApiProperty({ format: 'date' })
  date: string

  @ApiProperty({ enum: Currency, enumName: 'Currency' })
  currency: Currency

  @ApiProperty({ type: DailyRowPage })
  rows: Paginator<DailyRowDto>

  /** Always the three methods, also at 0. */
  @ApiProperty({ type: [DailyMethodSumDto] })
  byMethod: DailyMethodSumDto[]

  @ApiProperty({ type: [DailyStaffSumDto] })
  byStaff: DailyStaffSumDto[]

  /** The staff filter's choices: every activated member, whatever the day and the filter. */
  @ApiProperty({ type: [DailyStaffOptionDto] })
  staffOptions: DailyStaffOptionDto[]

  @ApiProperty({ type: DailyDrawerDto })
  drawer: DailyDrawerDto
}
