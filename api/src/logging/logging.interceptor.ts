import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common'
import { Reflector } from '@nestjs/core'
import { Request } from 'express'
import { randomUUID } from 'node:crypto'
import { Observable, tap } from 'rxjs'

import { describeError } from '../common/exceptions/error-description'
import { AppConfigService } from '../config/app-config.service'
import { HEALTH_PATH } from '../health/health.controller'
import { CentreContextStore } from '../tenancy/centre-context.store'
import { CustomLogger } from './logger.service'
import { isNoBodyLog } from './no-body-log.decorator'

// NFR-11: secrets, and personal data a header can carry (client IPs; a referer with its query string).
const SENSITIVE_HEADERS = new Set([
  'authorization',
  'cookie',
  'set-cookie',
  'x-backend-secret',
  'x-kiosk-token',
  // Trial design §2.3: the status poll's secret.
  'x-trial-token',
  'x-api-key',
  'api-key',
  'x-forwarded-for',
  'x-real-ip',
  'forwarded',
  'referer',
])

const scrubHeaders = (headers: Request['headers']): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(headers).map(([name, value]) => [name, SENSITIVE_HEADERS.has(name) ? '[REDACTED]' : value]),
  )

@Injectable()
export class LoggingInterceptor implements NestInterceptor {
  constructor(
    private readonly logger: CustomLogger,
    private readonly appConfigService: AppConfigService,
    private readonly centreStore: CentreContextStore,
    private readonly reflector: Reflector,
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
      // NFR-11: the route template and the query keys, never the URL or query values (they carry personal data).
      route: (request.route as { path?: string } | undefined)?.path,
      params: request.params,
      queryKeys: Object.keys(request.query),
      centreId: this.centreStore.get()?.id,
    }
    this.logger.log({
      message: 'Request started',
      code: 'REQUEST_START',
      ...record,
      headers: scrubHeaders(request.headers),
      ...(this.appConfigService.log.bodyEnabled && !isNoBodyLog(this.reflector, context)
        ? { body: request.body as unknown }
        : {}),
    })

    return next.handle().pipe(
      tap({
        next: () => {
          this.logger.log({ message: 'Request ended', code: 'REQUEST_END', ...record, duration: Date.now() - started })
        },
        error: (error: unknown) => {
          this.logger.warn({
            message: describeError(error),
            code: 'RESPONSE_ERROR',
            ...record,
            duration: Date.now() - started,
          })
        },
      }),
    )
  }
}
