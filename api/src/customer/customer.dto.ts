import { ApiProperty } from '@nestjs/swagger'
import { IsString, Length } from 'class-validator'

export const NAME_MIN = 1
export const NAME_MAX = 100
/** Phone numbers as entered, before E.164 normalisation. */
export const PHONE_MAX = 32

/** The `self` person's name, shared by onboarding and walk-in bodies. */
export class CustomerNameReqDto {
  @ApiProperty({ minLength: NAME_MIN, maxLength: NAME_MAX })
  @IsString()
  @Length(NAME_MIN, NAME_MAX)
  firstName: string

  @ApiProperty({ minLength: NAME_MIN, maxLength: NAME_MAX })
  @IsString()
  @Length(NAME_MIN, NAME_MAX)
  lastName: string
}
