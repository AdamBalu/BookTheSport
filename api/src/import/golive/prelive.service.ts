import { Injectable } from '@nestjs/common'

import { CentreStatus } from '../../../generated/prisma'
import { AppException } from '../../common/exceptions/app.exception'
import { assertErasuresReapplied, assertNoRunningRestore, importHolds } from '../../platform/snapshots/data-job.runner'
import { ImportAudit } from '../audit/import-audit'
import { ImportDb } from '../db/import-db.service'
import { ImportRefusal } from '../refusal'

/**
 * Data migration plan P10, M10: suspended back to `prelive`, because no platform route can set it. Only while a batch holds the
 * centre (P11): with none, the console's reactivate is the way back, and this mustn't become a second door for staff.
 */
@Injectable()
export class PreliveService {
  constructor(
    private readonly db: ImportDb,
    private readonly audit: ImportAudit,
  ) {}

  async run({ centreSlug }: { centreSlug: string }): Promise<void> {
    const centre = await this.db.platform((tx) =>
      tx.centre.findUnique({ where: { slug: centreSlug }, select: { id: true } }),
    )
    if (!centre) throw new ImportRefusal('CENTRE_NOT_FOUND', 'No centre has this slug.')
    const centreId = centre.id
    try {
      await this.db.platform(async (tx) => {
        const [locked] = await tx.$queryRaw<{ status: CentreStatus }[]>`
          SELECT status::text AS status FROM centre WHERE id = ${centreId}::uuid FOR UPDATE`
        if (locked?.status !== CentreStatus.suspended) {
          throw new ImportRefusal('CENTRE_NOT_SUSPENDED', 'Only a suspended centre can go back to prelive.')
        }
        await assertNoRunningRestore(tx, centreId)
        await assertErasuresReapplied(tx, centreId)
        if (!(await importHolds(tx, centreId))) {
          throw new ImportRefusal('NOT_HELD', 'No batch holds this centre. Reactivate it in the console.')
        }
        await tx.centre.update({
          where: { id: centreId },
          data: { status: CentreStatus.prelive, suspendedAt: null },
        })
        await this.audit.recordCentreStatus(
          tx,
          { centreId, actorAccountId: null },
          CentreStatus.suspended,
          CentreStatus.prelive,
        )
      })
    } catch (err) {
      if (err instanceof AppException) throw new ImportRefusal(err.code, err.message)
      throw err
    }
  }
}
