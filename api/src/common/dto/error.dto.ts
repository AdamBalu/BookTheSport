import { ApiProperty } from '@nestjs/swagger'

/** ADR-0014: stable, closed error codes. Clients translate `code` (`t('errors.<CODE>')`); `message` is for developers. */
export enum ErrorCodeEnum {
  NOT_FOUND = 'NOT_FOUND',
  CENTRE_NOT_FOUND = 'CENTRE_NOT_FOUND',
  CONFLICT = 'CONFLICT',
  VALIDATION_FAILED = 'VALIDATION_FAILED',
  UNAUTHORIZED = 'UNAUTHORIZED',
  FORBIDDEN = 'FORBIDDEN',
  RATE_LIMITED = 'RATE_LIMITED',
  INTERNAL = 'INTERNAL',
  // accounts-sign-in (design §6): one owner adds them all, the web adds their cs + en copy.
  EMAIL_NOT_VERIFIED = 'EMAIL_NOT_VERIFIED',
  PROFILE_EXISTS = 'PROFILE_EXISTS',
  PROFILE_NOT_FOUND = 'PROFILE_NOT_FOUND',
  INVALID_PHONE = 'INVALID_PHONE',
  EMAIL_TAKEN = 'EMAIL_TAKEN',
  ACCOUNT_CONFLICT = 'ACCOUNT_CONFLICT',
  TWO_FACTOR_REQUIRED = 'TWO_FACTOR_REQUIRED',
  STAFF_EXISTS = 'STAFF_EXISTS',
  LAST_CENTRE_ADMIN = 'LAST_CENTRE_ADMIN',
  OWN_ACCESS_CHANGE = 'OWN_ACCESS_CHANGE',
  STAFF_ALREADY_ACTIVE = 'STAFF_ALREADY_ACTIVE',
  IDENTITY_UNAVAILABLE = 'IDENTITY_UNAVAILABLE',
  // accounts-sign-in review of T5: the invited person's Keycloak account is disabled.
  STAFF_ACCOUNT_DISABLED = 'STAFF_ACCOUNT_DISABLED',
  // centre-look (design §7): one owner adds them all, the web adds their cs + en copy.
  BRAND_COLOUR_UNREADABLE = 'BRAND_COLOUR_UNREADABLE',
  INVALID_LOGO = 'INVALID_LOGO',
  FILE_TYPE_NOT_ALLOWED = 'FILE_TYPE_NOT_ALLOWED',
  FILE_TOO_LARGE = 'FILE_TOO_LARGE',
  IMAGE_TOO_SMALL = 'IMAGE_TOO_SMALL',
  IMAGE_UNREADABLE = 'IMAGE_UNREADABLE',
  PHOTO_LIMIT_REACHED = 'PHOTO_LIMIT_REACHED',
  PHOTO_ORDER_MISMATCH = 'PHOTO_ORDER_MISMATCH',
  MAP_LOCATION_INCOMPLETE = 'MAP_LOCATION_INCOMPLETE',
  // centre-look review: a readable SVG outside the allowlist; `details` = [SvgRefusalReason].
  SVG_NOT_SUPPORTED = 'SVG_NOT_SUPPORTED',
  // centre-look review: too many unpublished logo uploads at one centre.
  LOGO_UPLOAD_LIMIT_REACHED = 'LOGO_UPLOAD_LIMIT_REACHED',
  // platform-administration (design §7): one owner adds them all, the web adds their cs + en copy.
  CENTRE_SLUG_TAKEN = 'CENTRE_SLUG_TAKEN',
  CENTRE_SLUG_RESERVED = 'CENTRE_SLUG_RESERVED',
  CENTRE_DOMAIN_TAKEN = 'CENTRE_DOMAIN_TAKEN',
  CENTRE_DOMAIN_NOT_ALLOWED = 'CENTRE_DOMAIN_NOT_ALLOWED',
  CENTRE_SUSPENDED = 'CENTRE_SUSPENDED',
  CENTRE_HAS_ADMIN = 'CENTRE_HAS_ADMIN',
  CENTRE_NOT_SUSPENDED = 'CENTRE_NOT_SUSPENDED',
  DATA_JOB_RUNNING = 'DATA_JOB_RUNNING',
  SNAPSHOT_NOT_READY = 'SNAPSHOT_NOT_READY',
  SNAPSHOT_SCHEMA_MISMATCH = 'SNAPSHOT_SCHEMA_MISMATCH',
  RESTORE_ACCOUNT_CONFLICT = 'RESTORE_ACCOUNT_CONFLICT',
}

export class ErrorDto {
  @ApiProperty()
  statusCode: number

  @ApiProperty({ enum: ErrorCodeEnum, enumName: 'ErrorCode' })
  code: ErrorCodeEnum

  @ApiProperty()
  message: string

  @ApiProperty({ type: [String], required: false })
  details?: string[]
}
