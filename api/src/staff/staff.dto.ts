import { ApiProperty } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import {
  IsBoolean,
  IsEmail,
  IsEnum,
  IsNumber,
  IsOptional,
  IsString,
  Length,
  Max,
  MaxLength,
  Min,
} from 'class-validator'

import { StaffRoleEnum } from '../auth/authorization/staff-role.enum'
import { PaginatedQuery } from '../common/dto/paginator.dto'
import { IsPlainEmail } from '../common/validation/is-plain-email.decorator'
import { NotRequired } from '../common/validation/not-required.decorator'

const NAME_MIN = 1
const NAME_MAX = 100
/** RFC 5321's path limit. */
const EMAIL_MAX = 254
const STAFF_PAGE_SIZE = 50
const STAFF_PAGE_SIZE_MAX = 1000

export class StaffQueryDto extends PaginatedQuery {
  @ApiProperty({ required: false, default: STAFF_PAGE_SIZE, type: Number })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  @Max(STAFF_PAGE_SIZE_MAX)
  override pageSize = STAFF_PAGE_SIZE
}

export class StaffMemberDto {
  /** The StaffMember id (the path parameter of the staff routes). */
  @ApiProperty()
  id: string

  @ApiProperty({ type: String, nullable: true })
  firstName: string | null

  @ApiProperty({ type: String, nullable: true })
  lastName: string | null

  /** Null when the account was erased: the tombstone address is never shown. */
  @ApiProperty({ type: String, nullable: true })
  email: string | null

  /** The person deleted their login: the row stays for the staff history (design §2.4), and cannot be reactivated. */
  @ApiProperty()
  accountErased: boolean

  @ApiProperty({ enum: StaffRoleEnum, enumName: 'StaffRole' })
  role: StaffRoleEnum

  /** Effective grant: always true for a centre admin (the screen shows "Vše"). */
  @ApiProperty()
  canRefund: boolean

  /** Effective grant: always true for a centre admin. */
  @ApiProperty()
  canExport: boolean

  /** Signed in with 2FA at this centre at least once. */
  @ApiProperty()
  twoFactorActive: boolean

  @ApiProperty({ type: Date, nullable: true })
  lastSignInAt: Date | null

  /** Null when the setup e-mail has not gone out (the screen offers "Poslat znovu"). */
  @ApiProperty({ type: Date, nullable: true })
  invitationSentAt: Date | null

  @ApiProperty({ type: Date, nullable: true })
  deactivatedAt: Date | null
}

export class InviteStaffDto {
  @ApiProperty({ minLength: NAME_MIN, maxLength: NAME_MAX })
  @IsString()
  @Length(NAME_MIN, NAME_MAX)
  firstName: string

  @ApiProperty({ minLength: NAME_MIN, maxLength: NAME_MAX })
  @IsString()
  @Length(NAME_MIN, NAME_MAX)
  lastName: string

  @ApiProperty({ maxLength: EMAIL_MAX })
  @IsEmail()
  @IsPlainEmail()
  @MaxLength(EMAIL_MAX)
  email: string

  @ApiProperty({ enum: StaffRoleEnum, enumName: 'StaffRole' })
  @IsEnum(StaffRoleEnum)
  role: StaffRoleEnum

  @ApiProperty()
  @IsBoolean()
  canRefund: boolean

  @ApiProperty()
  @IsBoolean()
  canExport: boolean
}

export class UpdateStaffDto {
  @ApiProperty({ enum: StaffRoleEnum, enumName: 'StaffRole', required: false })
  @NotRequired()
  @IsEnum(StaffRoleEnum)
  role?: StaffRoleEnum

  @ApiProperty({ required: false })
  @NotRequired()
  @IsBoolean()
  canRefund?: boolean

  @ApiProperty({ required: false })
  @NotRequired()
  @IsBoolean()
  canExport?: boolean

  /** True deactivates (access ends on the next request), false reactivates. */
  @ApiProperty({ required: false })
  @NotRequired()
  @IsBoolean()
  deactivated?: boolean
}
