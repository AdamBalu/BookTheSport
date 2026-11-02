import { INestApplication } from '@nestjs/common'
import { createHash, randomUUID } from 'node:crypto'
import request from 'supertest'

import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { CUSTOMERS_TAG } from '../../src/customer/config'
import { CARD_PATH, CUSTOMER_PARAM } from '../../src/customer-desk/config'
import { CENTRES_PATH, REACTIVATE_PATH, SUSPEND_PATH } from '../../src/platform/centres/config'
import { PLATFORM_TAG } from '../../src/platform/config'
import { RESTORES_PATH } from '../../src/platform/snapshots/config'
import { DataJobRunner } from '../../src/platform/snapshots/data-job.runner'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { createCardTestApp, JIH } from '../customer-desk/card-fixtures'
import { accountIdOf, getAuthHeader, platformAdminToken, platformHost } from '../utils/auth.utils'
import { centreUrl, inCentre } from '../utils/centre.utils'

const CENTRES = `/${PLATFORM_TAG}/${CENTRES_PATH}`
const RESTORES_URL = `/${PLATFORM_TAG}/${RESTORES_PATH}`
const CARD = centreUrl('jih', `/${CUSTOMERS_TAG}/${CARD_PATH.replace(`:${CUSTOMER_PARAM}`, PEOPLE_IDS.evaSvobodova)}`)

/**
 * Who may get in is not data to rewind: the staff member let go and the tablet revoked since a snapshot stay so through its
 * restore, whoever asks for it and whatever the snapshot says. Staff invited since are gone, as the runbook says.
 */
describe('A restore and the access withdrawn since its snapshot', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient

  const api = () => request(app.getHttpServer())
  const asPlatform = { Host: platformHost, ...platformAdminToken() }

  const exportJih = async (): Promise<string> => {
    const res = await api().post(`${CENTRES}/${JIH}/snapshots`).set(asPlatform)
    expect(res.status).toBe(202)
    await app.get(DataJobRunner, { strict: false }).idle()
    return res.body.id as string
  }
  const restoreJih = async (snapshotId: string): Promise<string> => {
    await api().post(`${CENTRES}/${JIH}/${SUSPEND_PATH}`).set(asPlatform).expect(200)
    const res = await api().post(RESTORES_URL).set(asPlatform).send({ snapshotId })
    expect(res.status).toBe(202)
    await app.get(DataJobRunner, { strict: false }).idle()
    const { status, failureCode } = (
      await api()
        .get(`${RESTORES_URL}/${String(res.body.id)}`)
        .set(asPlatform)
    ).body
    expect({ status, failureCode }).toEqual({ status: 'completed', failureCode: null })
    await api().post(`${CENTRES}/${JIH}/${REACTIVATE_PATH}`).set(asPlatform).expect(200)
    return res.body.id as string
  }
  const staffOf = async (username: 'test-reception' | 'test-reception-refund') => {
    const userAccountId = await accountIdOf(db, username)
    return inCentre(db, JIH, (tx) => tx.staffMember.findFirstOrThrow({ where: { centreId: JIH, userAccountId } }))
  }
  const carriedOf = async (restoreId: string): Promise<unknown> => {
    const entries = await inCentre(db, JIH, (tx) =>
      tx.auditLogEntry.findMany({ where: { centreId: JIH, entityType: 'CentreRestore', entityId: restoreId } }),
    )
    return entries.map(({ newValues }) => newValues)
  }

  beforeAll(async () => {
    ;({ app, db } = await createCardTestApp())
  })

  it('a staff member deactivated since stays out', async () => {
    const reception = () => api().get(CARD).set(getAuthHeader('test-reception'))
    expect((await reception()).status).toBe(200)
    const snapshotId = await exportJih()
    const { id } = await staffOf('test-reception')
    const deactivatedAt = new Date()
    await inCentre(db, JIH, (tx) => tx.staffMember.update({ where: { id }, data: { deactivatedAt } }))
    expect((await reception()).status).toBe(404)

    const restoreId = await restoreJih(snapshotId)

    expect((await staffOf('test-reception')).deactivatedAt).toEqual(deactivatedAt)
    expect((await reception()).status).toBe(404)
    expect(await carriedOf(restoreId)).toEqual([{ carried: { staffAccessKept: [id] } }])
    await inCentre(db, JIH, (tx) => tx.staffMember.update({ where: { id }, data: { deactivatedAt: null } }))
  })

  it('a permission or a role taken away since stays away', async () => {
    const { id, canRefund } = await staffOf('test-reception-refund')
    expect(canRefund).toBe(true)
    const snapshotId = await exportJih()
    await inCentre(db, JIH, (tx) => tx.staffMember.update({ where: { id }, data: { canRefund: false } }))

    const restoreId = await restoreJih(snapshotId)

    expect((await staffOf('test-reception-refund')).canRefund).toBe(false)
    expect(await carriedOf(restoreId)).toEqual([{ carried: { staffAccessKept: [id] } }])
    await inCentre(db, JIH, (tx) => tx.staffMember.update({ where: { id }, data: { canRefund: true } }))
  })

  it('a staff member the snapshot does not hold is gone, as before', async () => {
    const snapshotId = await exportJih()
    const userAccountId = await accountIdOf(db, 'test-customer')
    await inCentre(db, JIH, (tx) =>
      tx.staffMember.create({ data: { centreId: JIH, userAccountId, role: 'reception' } }),
    )

    await restoreJih(snapshotId)

    const left = await inCentre(db, JIH, (tx) => tx.staffMember.count({ where: { centreId: JIH, userAccountId } }))
    expect(left).toBe(0)
  })

  it('a tablet revoked since stays revoked, and one paired since is gone', async () => {
    const { id: createdByStaffId } = await staffOf('test-reception')
    const pair = (centreId: string) =>
      inCentre(db, centreId, (tx) =>
        tx.checkInKiosk.create({
          data: { centreId, createdByStaffId, tokenHash: createHash('sha256').update(randomUUID()).digest('hex') },
        }),
      )
    const stolen = await pair(JIH)
    const snapshotId = await exportJih()
    const revokedAt = new Date()
    await inCentre(db, JIH, (tx) => tx.checkInKiosk.update({ where: { id: stolen.id }, data: { revokedAt } }))
    const later = await pair(JIH)

    const restoreId = await restoreJih(snapshotId)

    const kiosks = await inCentre(db, JIH, (tx) =>
      tx.checkInKiosk.findMany({ where: { id: { in: [stolen.id, later.id] } }, select: { id: true, revokedAt: true } }),
    )
    expect(kiosks).toEqual([{ id: stolen.id, revokedAt }])
    expect(await carriedOf(restoreId)).toEqual([{ carried: { kiosksRevoked: [stolen.id] } }])
  })

  it('nothing withdrawn since: the centre log gains nothing', async () => {
    const snapshotId = await exportJih()
    expect(await carriedOf(await restoreJih(snapshotId))).toEqual([])
  })

  afterAll(async () => {
    await app.close()
  })
})
