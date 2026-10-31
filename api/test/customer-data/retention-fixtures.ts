import { INestApplication } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'

import { CustomerAnonymiseTask } from '../../src/customer-data/cron/customer-anonymise.task'
import { AccountErasureService } from '../../src/customer-data/erasure/account-erasure.service'
import { ProfileErasureService } from '../../src/customer-data/erasure/profile-erasure.service'
import { DocumentService } from '../../src/documents/document.service'
import { CustomLogger } from '../../src/logging/logger.service'
import { TenantDb } from '../../src/tenancy/tenant-db.service'

/** Far enough from the boundary to name a month: never used where the exact cutoff matters. */
const MONTH_MS = 30.44 * 24 * 3_600_000

export const monthsBefore = (at: Date, months: number): Date => new Date(at.getTime() - months * MONTH_MS)

/**
 * The job on the app's own database and providers, so a spec can compare it with the routes. The root module's wiring has
 * its own test on `createTestTaskContext`.
 */
export const anonymiseTaskOf = (app: INestApplication): CustomerAnonymiseTask =>
  new CustomerAnonymiseTask(
    app.get(TransactionHost),
    app.get(TenantDb),
    app.get(ProfileErasureService, { strict: false }),
    app.get(AccountErasureService, { strict: false }),
    app.get(DocumentService, { strict: false }),
    app.get(CustomLogger, { strict: false }),
  )
