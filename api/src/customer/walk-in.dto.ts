import { ApiProperty } from '@nestjs/swagger'
import { IsEmail, IsString, Length } from 'class-validator'

import { IsPlainEmail } from '../common/validation/is-plain-email.decorator'
import { NotRequired } from '../common/validation/not-required.decorator'
import { CustomerNameReqDto, PHONE_MAX } from './customer.dto'

const PHONE_MIN = 1
const EMAIL_MAX = 254

/** A desk customer without an account (AUTH-5): claimed later by sign-up with the same verified e-mail. */
export class CreateWalkInDto extends CustomerNameReqDto {
  /** As entered; normalised to E.164 with the centre's default region. */
  @ApiProperty({ minLength: PHONE_MIN, maxLength: PHONE_MAX })
  @IsString()
  @Length(PHONE_MIN, PHONE_MAX)
  phone: string

  @ApiProperty({ required: false, maxLength: EMAIL_MAX })
  @NotRequired()
  @IsEmail()
  @IsPlainEmail()
  @Length(1, EMAIL_MAX)
  email?: string
}

export class WalkInCustomerDto {
  @ApiProperty()
  id: string

  @ApiProperty()
  customerNumber: string

  @ApiProperty()
  firstName: string

  @ApiProperty()
  lastName: string

  /** E.164. */
  @ApiProperty()
  phone: string

  @ApiProperty({ type: String, nullable: true })
  email: string | null
}
