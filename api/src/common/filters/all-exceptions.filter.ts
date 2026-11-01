import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  ServiceUnavailableException,
} from '@nestjs/common'
import { Request, Response } from 'express'

import { Prisma } from '../../../generated/prisma'
import { HEALTH_PATH } from '../../health/health.controller'
import { CustomLogger } from '../../logging/logger.service'
import { ErrorCodeEnum, ErrorDto } from '../dto/error.dto'
import { AppException } from '../exceptions/app.exception'
import { toCapturableError } from '../exceptions/error-description'
import { isWriteConflict } from '../exceptions/write-conflict'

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

/** PostgreSQL ended the transaction to break a deadlock: nothing was written, and doing it again may well pass. */
const WRITE_CONFLICT: ErrorDto = {
  statusCode: HttpStatus.CONFLICT,
  code: ErrorCodeEnum.CONFLICT,
  message: 'Another change got there first; try again.',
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
 * Every error answers `ErrorDto { statusCode, code, message, details? }` (ADR-0014); a 5xx never echoes its exception's
 * body. The one pass-through is the health check's 503 (Terminus' report, for monitoring). Unexpected errors go to
 * Sentry, Prisma ones by name and code only (NFR-11); a deliberate 503 (incl. CENTRE_SUSPENDED) is logged, not captured.
 * A write conflict answers 409 on every route and is logged, so a lock order worth fixing still shows.
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  constructor(private readonly logger: CustomLogger) {}

  catch(exception: unknown, host: ArgumentsHost) {
    const http = host.switchToHttp()
    const response = http.getResponse<Response>()
    const isServiceUnavailable = exception instanceof ServiceUnavailableException
    if (isServiceUnavailable && http.getRequest<Request>().path === HEALTH_PATH) {
      return response.status(exception.getStatus()).json(exception.getResponse())
    }
    const body = this.toErrorDto(exception)
    if (isWriteConflict(exception)) this.logger.warn({ message: 'Write conflict', code: 'WRITE_CONFLICT' })
    if (body.statusCode >= 500) {
      const record = { message: 'Unhandled exception', code: 'UNHANDLED_EXCEPTION' }
      if (exception instanceof AppException && exception.code === ErrorCodeEnum.CENTRE_SUSPENDED) {
        // A handled condition on every request to a suspended centre (PLT-2): neither an error nor a Sentry event.
        this.logger.warn({ message: 'Centre suspended', code: ErrorCodeEnum.CENTRE_SUSPENDED })
      } else if (isServiceUnavailable) {
        this.logger.error(record)
      } else {
        this.logger.errorWithCapture(record, toCapturableError(exception))
      }
    }
    return response.status(body.statusCode).json(body)
  }

  private toErrorDto(exception: unknown): ErrorDto {
    if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      return isWriteConflict(exception) ? WRITE_CONFLICT : (PRISMA_ERRORS[exception.code] ?? INTERNAL_ERROR)
    }
    if (exception instanceof AppException) {
      const { details } = exception
      return {
        statusCode: exception.getStatus(),
        code: exception.code,
        message: exception.message,
        ...(details ? { details } : {}),
      }
    }
    if (exception instanceof HttpException) {
      const statusCode = exception.getStatus()
      if (statusCode >= 500) return { statusCode, code: ErrorCodeEnum.INTERNAL, message: INTERNAL_ERROR.message }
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
