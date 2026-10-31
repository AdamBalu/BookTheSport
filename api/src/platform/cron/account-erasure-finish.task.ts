import { Injectable } from '@nestjs/common'

import { AccountErasureService } from '../../customer-data/erasure/account-erasure.service'
import { AccountStep } from '../../identity/user-account.service'
import { CustomLogger } from '../../logging/logger.service'
import { PlatformDb } from '../db/platform-db.service'

/**
 * Customer-data design §2.4, hourly: finishes every login removal a crash or a Keycloak outage left between its request
 * and `erasedAt`, and removes the mirrors erased at least 24 h ago (longer than any token), or keeps the nameless anchor
 * a deactivated membership holds. Logs counts only. Run by `src/cron/account-erasure-finish.ts`.
 */
@Injectable()
export class AccountErasureFinishTask {
  constructor(
    private readonly platformDb: PlatformDb,
    private readonly erasures: AccountErasureService,
    private readonly logger: CustomLogger,
  ) {}

  async run(): Promise<void> {
    const step: AccountStep = (fn) => this.platformDb.run(fn)
    const { unfinished, removable } = await this.platformDb.run(async (tx) => ({
      unfinished: await tx.userAccount.findMany({
        where: { erasureRequestedAt: { not: null }, erasedAt: null },
        select: { id: true },
        orderBy: { id: 'asc' },
      }),
      // On the database's clock, the one `app_account_erasure` refuses by. An anchor is finished: it stays.
      removable: await tx.$queryRaw<{ id: string }[]>`
        SELECT id::text AS id FROM identity_user_account
        WHERE erased_at <= now() - interval '24 hours' AND keycloak_subject NOT LIKE 'deleted:%'
        ORDER BY id`,
    }))
    let finished = 0
    let removed = 0
    let failed = 0
    const attempt = async (accountId: string, work: () => Promise<boolean>): Promise<boolean> => {
      try {
        return await work()
      } catch (err: unknown) {
        failed += 1
        this.logger.warn({
          message: 'Account erasure not finished',
          code: 'ACCOUNT_ERASURE_FINISH_FAILED',
          userAccountId: accountId,
          reason: err instanceof Error ? err.name : 'unexpected error',
        })
        return false
      }
    }
    for (const { id } of unfinished) if (await attempt(id, () => this.erasures.resume(step, id))) finished += 1
    for (const { id } of removable) if (await attempt(id, () => this.erasures.remove(step, id))) removed += 1
    this.logger.log({
      message: 'Account erasures finished',
      code: 'ACCOUNT_ERASURE_FINISHED',
      unfinished: unfinished.length,
      finished,
      removable: removable.length,
      removed,
      failed,
    })
    // A non-zero exit: the scheduler shows the run as failed, and the next run tries those accounts again.
    if (failed > 0) throw new Error(`${String(failed)} account erasure(s) could not be finished.`)
  }
}
