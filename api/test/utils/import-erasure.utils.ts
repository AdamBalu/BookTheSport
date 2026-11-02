import { INestApplicationContext } from '@nestjs/common'

import { ProfileErasureService } from '../../src/customer-data/erasure/profile-erasure.service'
import { ImportProfileMerge } from '../../src/import/merge/import-profile-merge'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { TenantDb } from '../../src/tenancy/tenant-db.service'
import { inCentre } from './centre.utils'
import { commitHarness, csv, customersCsv } from './import-commit.utils'

const LOOSE = { strict: false }

/** One person with everything that names them, and another who must stay. */
export const personWithRows = (id: string, email: string) => ({
  customers: customersCsv({ id, first_name: 'Jana', last_name: 'Smazaná', email }, BYSTANDER),
  consents: csv(
    'customer_id,kind,granted,given_at',
    `${id},marketing,true,2028-03-04T10:00`,
    'K-ZUSTAVA,marketing,true,2028-03-04T10:00',
  ),
  customer_notes: csv(
    'id,customer_id,text,created_at',
    `N-${id},${id},Poznámka o ní,2029-09-01T10:00`,
    'N-ZUSTAVA,K-ZUSTAVA,Poznámka o někom jiném,2029-09-01T10:00',
  ),
})

export const BYSTANDER = { id: 'K-ZUSTAVA', first_name: 'Eva', last_name: 'Zůstává', email: 'zustava@example.com' }

/**
 * The real erasure in one tenant transaction, as `AccountErasureService` runs it. The route's roles are the erasure's own
 * specs'; here it is what the import's step does inside it.
 */
export const eraseProfile = (
  context: INestApplicationContext,
  harness: ReturnType<typeof commitHarness>,
  centreId: string,
  profileId: string,
) =>
  harness.inCls(() =>
    context
      .get(TenantDb, LOOSE)
      .run(centreId, (tx) =>
        context.get(ProfileErasureService, LOOSE).erase(tx, profileId, { kind: 'everywhere' }, new Date()),
      ),
  )

/** What the merge transaction does to the import's rows, after `mergedIntoId` is set: the real step. */
export const mergeProfiles = async (
  db: ExtendedPrismaClient,
  centreId: string,
  survivorId: string,
  duplicateId: string,
) => {
  const input = {
    survivorId,
    duplicateId,
    survivorPersonId: survivorId,
    duplicatePersonId: duplicateId,
    now: new Date(),
    actorAccountId: survivorId,
  }
  const step = new ImportProfileMerge()
  return inCentre(db, centreId, async (tx) => {
    await tx.customerProfile.update({
      where: { id: duplicateId },
      data: { mergedIntoId: survivorId, mergedAt: input.now },
    })
    const preview = await step.preview(tx, input)
    return { preview, moved: await step.merge(tx, input) }
  })
}
