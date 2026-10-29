import { HttpException, HttpStatus } from '@nestjs/common'

import { ErrorCodeEnum } from '../dto/error.dto'

/** An HTTP error with an explicit `ErrorCodeEnum` value; the global filter renders it as `ErrorDto` (ADR-0014). */
export class AppException extends HttpException {
  constructor(
    status: HttpStatus,
    readonly code: ErrorCodeEnum,
    message: string,
  ) {
    super(message, status)
  }
}
