import { Module } from '@nestjs/common'
import { ClsService } from 'nestjs-cls'

import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { CustomerDataModule } from '../../src/customer-data/customer-data.module'
import { ProfileErasureService } from '../../src/customer-data/erasure/profile-erasure.service'
import { NotificationsCronModule } from '../../src/notifications/cron/notifications-cron.module'
import { TenantDb } from '../../src/tenancy/tenant-db.service'
import { inCentre } from '../utils/centre.utils'
import { queueRows, WorkerHarness, workerHarness } from '../utils/notifications.utils'
import { JIH } from './erasure-fixtures'

const NOW = new Date('2026-11-10T09:00:00.000Z')

@Module({ imports: [NotificationsCronModule, CustomerDataModule] })
class WorkerWithErasure {}

/** Customer-data design §2.1, §6: a pending e-mail of an erased profile ends `no_address` when the worker reaches it. */
describe('A pending e-mail after an erasure', () => {
  let harness: WorkerHarness

  beforeAll(async () => {
    harness = await workerHarness(WorkerWithErasure)
  })

  afterAll(async () => {
    await harness.context.close()
  })

  it('ends skipped / no_address and nothing goes out', async () => {
    const { context, db, task, sender } = harness
    const recipientProfileId = PEOPLE_IDS.jihCustomer
    const [id] = await queueRows(db, JIH, [
      { recipientProfileId, sendAfter: new Date(NOW.getTime() - 60_000), createdAt: new Date(NOW.getTime() - 60_000) },
    ])
    await context
      .get(ClsService)
      .run(() =>
        context
          .get(TenantDb)
          .run(JIH, (tx) =>
            context
              .get(ProfileErasureService, { strict: false })
              .erase(tx, recipientProfileId, { kind: 'inactivity' }, NOW),
          ),
      )

    await task.run(NOW)

    const row = await inCentre(db, JIH, (tx) =>
      tx.notificationOutbox.findUniqueOrThrow({ where: { id }, select: { status: true, outcome: true } }),
    )
    expect(row).toEqual({ status: 'skipped', outcome: 'no_address' })
    expect(sender.attempts).toEqual([])
  })
})
