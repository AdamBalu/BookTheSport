import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus } from '@nestjs/common'
import { Response } from 'express'

import { Prisma } from '../../../generated/prisma'
import { CustomLogger } from '../../logging/logger.service'
import { ErrorCodeEnum, ErrorDto } from '../dto/error.dto'
import { AppException } from '../exceptions/app.exception'
import { toCapturableError } from '../exceptions/error-description'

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

/** The status of an `http-errors` error the framework meant for the client (body-parser's 413, 415, …), if any. */
const exposedClientStatus = (exception: unknown): number | undefined => {
  if (!(exception instanceof Error) || !('expose' in exception) || exception.expose !== true) return undefined
  const status = 'status' in exception ? exception.status : 'statusCode' in exception ? exception.statusCode : undefined
  return typeof status === 'number' && status >= 400 && status < 500 ? status : undefined
}

/**
 * Every error answers `ErrorDto { statusCode, code, message, details? }` (ADR-0014). A deliberate 5xx HttpException
 * (Terminus' 503) keeps its own body and is not captured; only unexpected errors go to Sentry, Prisma ones by name and
 * code only (NFR-11).
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  constructor(private readonly logger: CustomLogger) {}

  catch(exception: unknown, host: ArgumentsHost) {
    const response = host.switchToHttp().getResponse<Response>()
    if (exception instanceof HttpException && exception.getStatus() >= 500) {
      return response.status(exception.getStatus()).json(exception.getResponse())
    }
    const body = this.toErrorDto(exception)
    if (body.statusCode >= 500) {
      this.logger.errorWithCapture(
        { message: 'Unhandled exception', code: 'UNHANDLED_EXCEPTION' },
        toCapturableError(exception),
      )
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
    const clientStatus = exposedClientStatus(exception)
    if (clientStatus !== undefined && exception instanceof Error) {
      return { statusCode: clientStatus, code: codeForStatus(clientStatus), message: exception.message }
    }
    return INTERNAL_ERROR
  }
}
