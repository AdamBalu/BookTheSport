import { INestApplicationContext } from '@nestjs/common'

import { seedCentres } from '../../prisma/seed/centres.seed'
import { seedIdentities } from '../../prisma/seed/identities.seed'
import { ImportCliModule } from '../../src/import/cli/import-cli.module'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { createTestTaskContext } from '../create-app'
import { inCentre } from '../utils/centre.utils'
import { stagedRows } from '../utils/import.utils'
import {
  commitHarness,
  customersCsv,
  FreshCentre,
  freshCentre,
  profileOf,
  writesOf,
} from '../utils/import-commit.utils'
import { mergeProfiles } from '../utils/import-erasure.utils'

const TWO_PEOPLE = {
  customers: customersCsv(
    { id: 'K-A', first_name: 'Jana', last_name: 'Prvá', email: 'a@example.com' },
    { id: 'K-B', first_name: 'Jana', last_name: 'Druhá', email: 'b@example.com' },
  ),
}

/** Data migration design §10.4, §5.3, §17.2: a merged duplicate's source ids and past payments follow it to the survivor. */
describe('Import: merge', () => {
  let context: INestApplicationContext
  let db: ExtendedPrismaClient
  let harness: ReturnType<typeof commitHarness>

  const committed = async () => {
    const centre = await freshCentre(db)
    const { batchId } = await harness.commitFolder(centre, harness.folder(TWO_PEOPLE))
    const survivor = await profileOf(db, centre.id, 'K-A')
    const duplicate = await profileOf(db, centre.id, 'K-B')
    await inCentre(db, centre.id, (tx) =>
      tx.importedPayment.create({
        data: {
          centreId: centre.id,
          customerProfileId: duplicate.id,
          importBatchId: batchId,
          paidAt: new Date(),
          amountMinor: 5_000,
          currency: 'CZK',
        },
      }),
    )
    return { centre, survivor, duplicate }
  }
  const refTarget = (centre: FreshCentre, externalId: string) =>
    inCentre(db, centre.id, async (tx) => {
      const ref = await tx.externalRef.findFirstOrThrow({ where: { centreId: centre.id, externalId } })
      return ref.entityId
    })

  beforeAll(async () => {
    ;({ context, db } = await createTestTaskContext(ImportCliModule))
    await seedCentres(db)
    await seedIdentities(db)
    harness = commitHarness(context, db)
  }, 120_000)

  afterAll(async () => {
    harness.cleanup()
    await context.close()
  })

  it('refs and payments re-pointed, and the preview equals the merge', async () => {
    const { centre, survivor, duplicate } = await committed()

    const { preview, moved } = await mergeProfiles(db, centre.id, survivor.id, duplicate.id)

    expect(moved).toEqual({ importRefs: 1, importedPayments: 1 })
    expect(preview).toEqual(moved)
    expect(await refTarget(centre, 'K-B')).toBe(survivor.id)
    expect(await refTarget(centre, 'K-A')).toBe(survivor.id)
    const payments = await inCentre(db, centre.id, (tx) =>
      tx.importedPayment.findMany({ where: { centreId: centre.id } }),
    )
    expect(payments.map((payment) => payment.customerProfileId)).toEqual([survivor.id])
  }, 90_000)

  it('a chain: what merged into the duplicate earlier moves with it', async () => {
    const { centre, survivor, duplicate } = await committed()
    const third = await inCentre(db, centre.id, (tx) =>
      tx.customerProfile.create({ data: { centreId: centre.id, language: 'cs' } }),
    )
    await mergeProfiles(db, centre.id, third.id, duplicate.id)
    await mergeProfiles(db, centre.id, survivor.id, third.id)
    expect(await refTarget(centre, 'K-B')).toBe(survivor.id)
  }, 90_000)

  it('a re-run: both ids find the survivor, no second profile, and an identical export writes nothing', async () => {
    const { centre, survivor, duplicate } = await committed()
    await mergeProfiles(db, centre.id, survivor.id, duplicate.id)
    const before = await inCentre(db, centre.id, (tx) => tx.customerProfile.count({ where: { centreId: centre.id } }))

    const { batchId, result } = await harness.commitFolder(centre, harness.folder(TWO_PEOPLE))

    const rows = (await stagedRows(db, centre.id, batchId)).filter((row) => row.file === 'customers')
    expect(rows.map((row) => row.target_id)).toEqual([survivor.id, survivor.id])
    expect(writesOf(result)).toBe(0)
    expect(await inCentre(db, centre.id, (tx) => tx.customerProfile.count({ where: { centreId: centre.id } }))).toBe(
      before,
    )
  }, 90_000)

  it("a re-run with a changed row writes into the survivor, not the duplicate's frozen profile", async () => {
    const { centre, survivor, duplicate } = await committed()
    await mergeProfiles(db, centre.id, survivor.id, duplicate.id)

    await harness.commitFolder(
      centre,
      harness.folder({
        customers: customersCsv({
          id: 'K-B',
          first_name: 'Jana',
          last_name: 'Druhá',
          email: 'b@example.com',
          phone: '+420777111222',
        }),
      }),
    )

    const [merged, kept] = await inCentre(db, centre.id, (tx) =>
      Promise.all([
        tx.customerProfile.findUniqueOrThrow({ where: { id: duplicate.id } }),
        tx.customerProfile.findUniqueOrThrow({ where: { id: survivor.id } }),
      ]),
    )
    expect(merged.phoneE164).toBeNull()
    expect(kept.phoneE164).toBe('+420777111222')
  }, 90_000)
})
