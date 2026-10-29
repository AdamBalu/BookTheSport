import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger } from '@nestjs/common'
import { Response } from 'express'

import { Prisma } from '../../../generated/prisma'

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name)

  catch(exception: unknown, host: ArgumentsHost) {
    const response = host.switchToHttp().getResponse<Response>()

    if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      if (exception.code === 'P2025') {
        return response.status(HttpStatus.NOT_FOUND).json({ statusCode: 404, message: 'Not Found' })
      }
      if (exception.code === 'P2002') {
        return response.status(HttpStatus.CONFLICT).json({ statusCode: 409, message: 'Conflict' })
      }
    }

    if (exception instanceof HttpException) {
      const status = exception.getStatus()
      return response.status(status).json(exception.getResponse())
    }

    // production blueprint: ≥500 also goes to Sentry via errorWithCapture
    this.logger.error(exception)
    return response.status(500).json({ statusCode: 500, message: 'Internal server error' })
  }
}
