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
