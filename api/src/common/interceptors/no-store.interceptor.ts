import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common'
import { Response } from 'express'
import { Observable } from 'rxjs'

/** Never cached by the browser or a proxy: the answer carries personal data (customers design §4.1). */
const NO_STORE_CACHE_CONTROL = 'no-store'

/**
 * `Cache-Control: no-store` on the answers of the controller or route it decorates (`@UseInterceptors`). The header is
 * set before the pipes and the handler run, so their errors carry it too. A guard's answer (401, 403, 404 for a foreign
 * centre, 429) comes before any interceptor and does not: it holds no personal data.
 */
@Injectable()
export class NoStoreInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    context.switchToHttp().getResponse<Response>().setHeader('Cache-Control', NO_STORE_CACHE_CONTROL)
    return next.handle()
  }
}
