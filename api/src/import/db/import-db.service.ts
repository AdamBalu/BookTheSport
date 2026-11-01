import { Injectable } from '@nestjs/common'

import { PlatformDb, PlatformTx } from '../../platform/db/platform-db.service'
import { DataJobRunner } from '../../platform/snapshots/data-job.runner'

/** A transaction as `bts_import`, with one centre set: forced RLS binds everything in it. */
export type TenantTx = PlatformTx

/**
 * Data migration design §4, plan P3: the only way the tool writes a centre. One chunk is one transaction of the platform
 * client that drops to `bts_import`, which has no BYPASSRLS, so a row of another centre fails even if the SQL is wrong. It
 * never sets `app.platform_restore`. All three settings are `LOCAL`, so nothing outlives the transaction.
 */
@Injectable()
export class ImportDb {
  constructor(
    private readonly platformDb: PlatformDb,
    private readonly runner: DataJobRunner,
  ) {}

  step<T>(centreId: string, fn: (tx: TenantTx) => Promise<T>): Promise<T> {
    return this.platformDb.run(async (tx) => {
      await tx.$executeRaw`SET LOCAL ROLE bts_import`
      await tx.$executeRaw`SELECT set_config('app.centre_id', ${centreId}, true)`
      await tx.$executeRawUnsafe(`SET LOCAL statement_timeout = '${this.runner.statementTimeout}'`)
      return fn(tx)
    }, this.runner.step)
  }

  /**
   * On the platform client as itself, BYPASSRLS, for what `bts_import` may not do or can't yet name a centre for (plan P4):
   * finding a centre or a batch, writing `import_source`, `import_batch` and staging. Never a live table, apart from
   * `stage` moving a new centre's status (design §8.5). `'long'` takes a data job's limits for a statement over many rows;
   * by default Prisma's 5 s stand.
   */
  platform<T>(fn: (tx: PlatformTx) => Promise<T>, limits: 'short' | 'long' = 'short'): Promise<T> {
    return this.platformDb.run(fn, limits === 'long' ? this.runner.step : {})
  }
}
