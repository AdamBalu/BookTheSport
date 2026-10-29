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
