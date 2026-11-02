import { ApiProperty } from '@nestjs/swagger'
import { IsBoolean, IsEnum, IsIn, IsString, Length, ValidateIf } from 'class-validator'

import { StaffRoleEnum } from '../auth/authorization/staff-role.enum'
import { LanguageEnum } from '../centre/centre-context.enum'
import { IsStringOrNull } from '../common/validation/is-string-or-null.decorator'
import { NotRequired } from '../common/validation/not-required.decorator'
import { CustomerNameReqDto, NAME_MAX, NAME_MIN, PHONE_MAX } from './customer.dto'
import { PreferredPickModeEnum } from './me.enum'

export class MeAccountDto {
  @ApiProperty()
  id: string

  @ApiProperty()
  email: string

  @ApiProperty()
  emailVerified: boolean

  @ApiProperty({ type: String, nullable: true })
  firstName: string | null

  @ApiProperty({ type: String, nullable: true })
  lastName: string | null
}

/** STU-2: the customer's desk-verified status in one document group (e.g. "Student do 30. 9. 2027"). */
export class MyDocumentStatusDto {
  @ApiProperty({ format: 'uuid' })
  groupId: string

  @ApiProperty()
  groupName: string

  /** Centre-local date, inclusive; null: no end date. */
  @ApiProperty({ type: String, nullable: true, format: 'date' })
  validUntil: string | null

  /** Past `validUntil`; listed for 365 days after it, then the status is gone. */
  @ApiProperty()
  expired: boolean
}

export class MyProfileDto {
  @ApiProperty()
  id: string

  @ApiProperty()
  customerNumber: string

  @ApiProperty()
  firstName: string

  @ApiProperty()
  lastName: string

  @ApiProperty({ type: String, nullable: true })
  email: string | null

  /** E.164. */
  @ApiProperty({ type: String, nullable: true })
  phone: string | null

  @ApiProperty({ enum: LanguageEnum, enumName: 'Language' })
  language: LanguageEnum

  @ApiProperty()
  marketingConsent: boolean

  /** BKG-14: the picker's mode remembered for the account across devices; null until the customer switches. */
  @ApiProperty({ enum: PreferredPickModeEnum, enumName: 'BookingPickMode', nullable: true })
  preferredPickMode: PreferredPickModeEnum | null

  /** STU-2: one entry per desk-verified document group at this centre, in the groups' display order; may be empty. */
  @ApiProperty({ type: [MyDocumentStatusDto] })
  documentStatuses: MyDocumentStatusDto[]

  /** NOT-1: the customer's reminder toggle at this centre. */
  @ApiProperty()
  reminderEmails: boolean

  /** The centre's reminder lead, for the toggle's label; 0: the centre sends no reminders. */
  @ApiProperty({ type: 'integer', minimum: 0 })
  reminderLeadHours: number
}

export class MyProfileCreatedDto extends MyProfileDto {
  /** A desk profile with the verified e-mail was linked (ADR-0008). */
  @ApiProperty()
  claimed: boolean

  /** An unclaimed desk profile has the same phone: reception can link it (CUS-4); nothing was linked. */
  @ApiProperty()
  deskProfileHint: boolean
}

export class MeStaffDto {
  @ApiProperty()
  staffMemberId: string

  @ApiProperty({ enum: StaffRoleEnum, enumName: 'StaffRole' })
  role: StaffRoleEnum

  /** Effective grant: always true for a centre admin. */
  @ApiProperty()
  canRefund: boolean

  /** Effective grant: always true for a centre admin. */
  @ApiProperty()
  canExport: boolean
}

/** XC-20: the caller reads this centre under a support grant; the web shows the read-only support layout. */
export class MeSupportDto {
  @ApiProperty({ format: 'uuid' })
  grantId: string

  @ApiProperty({ type: Date })
  validUntil: Date
}

export class MeDto {
  @ApiProperty({ type: MeAccountDto })
  account: MeAccountDto

  /** Null until onboarding at this centre (`POST /me/profile`). */
  @ApiProperty({ type: MyProfileDto, nullable: true })
  profile: MyProfileDto | null

  /** No profile yet, and an unclaimed desk profile at this centre has the verified token e-mail. */
  @ApiProperty()
  claimableProfile: boolean

  @ApiProperty({ type: MeStaffDto, nullable: true })
  staff: MeStaffDto | null

  @ApiProperty()
  platformAdmin: boolean

  @ApiProperty()
  twoFactor: boolean

  /** A platform admin with 2FA, no membership here and an active support grant at this centre; else null. */
  @ApiProperty({ type: MeSupportDto, nullable: true })
  support: MeSupportDto | null
}

export class CreateMyProfileDto extends CustomerNameReqDto {
  /** As entered; normalised to E.164 with the centre's default region. */
  @ApiProperty({ type: String, nullable: true, maxLength: PHONE_MAX })
  @IsStringOrNull({ maxLength: PHONE_MAX })
  phone: string | null

  @ApiProperty({ enum: LanguageEnum, enumName: 'Language' })
  @IsEnum(LanguageEnum)
  language: LanguageEnum

  /** Terms and privacy (GDPR-3): required. */
  @ApiProperty({ enum: [true] })
  @IsIn([true])
  acceptTerms: true

  @ApiProperty()
  @IsBoolean()
  marketingConsent: boolean
}

export class UpdateMyProfileDto {
  @ApiProperty({ required: false, minLength: NAME_MIN, maxLength: NAME_MAX })
  @NotRequired()
  @IsString()
  @Length(NAME_MIN, NAME_MAX)
  firstName?: string

  @ApiProperty({ required: false, minLength: NAME_MIN, maxLength: NAME_MAX })
  @NotRequired()
  @IsString()
  @Length(NAME_MIN, NAME_MAX)
  lastName?: string

  /** Null removes the phone. */
  @ApiProperty({ type: String, required: false, nullable: true, maxLength: PHONE_MAX })
  @NotRequired()
  @IsStringOrNull({ maxLength: PHONE_MAX })
  phone?: string | null

  @ApiProperty({ enum: LanguageEnum, enumName: 'Language', required: false })
  @NotRequired()
  @IsEnum(LanguageEnum)
  language?: LanguageEnum

  /** BKG-14: the picker's mode to remember; null forgets it (the activity's default applies). */
  @ApiProperty({ enum: PreferredPickModeEnum, enumName: 'BookingPickMode', required: false, nullable: true })
  @NotRequired()
  @ValidateIf((_dto: UpdateMyProfileDto, value: unknown) => value !== null)
  @IsEnum(PreferredPickModeEnum)
  preferredPickMode?: PreferredPickModeEnum | null

  /** NOT-1: false turns off the reminder e-mails at this centre. */
  @ApiProperty({ required: false })
  @NotRequired()
  @IsBoolean()
  reminderEmails?: boolean
}

export class MarketingConsentReqDto {
  @ApiProperty()
  @IsBoolean()
  granted: boolean
}

/** `POST /me/entry-code` (centre modules design §6.5): what the desk scans. Never in a URL or a log. */
export class EntryCodeDto {
  @ApiProperty({ example: 'q83vEjRWeJCrze8SNFZ4kKvN7xI0VniQq83vEjRWeJA' })
  token: string
}
