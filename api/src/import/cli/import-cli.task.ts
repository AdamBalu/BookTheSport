import { Injectable } from '@nestjs/common'
import { isUUID } from 'class-validator'
import { ClsService } from 'nestjs-cls'

import { Task } from '../../cron/utils/run-task'
import { scrubbedError } from '../../platform/snapshots/data-job.runner'
import { ImportAudit } from '../audit/import-audit'
import { ImportDb } from '../db/import-db.service'
import { ImportGrantService } from '../grant/import-grant.service'
import { ImportRefusal } from '../refusal'
import { parseArgs, ParsedCommand, requiredFlag } from './args'

const batchNotFound = () => new ImportRefusal('BATCH_NOT_FOUND', 'No import batch has this id.')

/**
 * The database commands (data migration design §2.1). A refusal is an answer, on stderr with a non-zero exit; anything else
 * is a failure `runTask` logs, scrubbed first because a Postgres error quotes row values (NFR-11).
 */
@Injectable()
export class ImportCliTask implements Task {
  constructor(
    private readonly cls: ClsService,
    private readonly db: ImportDb,
    private readonly grants: ImportGrantService,
    private readonly audit: ImportAudit,
  ) {}

  async run(): Promise<void> {
    const parsed = parseArgs(process.argv.slice(2))
    try {
      await this.cls.run(() => this.execute(parsed))
    } catch (err: unknown) {
      if (!(err instanceof ImportRefusal)) throw scrubbedError(err)
      process.stderr.write(`${parsed.command} refused. ${err.code}: ${err.message}\n`)
      process.exitCode = 1
    }
  }

  execute(parsed: ParsedCommand): Promise<void> {
    if (parsed.command === 'grant-check') return this.grantCheck(requiredFlag(parsed, 'batch'))
    throw new Error(`${parsed.command} does not run on the database.`)
  }

  /**
   * Changes no data: the gate every data command passes through, on its own. It proves the grant and the role on a real
   * database, and leaves the same audit entry a command leaves.
   */
  private async grantCheck(batchId: string): Promise<void> {
    if (!isUUID(batchId)) throw batchNotFound()
    const batch = await this.db.platform((tx) =>
      tx.importBatch.findUnique({ where: { id: batchId }, select: { centreId: true, supportGrantId: true } }),
    )
    if (!batch) throw batchNotFound()
    const { centreId, supportGrantId } = batch
    await this.db.step(centreId, async (tx) => {
      const { granteeAccountId } = await this.grants.assertLive(tx, centreId, supportGrantId)
      await this.audit.record(tx, { centreId, batchId, actorAccountId: granteeAccountId }, 'grant_check', {})
    })
    process.stdout.write('The grant is live.\n')
  }
}
