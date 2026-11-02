import { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { TEST_IDENTITIES } from '../../prisma/seed/identities.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { CUSTOMERS_TAG } from '../../src/customer/config'
import {
  APPROVE_PATH,
  CARD_PATH,
  CUSTOMER_PARAM,
  DECLINE_PATH,
  GRANT_PARAM,
  SUPPORT_GRANTS_TAG,
  SUPPORT_REVOKE_PATH,
} from '../../src/customer-desk/config'
import { CENTRES_PATH, REACTIVATE_PATH, SUSPEND_PATH } from '../../src/platform/centres/config'
import { PLATFORM_TAG } from '../../src/platform/config'
import { RESTORES_PATH } from '../../src/platform/snapshots/config'
import { DataJobRunner } from '../../src/platform/snapshots/data-job.runner'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { createCardTestApp, JIH } from '../customer-desk/card-fixtures'
import { getAuthHeader, platformAdminToken, platformHost } from '../utils/auth.utils'
import { centreUrl, inCentre } from '../utils/centre.utils'
import { createSupportGrant, deleteSupportGrants } from '../utils/support.utils'

const CENTRES = `/${PLATFORM_TAG}/${CENTRES_PATH}`
const RESTORES_URL = `/${PLATFORM_TAG}/${RESTORES_PATH}`
const GRANTS = centreUrl('jih', `/${SUPPORT_GRANTS_TAG}`)
const grantUrl = (path: string, id: string) => `${GRANTS}/${path.replace(`:${GRANT_PARAM}`, id)}`
const CARD = centreUrl('jih', `/${CUSTOMERS_TAG}/${CARD_PATH.replace(`:${CUSTOMER_PARAM}`, PEOPLE_IDS.evaSvobodova)}`)

/**
 * XC-20 over a restore: a support grant is the centre's decision about who reads its customers, and a platform admin needs
 * no grant to restore. So a restore neither widens nor narrows it: every grant the centre has stays as it is now. A grant
 * only the archive holds is one nobody can vouch for, so it comes back ended.
 */
describe('A restore and the support grants', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient

  const api = () => request(app.getHttpServer())
  const asPlatform = { Host: platformHost, ...platformAdminToken() }
  const asAdmin = () => getAuthHeader('test-centre-admin')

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
  const stateOf = async (id: string): Promise<unknown> => {
    const res = await api().get(GRANTS).set(asAdmin())
    expect(res.status).toBe(200)
    return (res.body as { id: string; state: string }[]).find((grant) => grant.id === id)?.state
  }
  const grantRow = (id: string) => inCentre(db, JIH, (tx) => tx.supportGrant.findUnique({ where: { id } }))
  const carriedOf = async (restoreId: string): Promise<unknown> => {
    const entries = await inCentre(db, JIH, (tx) =>
      tx.auditLogEntry.findMany({ where: { centreId: JIH, entityType: 'CentreRestore', entityId: restoreId } }),
    )
    return entries.map(({ actorKind, newValues }) => ({ actorKind, newValues }))
  }
  const revoke = (id: string) => api().post(grantUrl(SUPPORT_REVOKE_PATH, id)).set(asAdmin()).expect(200)
  const reads = async () => (await api().get(CARD).set(platformAdminToken())).status

  beforeAll(async () => {
    ;({ app, db } = await createCardTestApp())
  })

  afterEach(async () => {
    await deleteSupportGrants(db)
  })

  afterAll(async () => {
    await app.close()
  })

  it('a grant revoked after the snapshot stays revoked: whoever restored it reads nothing', async () => {
    const granted = await createSupportGrant(db, 'active')
    expect(await reads()).toBe(200)
    const snapshotId = await exportJih()
    await revoke(granted)
    expect(await reads()).toBe(404)
    const { revokedAt } = (await grantRow(granted)) ?? {}

    const restoreId = await restoreJih(snapshotId)

    expect(await stateOf(granted)).toBe('revoked')
    expect(await reads()).toBe(404)
    expect((await grantRow(granted))?.revokedAt).toEqual(revokedAt)
    expect(await carriedOf(restoreId)).toEqual(
      expect.arrayContaining([{ actorKind: 'system', newValues: { carried: { supportGrantsRevoked: [granted] } } }]),
    )
  })

  it('a request declined after the snapshot stays declined, and cannot be approved again', async () => {
    const request_ = await createSupportGrant(db, 'pending')
    const snapshotId = await exportJih()
    await api().post(grantUrl(DECLINE_PATH, request_)).set(asAdmin()).expect(200)

    const restoreId = await restoreJih(snapshotId)

    expect(await stateOf(request_)).toBe('declined')
    const again = await api().post(grantUrl(APPROVE_PATH, request_)).set(asAdmin()).send({ hours: 24 })
    expect({ status: again.status, code: again.body.code }).toEqual({ status: 409, code: 'SUPPORT_GRANT_NOT_PENDING' })
    expect(await carriedOf(restoreId)).toEqual(
      expect.arrayContaining([{ actorKind: 'system', newValues: { carried: { supportGrantsDeclined: [request_] } } }]),
    )
  })

  it('a request approved after the snapshot keeps its approval and its own end, and can still be revoked', async () => {
    const request_ = await createSupportGrant(db, 'pending')
    const snapshotId = await exportJih()
    await api().post(grantUrl(APPROVE_PATH, request_)).set(asAdmin()).send({ hours: 24 }).expect(200)
    const { validUntil } = (await grantRow(request_)) ?? {}

    await restoreJih(snapshotId)

    expect(await stateOf(request_)).toBe('active')
    expect((await grantRow(request_))?.validUntil).toEqual(validUntil)
    expect(await reads()).toBe(200)
    await revoke(request_)
    expect(await reads()).toBe(404)
  })

  it('a grant the snapshot does not hold stays on the centre list: it neither lingers unseen nor vanishes', async () => {
    const snapshotId = await exportJih()
    const later = await createSupportGrant(db, 'active')
    const revokedLater = await createSupportGrant(db, 'revoked')

    const restoreId = await restoreJih(snapshotId)

    expect(await stateOf(later)).toBe('active')
    expect(await stateOf(revokedLater)).toBe('revoked')
    expect(await carriedOf(restoreId)).toEqual(
      expect.arrayContaining([
        { actorKind: 'system', newValues: { carried: { supportGrantsKept: [later, revokedLater] } } },
      ]),
    )
  })

  it('a grant approved by staff the snapshot does not hold stays, naming no approver', async () => {
    const snapshotId = await exportJih()
    const staffId = await inCentre(db, JIH, async (tx) => {
      const account = await tx.userAccount.findUniqueOrThrow({
        where: { keycloakSubject: TEST_IDENTITIES['test-customer'].subject },
      })
      const staff = await tx.staffMember.create({
        data: { centreId: JIH, userAccountId: account.id, role: 'centre_admin' },
      })
      return staff.id
    })
    const granted = await createSupportGrant(db, 'active')
    await inCentre(db, JIH, (tx) =>
      tx.supportGrant.update({ where: { id: granted }, data: { grantedByStaffId: staffId } }),
    )

    await restoreJih(snapshotId)

    expect(await grantRow(granted)).toEqual(expect.objectContaining({ grantedByStaffId: null, revokedAt: null }))
    expect(await stateOf(granted)).toBe('active')
  })

  it('a live grant only the archive holds comes back ended: nobody can vouch for it', async () => {
    const granted = await createSupportGrant(db, 'active')
    const snapshotId = await exportJih()
    await inCentre(db, JIH, (tx) => tx.supportGrant.delete({ where: { id: granted } }))

    const restoreId = await restoreJih(snapshotId)

    expect(await stateOf(granted)).toBe('revoked')
    expect(await reads()).toBe(404)
    expect(await carriedOf(restoreId)).toEqual(
      expect.arrayContaining([{ actorKind: 'system', newValues: { carried: { supportGrantsEnded: [granted] } } }]),
    )
  })

  it('nothing decided since the snapshot: the grant reads as it did, and the centre log gains nothing', async () => {
    const granted = await createSupportGrant(db, 'active')
    const before = await grantRow(granted)
    const snapshotId = await exportJih()

    const restoreId = await restoreJih(snapshotId)

    expect(await grantRow(granted)).toEqual(before)
    expect(await carriedOf(restoreId)).toEqual([])
  })
})
