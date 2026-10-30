import { ApiProperty } from '@nestjs/swagger'
import { IsEmail, Length, ValidateIf } from 'class-validator'

import { IsPlainEmail } from '../../common/validation/is-plain-email.decorator'
import { IsStringOrNull } from '../../common/validation/is-string-or-null.decorator'
import { NotRequired } from '../../common/validation/not-required.decorator'
import { PlainName } from '../../common/validation/plain-name.decorator'
import { NAME_MAX, NAME_MIN, PHONE_MAX } from '../../customer/customer.dto'

const EMAIL_MAX = 254

/**
 * `PATCH /customers/:customerId` (customers design §2.7): a desk profile's name, phone and e-mail; an account profile's
 * phone only. An omitted field stays; `null` clears the phone or the e-mail. At least one field.
 */
export class UpdateCustomerContactDto {
  @ApiProperty({ required: false, minLength: NAME_MIN, maxLength: NAME_MAX })
  @NotRequired()
  @PlainName(NAME_MIN, NAME_MAX)
  firstName?: string

  @ApiProperty({ required: false, minLength: NAME_MIN, maxLength: NAME_MAX })
  @NotRequired()
  @PlainName(NAME_MIN, NAME_MAX)
  lastName?: string

  /** As entered; saved as E.164 with the centre's default region (400 INVALID_PHONE). */
  @ApiProperty({ required: false, type: String, nullable: true, minLength: 1, maxLength: PHONE_MAX })
  @NotRequired()
  @IsStringOrNull({ minLength: 1, maxLength: PHONE_MAX })
  phone?: string | null

  @ApiProperty({ required: false, type: String, nullable: true, maxLength: EMAIL_MAX })
  @ValidateIf((_dto, value) => value !== undefined && value !== null)
  @IsEmail()
  @IsPlainEmail()
  @Length(1, EMAIL_MAX)
  email?: string | null
}

/** The customer's contact as saved. */
export class CustomerContactDto {
  @ApiProperty({ format: 'uuid' })
  id: string

  @ApiProperty()
  firstName: string

  @ApiProperty()
  lastName: string

  @ApiProperty({ type: String, nullable: true })
  phoneE164: string | null

  @ApiProperty({ type: String, nullable: true })
  email: string | null
}
