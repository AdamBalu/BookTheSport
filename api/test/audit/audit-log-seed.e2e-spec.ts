import { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { seedAuditLog } from '../../prisma/seed/audit-log.seed'
import { seedBookings } from '../../prisma/seed/booking.seed'
import { CATALOGUE_IDS, seedCatalogue } from '../../prisma/seed/catalogue.seed'
import { CENTRE_IDS, seedCentres } from '../../prisma/seed/centres.seed'
import { seedCustomers } from '../../prisma/seed/customers.seed'
import { seedIdentities } from '../../prisma/seed/identities.seed'
import { seedNotifications } from '../../prisma/seed/notifications.seed'
import { AUDIT_LOG_IDS, PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { seedPricing } from '../../prisma/seed/pricing.seed'
import { seedReception } from '../../prisma/seed/reception.seed'
import { AUDIT_LOG_TAG } from '../../src/audit/log/audit-log.controller'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { createTestApp } from '../create-app'
import { ownerDb } from '../test-db'
import { getAuthHeader } from '../utils/auth.utils'
import { centreUrl, inCentre } from '../utils/centre.utils'

const JIH = CENTRE_IDS.jih
const LOG = centreUrl('jih', `/${AUDIT_LOG_TAG}`)
const SEEDED_ENTRIES = 13
const SEEDED_VIEWS = 17
const SEEDED_EVENTS = 10

interface Row {
  id: string
  category: string
  action: string
  actor: { kind: string; name: string | null }
  object: { label: string | null }
  changes: { field: string; from: string | null; to: string | null }[]
}

/** Centre administration T4 (design §9): the log's demo rows are the real shapes, and a second run changes nothing. */
describe('Audit log seed', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient

  const seedAll = async () => {
    await seedCentres(db)
    await seedIdentities(db)
    await seedCatalogue(db)
    await seedPricing(db)
    await seedBookings(db)
    await seedCustomers(db)
    await seedReception(db)
    await seedNotifications(db)
    await seedAuditLog(db)
  }

  const counts = () =>
    inCentre(db, JIH, async (tx) => ({
      entries: await tx.auditLogEntry.count({ where: { centreId: JIH } }),
      views: await tx.personalDataAccess.count({ where: { centreId: JIH } }),
      events: await tx.bookingEvent.count({ where: { centreId: JIH } }),
      staff: await tx.staffMember.count({ where: { centreId: JIH } }),
      profiles: await tx.customerProfile.count({ where: { centreId: JIH } }),
    }))

  const list = async (query: Record<string, string | number> = {}): Promise<{ data: Row[]; total: number }> => {
    const res = await request(app.getHttpServer())
      .get(LOG)
      .query({ pageSize: 100, ...query })
      .set(getAuthHeader('test-centre-admin'))
      .expect(200)
    return res.body
  }

  beforeAll(async () => {
    app = await createTestApp()
    db = ownerDb(app)
    await seedAll()
  }, 300_000)

  afterAll(async () => {
    await app.close()
  })

  it('prints the same counts on a second run, and keeps a real row', async () => {
    const real = await inCentre(db, JIH, (tx) =>
      tx.auditLogEntry.create({
        data: {
          centreId: JIH,
          actorKind: 'system',
          entityType: 'Activity',
          entityId: CATALOGUE_IDS.activities.padel,
          newValues: {},
        },
      }),
    )
    const before = await counts()

    await seedAll()

    expect(await counts()).toEqual(before)
    const kept = await inCentre(db, JIH, (tx) => tx.auditLogEntry.findUnique({ where: { id: real.id } }))
    expect(kept).not.toBeNull()
  }, 300_000)

  it('holds its own rows under negative ids, below every real one', async () => {
    const seeded = await inCentre(db, JIH, async (tx) => ({
      entries: await tx.auditLogEntry.count({ where: { id: { lt: 0n } } }),
      views: await tx.personalDataAccess.count({ where: { id: { lt: 0n } } }),
    }))
    expect(seeded).toEqual({ entries: SEEDED_ENTRIES, views: SEEDED_VIEWS })
  })

  it('writes 40 rows or more, the ten booking events among them', async () => {
    const { total } = await list()
    expect(total).toBeGreaterThanOrEqual(SEEDED_ENTRIES + SEEDED_VIEWS + SEEDED_EVENTS)
    const ownBookings = await inCentre(db, JIH, (tx) =>
      tx.bookingEvent.count({
        where: {
          actorKind: 'staff',
          bookingId: { in: [AUDIT_LOG_IDS.noShow, AUDIT_LOG_IDS.waived, AUDIT_LOG_IDS.moved, AUDIT_LOG_IDS.byJakub] },
        },
      }),
    )
    expect(ownBookings).toBe(SEEDED_EVENTS)
  })

  it('reads the price cell as 30000 → 35000 on the activity list', async () => {
    const { data } = await list({ category: 'settings' })
    const price = data.find((row) => row.action === 'PriceList.changed' && row.changes.length === 1)
    expect(price).toEqual(
      expect.objectContaining({
        object: expect.objectContaining({ label: 'Squash · Squash 2026/27' }),
        changes: [expect.objectContaining({ field: 'rows.0.cells.0.amountMinor', from: '30000', to: '35000' })],
      }),
    )
  })

  it('has the list export as one row, by the member with Export', async () => {
    const { data } = await list({ category: 'customers' })
    const exports = data.filter((row) => row.action === 'CustomerExport.created')
    expect(exports).toHaveLength(1)
    expect(exports[0]?.actor.name).toBe('Test R.')
  })

  it('has the fee and the waiver under money, and no refund', async () => {
    const { data } = await list({ category: 'money' })
    const actions = data.map((row) => row.action)
    expect(actions).toEqual(expect.arrayContaining(['Booking.no_show', 'Booking.fee_waived']))
    expect(data.flatMap((row) => row.changes.map((change) => change.field))).not.toContain('refundMinor')
  })

  it('keeps Jakub Bývalý in the log, deactivated, and on the actors list', async () => {
    const res = await request(app.getHttpServer())
      .get(`${LOG}/actors`)
      .set(getAuthHeader('test-centre-admin'))
      .expect(200)
    const jakub = res.body.find((actor: { name: string | null }) => actor.name === 'Jakub B.')
    expect(jakub).toEqual(expect.objectContaining({ deactivated: true }))
    const { data, total } = await list({ actorAccountId: jakub.accountId })
    expect(total).toBe(6)
    expect(new Set(data.map((row) => row.actor.name))).toEqual(new Set(['Jakub B.']))
  })

  it('shows support views and every view kind the design names, and Eva through her filter', async () => {
    const { data } = await list({ customerId: PEOPLE_IDS.evaSvobodova })
    const actions = new Set(data.map((row) => row.action))
    for (const action of ['View.card_view', 'View.hover_view', 'View.support_view', 'CustomerProfile.changed'])
      expect(actions).toContain(action)
    expect(data.some((row) => row.action.startsWith('Booking.'))).toBe(true)
    expect(data.find((row) => row.action === 'View.support_view')?.actor.kind).toBe('platform_admin')
  })

  it('holds no name or e-mail in any stored value', async () => {
    const stored = await inCentre(db, JIH, (tx) =>
      tx.auditLogEntry.findMany({ where: { id: { lt: 0n } }, select: { oldValues: true, newValues: true } }),
    )
    const text = JSON.stringify(stored)
    expect(text).not.toMatch(/@|Jakub|Bývalý|Svobod|Šimek/)
  })
})
