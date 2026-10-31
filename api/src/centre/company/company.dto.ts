import { ApiProperty } from '@nestjs/swagger'
import { Transform } from 'class-transformer'
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsString,
  Length,
  Matches,
  Max,
  Min,
  ValidateIf,
} from 'class-validator'

import { Currency } from '../../../generated/prisma'
import { NoControlCharacters } from '../../common/validation/no-control-characters.decorator'
import { NotRequired } from '../../common/validation/not-required.decorator'
import { PlainName } from '../../common/validation/plain-name.decorator'
import { BillingDocumentKindEnum, CountryEnum } from './company.enum'

const LEGAL_NAME_MAX = 200
const ADDRESS_LINES_MAX = 4
const ADDRESS_LINE_MAX = 200
/** Below the int4 column's limit, so taking numbers can never overflow it. */
const NEXT_NUMBER_MAX = 2_000_000_000
const ICO = /^\d{8}$/
const DIC = /^[A-Z]{2}\d{8,12}$/

export class CompanyDto {
  /** Empty until the admin fills it in. Raw text: clients render it as text only (XC-19). */
  @ApiProperty()
  legalName: string

  @ApiProperty({ type: String, nullable: true })
  ico: string | null

  @ApiProperty({ type: String, nullable: true })
  dic: string | null

  @ApiProperty({ type: [String] })
  addressLines: string[]

  @ApiProperty({ enum: CountryEnum, enumName: 'Country' })
  country: CountryEnum

  @ApiProperty()
  vatPayer: boolean

  /** Read-only (ADR-0046). */
  @ApiProperty({ enum: Currency, enumName: 'Currency' })
  currency: Currency

  /** Legal name, IČO, address and all three series are there: the gate before a payment (payments design §2.10). */
  @ApiProperty()
  complete: boolean
}

/** Autosave: the one field the admin just left. */
export class PatchCompanyDto {
  @ApiProperty({ required: false, minLength: 1, maxLength: LEGAL_NAME_MAX })
  @NotRequired()
  @PlainName(1, LEGAL_NAME_MAX)
  legalName?: string

  @ApiProperty({ required: false, type: String, nullable: true, pattern: ICO.source })
  @NotRequired()
  @ValidateIf((dto: PatchCompanyDto) => dto.ico !== null)
  @IsString()
  @Matches(ICO)
  ico?: string | null

  @ApiProperty({ required: false, type: String, nullable: true, pattern: DIC.source })
  @NotRequired()
  @ValidateIf((dto: PatchCompanyDto) => dto.dic !== null)
  @IsString()
  @Matches(DIC)
  dic?: string | null

  @ApiProperty({ required: false, type: [String], minItems: 1, maxItems: ADDRESS_LINES_MAX })
  @NotRequired()
  @Transform(({ value }: { value: unknown }) =>
    Array.isArray(value)
      ? value.map((line: unknown) => (typeof line === 'string' ? line.normalize('NFC').trim() : line))
      : value,
  )
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(ADDRESS_LINES_MAX)
  @IsString({ each: true })
  @Length(1, ADDRESS_LINE_MAX, { each: true })
  @NoControlCharacters({ each: true })
  addressLines?: string[]

  @ApiProperty({ required: false, enum: CountryEnum, enumName: 'Country' })
  @NotRequired()
  @IsEnum(CountryEnum)
  country?: CountryEnum

  @ApiProperty({ required: false })
  @NotRequired()
  @IsBoolean()
  vatPayer?: boolean
}

export class NumberSeriesDto {
  @ApiProperty({ enum: BillingDocumentKindEnum, enumName: 'BillingDocumentKind' })
  kind: BillingDocumentKindEnum

  @ApiProperty()
  pattern: string

  /** The year of the numbers so far; the first document of a later year restarts a `{YYYY}` series. */
  @ApiProperty({ type: 'integer' })
  year: number

  @ApiProperty({ type: 'integer' })
  nextNumber: number
}

export class PatchNumberSeriesDto {
  /** Checked by the service: 400 NUMBER_SERIES_INVALID. */
  @ApiProperty({ required: false })
  @NotRequired()
  @IsString()
  pattern?: string

  /** Lower than the current one: 409 NUMBER_GOES_DOWN. */
  @ApiProperty({ required: false, type: 'integer', minimum: 1, maximum: NEXT_NUMBER_MAX })
  @NotRequired()
  @IsInt()
  @Min(1)
  @Max(NEXT_NUMBER_MAX)
  nextNumber?: number
}
