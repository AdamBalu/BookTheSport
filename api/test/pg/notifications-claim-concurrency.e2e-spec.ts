import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { claimBatch, ClaimedRow } from '../../src/notifications/outbox-claims'
import { TenantDb } from '../../src/tenancy/tenant-db.service'
import { readPgSmokeRun } from '../pg-db'
import { inCentre } from '../utils/centre.utils'
import { clearOutbox, queueRows, STUB_CONTENT, WorkerHarness, workerHarness } from '../utils/notifications.utils'

const JIH = CENTRE_IDS.jih
const NOW = new Date('2026-11-10T09:00:00.000Z')
const due = () => ({
  recipientProfileId: PEOPLE_IDS.jihCustomer,
  createdAt: new Date(NOW.getTime() - 60_000),
  sendAfter: new Date(NOW.getTime() - 60_000),
})

/**
 * Design §5.3, §13 on the real PostgreSQL: `FOR UPDATE SKIP LOCKED` under forced RLS, as the `bts_app` login. PGlite (one
 * connection) cannot race. Overlapping runs take disjoint rows, so nobody gets an e-mail twice.
 */
describe('Outbox claim concurrency on real PostgreSQL (§5.3)', () => {
  if (!readPgSmokeRun()) throw new Error('test/pg/ runs only under `npm run test:e2e:pg`.')

  let harness: WorkerHarness

  beforeAll(async () => {
    harness = await workerHarness()
  })

  beforeEach(() => {
    harness.load.mockResolvedValue(STUB_CONTENT)
  })

  afterEach(async () => {
    harness.sender.reset()
    await clearOutbox(harness.db, JIH)
  })

  afterAll(async () => {
    await harness.context.close()
  })

  it('two claims open at the same moment return disjoint rows, and a locked row is skipped, not waited for', async () => {
    const ids = await queueRows(harness.db, JIH, Array.from({ length: 30 }, due))
    const tenantDb = harness.context.get(TenantDb)
    let firstClaimed: () => void = () => undefined
    const firstHasClaimed = new Promise<void>((resolve) => (firstClaimed = resolve))
    let secondDone: () => void = () => undefined
    const secondHasClaimed = new Promise<void>((resolve) => (secondDone = resolve))

    const first = tenantDb.run(JIH, async (tx): Promise<ClaimedRow[]> => {
      const rows = await claimBatch(tx, NOW, 20)
      firstClaimed()
      // Stays open, locks held, until the second claim has answered.
      await secondHasClaimed
      return rows
    })
    await firstHasClaimed
    const second = await tenantDb.run(JIH, (tx) => claimBatch(tx, NOW, 20))
    secondDone()
    const firstRows = await first

    expect(firstRows).toHaveLength(20)
    expect(second).toHaveLength(10)
    const claimed = [...firstRows, ...second].map(({ id }) => id)
    expect(new Set(claimed).size).toBe(30)
    expect([...claimed].sort()).toEqual([...ids].sort())
    expect(new Set([...firstRows, ...second].map(({ attempts }) => attempts))).toEqual(new Set([1]))
  })

  it('stores the claim instants in UTC, whatever the session time zone', async () => {
    const [id] = await queueRows(harness.db, JIH, [due()])
    await harness.context.get(TenantDb).run(JIH, async (tx) => {
      await tx.$executeRaw`SET LOCAL TIME ZONE 'Asia/Tokyo'`
      await claimBatch(tx, NOW, 1)
    })
    const row = await inCentre(harness.db, JIH, (tx) =>
      tx.notificationOutbox.findUniqueOrThrow({ where: { id }, select: { claimedAt: true, updatedAt: true } }),
    )
    expect(row).toEqual({ claimedAt: NOW, updatedAt: NOW })
  })

  it('two overlapping runs send every e-mail once', async () => {
    const ids = await queueRows(harness.db, JIH, Array.from({ length: 60 }, due))

    await Promise.all([harness.task.run(NOW), harness.task.run(NOW)])

    const messageIds = harness.sender.sent.map(({ messageId }) => messageId)
    expect(messageIds).toHaveLength(60)
    expect(new Set(messageIds).size).toBe(60)
    const states = await inCentre(harness.db, JIH, (tx) =>
      tx.notificationOutbox.groupBy({ by: ['status', 'attempts'], where: { id: { in: ids } }, _count: true }),
    )
    expect(states).toEqual([{ status: 'sent', attempts: 1, _count: 60 }])
  })
})
