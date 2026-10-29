import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common'
import { Reflector } from '@nestjs/core'
import { from, lastValueFrom, Observable } from 'rxjs'

import { CentreContextStore } from './centre-context.store'
import { isManualTenantTransaction } from './manual-tenant-transaction.decorator'
import { TenantDb } from './tenant-db.service'

/**
 * ADR-0010: every request with a resolved centre runs its handler inside one tenant transaction, reads included
 * (a deliberate deviation from "no transaction on reads": row level security needs `app.centre_id`). A route marked
 * `@ManualTenantTransaction()` opens none and runs its own `TenantDb.run` steps (ADR-0021 draft).
 */
@Injectable()
export class TenantTransactionInterceptor implements NestInterceptor {
  constructor(
    private readonly reflector: Reflector,
    private readonly store: CentreContextStore,
    private readonly tenantDb: TenantDb,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const centre = this.store.get()
    if (!centre || isManualTenantTransaction(this.reflector, context)) return next.handle()
    return from(this.tenantDb.run(centre.id, () => lastValueFrom(next.handle(), { defaultValue: undefined })))
  }
}
