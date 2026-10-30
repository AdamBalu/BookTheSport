import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common'
import { Response } from 'express'
import { Observable } from 'rxjs'

/** Never cached by the browser or a proxy: the answer carries personal data (customers design §4.1). */
const NO_STORE_CACHE_CONTROL = 'no-store'

/**
 * `Cache-Control: no-store` on every answer of the controller or route it decorates (`@UseInterceptors`), error
 * answers included: the header is set before the handler runs.
 */
@Injectable()
export class NoStoreInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    context.switchToHttp().getResponse<Response>().setHeader('Cache-Control', NO_STORE_CACHE_CONTROL)
    return next.handle()
  }
}
