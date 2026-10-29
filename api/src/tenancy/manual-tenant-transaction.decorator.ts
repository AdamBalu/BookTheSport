import { ExecutionContext, SetMetadata } from '@nestjs/common'
import { Reflector } from '@nestjs/core'

const MANUAL_TENANT_TRANSACTION_KEY = 'manualTenantTransaction'

/**
 * ADR-0021 draft: the centre resolves and the guards run, but no request transaction opens; the handler runs each
 * database step as its own `TenantDb.run(centreId, fn)`. For routes that call external services (no database
 * connection held during the call, pattern "Long work outside the request transaction").
 */
export const ManualTenantTransaction = () => SetMetadata(MANUAL_TENANT_TRANSACTION_KEY, true)

/** Handler first, then class. */
export const isManualTenantTransaction = (reflector: Reflector, context: ExecutionContext): boolean =>
  reflector.getAllAndOverride<boolean | undefined>(MANUAL_TENANT_TRANSACTION_KEY, [
    context.getHandler(),
    context.getClass(),
  ]) === true
