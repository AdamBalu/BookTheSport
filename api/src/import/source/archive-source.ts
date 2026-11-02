import { Injectable } from '@nestjs/common'

import { ImportBatchStatus } from '../../../generated/prisma'
import { ImportAudit } from '../audit/import-audit'
import { ImportDb } from '../db/import-db.service'
import { ImportRefusal } from '../refusal'

export interface ArchiveSourceInput {
  centreSlug: string
  sourceLabel: string
}

const UNFINISHED: ImportBatchStatus[] = [ImportBatchStatus.committing, ImportBatchStatus.failed]

/**
 * Data migration design §8.7, §10.3, plan P10: the old system is off, so nothing can be re-imported from it, and the keyed
 * hashes of the people erased here go. No grant: it reads nothing about a person. `stage`, `check` and `commit` then refuse
 * this source, because without its tombstones a load could bring someone back.
 */
@Injectable()
export class ArchiveSourceService {
  constructor(
    private readonly db: ImportDb,
    private readonly audit: ImportAudit,
  ) {}

  /** Answers how many tombstones went. */
  async run({ centreSlug, sourceLabel }: ArchiveSourceInput): Promise<number> {
    const centre = await this.db.platform((tx) =>
      tx.centre.findUnique({ where: { slug: centreSlug }, select: { id: true } }),
    )
    if (!centre) throw new ImportRefusal('CENTRE_NOT_FOUND', 'No centre has this slug.')
    const centreId = centre.id
    return this.db.step(centreId, async (tx) => {
      const source = await tx.importSource.findUnique({
        where: { centreId_label: { centreId, label: sourceLabel } },
        select: { id: true, archivedAt: true },
      })
      if (!source) throw new ImportRefusal('SOURCE_NOT_FOUND', 'This centre has no source with this label.')
      if (source.archivedAt) throw new ImportRefusal('SOURCE_ARCHIVED', 'This source is already archived.')
      const unfinished = await tx.importBatch.count({ where: { sourceId: source.id, status: { in: UNFINISHED } } })
      if (unfinished > 0) {
        throw new ImportRefusal(
          'SOURCE_BUSY',
          'A batch of this source is half written. Finish it, or revert it, first.',
        )
      }
      await tx.importSource.updateMany({ where: { id: source.id }, data: { archivedAt: new Date() } })
      const { count } = await tx.importTombstone.deleteMany({ where: { sourceId: source.id } })
      await this.audit.recordSourceArchived(tx, centreId, source.id, count)
      return count
    })
  }
}
