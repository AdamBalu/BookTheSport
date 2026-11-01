import { applyDecorators, CallHandler, Injectable, NestInterceptor, UseInterceptors } from '@nestjs/common'
import { catchError, from, lastValueFrom, mergeMap, Observable, throwError } from 'rxjs'

import { NoBodyLog } from '../../logging/no-body-log.decorator'
import { CentreContextStore } from '../../tenancy/centre-context.store'
import { ManualTenantTransaction } from '../../tenancy/manual-tenant-transaction.decorator'
import { TenantDb } from '../../tenancy/tenant-db.service'
import { CodeAttemptsService } from './code-attempts.service'
import { WrongCodeException } from './code-gate.service'

/**
 * The request's tenant transaction with one thing the global interceptor can't do: after a wrong code has rolled it
 * back, count the failure in a transaction of its own (passes design §2.6). `TenantDb.run` can't nest, and a second
 * connection under the first would deadlock on PGlite's one session and hold two under load.
 */
@Injectable()
class CodeRouteInterceptor implements NestInterceptor {
  constructor(
    private readonly centres: CentreContextStore,
    private readonly tenantDb: TenantDb,
    private readonly attempts: CodeAttemptsService,
  ) {}

  intercept(_context: unknown, next: CallHandler): Observable<unknown> {
    const centre = this.centres.get()
    if (!centre) return next.handle()
    return from(this.tenantDb.run(centre.id, () => lastValueFrom(next.handle(), { defaultValue: undefined }))).pipe(
      catchError((err: unknown) =>
        err instanceof WrongCodeException
          ? from(this.attempts.fail(centre.id, err.actor)).pipe(mergeMap(() => throwError(() => err)))
          : throwError(() => err),
      ),
    )
  }
}

/** A wrong code counted once the route's own tenant transaction has rolled back. */
@Injectable()
class CodeCountInterceptor implements NestInterceptor {
  constructor(
    private readonly centres: CentreContextStore,
    private readonly attempts: CodeAttemptsService,
  ) {}

  intercept(_context: unknown, next: CallHandler): Observable<unknown> {
    return next.handle().pipe(
      catchError((err: unknown) => {
        const centre = this.centres.get()
        return err instanceof WrongCodeException && centre
          ? from(this.attempts.fail(centre.id, err.actor)).pipe(mergeMap(() => throwError(() => err)))
          : throwError(() => err)
      }),
    )
  }
}

/**
 * A route whose body may hold a code (passes design §2.6): one tenant transaction as usual, a wrong code counted after
 * it, and the body never logged. The body's code must go through `CodeGate`.
 */
export const CodeRoute = () =>
  applyDecorators(ManualTenantTransaction(), NoBodyLog(), UseInterceptors(CodeRouteInterceptor))

/**
 * The same for a route that calls the gateway, which no transaction may span (passes design §8.6): the service opens its
 * own transaction, and a wrong code is counted after that has rolled back.
 */
export const GatewayCodeRoute = () =>
  applyDecorators(ManualTenantTransaction(), NoBodyLog(), UseInterceptors(CodeCountInterceptor))
