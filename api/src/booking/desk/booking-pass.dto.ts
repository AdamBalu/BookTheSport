import { ApiProperty } from '@nestjs/swagger'
import { IsInt, IsUUID, Max, Min } from 'class-validator'

/** Far beyond any booking; the columns are int4. */
const EXPECTED_USES_MAX = 1000

export class PassOfferCourtDto {
  @ApiProperty({ format: 'uuid' })
  bookingId: string

  @ApiProperty({ type: 'integer' })
  uses: number

  @ApiProperty({ type: 'integer' })
  coveredMinor: number
}

/** One pass that can cover the booking, every figure the server's (passes design §7). */
export class PassOfferDto {
  @ApiProperty({ format: 'uuid' })
  passId: string

  /** As sold (XC-26). Raw text: clients render it as text only (XC-19). */
  @ApiProperty()
  name: string

  @ApiProperty({ type: String, nullable: true, example: '2027-05-01' })
  validUntil: string | null

  @ApiProperty({ type: 'integer' })
  usesGranted: number

  /** Less what live gateway payments reserve. */
  @ApiProperty({ type: 'integer' })
  remaining: number

  @ApiProperty({ type: 'integer' })
  usesNeeded: number

  @ApiProperty({ type: 'integer' })
  coveredMinor: number

  @ApiProperty({ type: 'integer' })
  remainderMinor: number

  @ApiProperty({ type: [PassOfferCourtDto] })
  courts: PassOfferCourtDto[]
}

export class ApplyPassReqDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  passId: string

  /** What the tile showed: compared, never trusted (XC-8). */
  @ApiProperty({ type: 'integer', minimum: 1, maximum: EXPECTED_USES_MAX })
  @IsInt()
  @Min(1)
  @Max(EXPECTED_USES_MAX)
  expectedUses: number
}
