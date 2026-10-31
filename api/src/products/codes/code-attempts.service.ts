import { Injectable } from '@nestjs/common'

import { CustomLogger } from '../../logging/logger.service'
import { TenantTx } from '../../sales/settlement/settlement.port'
import { TenantDb } from '../../tenancy/tenant-db.service'
import { ADDRESS_FAILURES, CodeActor, ipHashOf, isBlocked, LOOKBACK_MS, PROFILE_FAILURES } from './code-attempts'

/**
 * Guessing (VOU-3, passes design §2.6). A failure commits on its own: the refusal rolls back the request's transaction,
 * which would erase the very row that counts it, and the limit would never fire. So `fail` is its own `TenantDb.run`,
 * called once the request's transaction is over (`CodeRouteInterceptor`, `CodesService`).
 */
@Injectable()
export class CodeAttemptsService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly logger: CustomLogger,
  ) {}

  /** Never throws: a failed count must not change what the customer is told. */
  async fail(centreId: string, actor: CodeActor): Promise<void> {
    try {
      await this.tenantDb.run(centreId, (tx) =>
        tx.codeAttempt.create({
          data: {
            centreId,
            customerProfileId: actor.customerProfileId,
            ipHash: ipHashOf(centreId, actor.ip),
            // From the app's clock, as the block is read: a database default could not be compared with it in a test.
            createdAt: new Date(),
          },
          select: { id: true },
        }),
      )
    } catch (err) {
      this.logger.errorWithCapture('A failed code attempt could not be counted.', err)
    }
  }

  /** Whether this actor is blocked now, by profile or by address. */
  async blocked(tx: TenantTx, centreId: string, actor: CodeActor, now: Date): Promise<boolean> {
    const ipHash = ipHashOf(centreId, actor.ip)
    const { customerProfileId } = actor
    const rows = await tx.codeAttempt.findMany({
      where: {
        centreId,
        createdAt: { gte: new Date(now.getTime() - LOOKBACK_MS) },
        OR: [{ ipHash }, ...(customerProfileId === null ? [] : [{ customerProfileId }])],
      },
      select: { customerProfileId: true, ipHash: true, createdAt: true },
      orderBy: { createdAt: 'asc' },
    })
    const timesOf = (of: (row: (typeof rows)[number]) => boolean) => rows.filter(of).map((row) => row.createdAt)
    return (
      isBlocked(
        timesOf((row) => row.ipHash === ipHash),
        ADDRESS_FAILURES,
        now,
      ) ||
      (customerProfileId !== null &&
        isBlocked(
          timesOf((row) => row.customerProfileId === customerProfileId),
          PROFILE_FAILURES,
          now,
        ))
    )
  }
}
