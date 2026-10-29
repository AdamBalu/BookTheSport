import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus } from '@nestjs/common'
import { Response } from 'express'

import { Prisma } from '../../../generated/prisma'
import { CustomLogger } from '../../logging/logger.service'
import { ErrorCodeEnum, ErrorDto } from '../dto/error.dto'
import { AppException } from '../exceptions/app.exception'

const STATUS_CODES: Partial<Record<number, ErrorCodeEnum>> = {
  [HttpStatus.UNAUTHORIZED]: ErrorCodeEnum.UNAUTHORIZED,
  [HttpStatus.FORBIDDEN]: ErrorCodeEnum.FORBIDDEN,
  [HttpStatus.NOT_FOUND]: ErrorCodeEnum.NOT_FOUND,
  [HttpStatus.CONFLICT]: ErrorCodeEnum.CONFLICT,
  [HttpStatus.TOO_MANY_REQUESTS]: ErrorCodeEnum.RATE_LIMITED,
}

const PRISMA_ERRORS: Partial<Record<string, ErrorDto>> = {
  P2025: { statusCode: HttpStatus.NOT_FOUND, code: ErrorCodeEnum.NOT_FOUND, message: 'The record was not found.' },
  P2002: { statusCode: HttpStatus.CONFLICT, code: ErrorCodeEnum.CONFLICT, message: 'The record already exists.' },
}

const INTERNAL_ERROR: ErrorDto = {
  statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
  code: ErrorCodeEnum.INTERNAL,
  message: 'Internal server error.',
}

/** Any other 4xx (400, 413, 415, …) is a request the client has to change. */
const codeForStatus = (status: number): ErrorCodeEnum =>
  STATUS_CODES[status] ?? (status < 500 ? ErrorCodeEnum.VALIDATION_FAILED : ErrorCodeEnum.INTERNAL)

/** Every error answers `ErrorDto { statusCode, code, message, details? }` (ADR-0014). */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  constructor(private readonly logger: CustomLogger) {}

  catch(exception: unknown, host: ArgumentsHost) {
    const response = host.switchToHttp().getResponse<Response>()
    const body = this.toErrorDto(exception)
    if (body.statusCode >= 500) {
      this.logger.errorWithCapture({ message: 'Unhandled exception', code: 'UNHANDLED_EXCEPTION' }, exception)
    }
    return response.status(body.statusCode).json(body)
  }

  private toErrorDto(exception: unknown): ErrorDto {
    if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      return PRISMA_ERRORS[exception.code] ?? INTERNAL_ERROR
    }
    if (exception instanceof AppException) {
      return { statusCode: exception.getStatus(), code: exception.code, message: exception.message }
    }
    if (exception instanceof HttpException) {
      const statusCode = exception.getStatus()
      const code = codeForStatus(statusCode)
      // class-validator (ValidationPipe) answers `message: string[]`: those are the details.
      const payload = exception.getResponse()
      const details = typeof payload === 'object' && 'message' in payload ? payload.message : undefined
      if (Array.isArray(details)) {
        return { statusCode, code, message: 'The request is invalid.', details: details.map(String) }
      }
      return { statusCode, code, message: exception.message }
    }
    return INTERNAL_ERROR
  }
}
