import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common'
import { Request } from 'express'
import { randomUUID } from 'node:crypto'
import { Observable, tap } from 'rxjs'

import { AppConfigService } from '../config/app-config.service'
import { HEALTH_PATH } from '../health/health.controller'
import { CustomLogger } from './logger.service'

const SENSITIVE_HEADERS = new Set(['authorization', 'cookie', 'set-cookie', 'x-backend-secret', 'x-api-key', 'api-key'])

const scrubHeaders = (headers: Request['headers']): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(headers).map(([name, value]) => [name, SENSITIVE_HEADERS.has(name) ? '[REDACTED]' : value]),
  )

@Injectable()
export class LoggingInterceptor implements NestInterceptor {
  constructor(
    private readonly logger: CustomLogger,
    private readonly appConfigService: AppConfigService,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') return next.handle()
    const request = context.switchToHttp().getRequest<Request>()
    if (request.path === HEALTH_PATH) return next.handle()

    const started = Date.now()
    const record = {
      requestId: randomUUID(),
      resolver: `${context.getClass().name}#${context.getHandler().name}`,
      method: request.method,
      url: request.originalUrl,
      params: request.params,
      query: request.query,
    }
    this.logger.log({
      message: 'Request started',
      code: 'REQUEST_START',
      ...record,
      headers: scrubHeaders(request.headers),
      ...(this.appConfigService.log.bodyEnabled ? { body: request.body as unknown } : {}),
    })

    return next.handle().pipe(
      tap({
        next: () => {
          this.logger.log({ message: 'Request ended', code: 'REQUEST_END', ...record, duration: Date.now() - started })
        },
        error: (error: unknown) => {
          this.logger.warn({
            message: error instanceof Error ? error.message : String(error),
            code: 'RESPONSE_ERROR',
            ...record,
            duration: Date.now() - started,
          })
        },
      }),
    )
  }
}
