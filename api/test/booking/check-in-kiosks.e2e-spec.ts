import { INestApplication } from '@nestjs/common'
import { createHash } from 'node:crypto'
import request from 'supertest'

import { CheckInMode } from '../../generated/prisma'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { seedIdentities, TestUsername } from '../../prisma/seed/identities.seed'
import { StaffRoleEnum } from '../../src/auth/authorization/staff-role.enum'
import { KIOSK_PARAM, KIOSKS_PATH, RECEPTION_PATH } from '../../src/booking/config'
import { CustomLogger } from '../../src/logging/logger.service'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { createTestApp } from '../create-app'
import { getAuthHeader, platformAdminToken } from '../utils/auth.utils'
import { invalid, UNKNOWN_ID } from '../utils/catalogue-items.utils'
import { centreUrl, inCentre, seedTestCentres } from '../utils/centre.utils'
import { expectForeignCentre404, expectStaffProtected } from '../utils/security.utils'
import { accountIdOf, jihAuditEntries } from '../utils/site.utils'
import { createSupportGrant, deleteSupportGrants } from '../utils/support.utils'

const JIH = CENTRE_IDS.jih
const SEVER = CENTRE_IDS.sever
const KIOSKS = `/${RECEPTION_PATH}/${KIOSKS_PATH}`
const jihKiosks = centreUrl('jih', KIOSKS)
const jihKiosk = (id: string) => centreUrl('jih', `${KIOSKS}/${id}`)
const TOKEN_SHAPE = /^[A-Za-z0-9_-]{43}$/
const conflict = (code: string, message: string) => ({ statusCode: 409, code, message })

/** Check-in design §5.5, §11 T3, §11.1: pairing and revoking entrance tablets; the token's life is asserted on rows. */
describe('KiosksController', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let adminAccountId: string
  let receptionAccountId: string
  let receptionStaffId: string

  const setSettings = (checkInMode: CheckInMode, selfCheckInEnabled: boolean) =>
    inCentre(db, JIH, (tx) =>
      tx.centreSettings.update({ where: { centreId: JIH }, data: { checkInMode, selfCheckInEnabled } }),
    )

  const pair = (identity: TestUsername = 'test-reception') =>
    request(app.getHttpServer()).post(jihKiosks).set(getAuthHeader(identity))

  const revoke = (id: string, identity: TestUsername = 'test-centre-admin') =>
    request(app.getHttpServer()).delete(jihKiosk(id)).set(getAuthHeader(identity))

  const rows = () => inCentre(db, JIH, (tx) => tx.checkInKiosk.findMany({ orderBy: { id: 'asc' } }))

  const auditEntries = async () =>
    (await jihAuditEntries(db)).map(({ actorAccountId, actorKind, entityType, entityId, oldValues, newValues }) => ({
      actorAccountId,
      actorKind,
      entityType,
      entityId,
      oldValues,
      newValues,
    }))

  beforeAll(async () => {
    app = await createTestApp()
    db = await seedTestCentres(app)
    await seedIdentities(db)
    adminAccountId = await accountIdOf(db, 'test-centre-admin')
    receptionAccountId = await accountIdOf(db, 'test-reception')
    const member = await inCentre(db, JIH, (tx) =>
      tx.staffMember.findFirstOrThrow({
        where: { centreId: JIH, userAccountId: receptionAccountId },
        select: { id: true },
      }),
    )
    receptionStaffId = member.id
  })

  beforeEach(async () => {
    await inCentre(db, JIH, async (tx) => {
      await tx.checkInKiosk.deleteMany({ where: { centreId: JIH } })
      await tx.auditLogEntry.deleteMany({ where: { centreId: JIH } })
    })
    await setSettings(CheckInMode.when_needed, true)
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  afterAll(async () => {
    await app.close()
  })

  describe(`[POST] ${KIOSKS}`, () => {
    it('pairs a kiosk: the token once, only its hash stored, audited without either', async () => {
      const res = await pair().expect(201)
      expect(res.headers['cache-control']).toBe('no-store')
      expect(res.body).toEqual({
        kiosk: {
          id: expect.any(String),
          createdAt: expect.any(String),
          createdByName: expect.any(String),
          lastUsedAt: null,
        },
        token: expect.stringMatching(TOKEN_SHAPE),
      })
      const { token } = res.body as { token: string; kiosk: { id: string } }
      const stored = await rows()
      expect(stored).toEqual([
        expect.objectContaining({
          id: res.body.kiosk.id,
          centreId: JIH,
          tokenHash: createHash('sha256').update(token).digest('hex'),
          createdByStaffId: receptionStaffId,
          updatedBy: receptionAccountId,
          lastUsedAt: null,
          revokedAt: null,
        }),
      ])
      expect(JSON.stringify(stored)).not.toContain(token)
      expect(await auditEntries()).toEqual([
        {
          actorAccountId: receptionAccountId,
          actorKind: 'staff',
          entityType: 'CheckInKiosk',
          entityId: res.body.kiosk.id,
          oldValues: null,
          newValues: { createdByStaffId: receptionStaffId },
        },
      ])
      const audit = JSON.stringify(await jihAuditEntries(db))
      expect(audit).not.toContain(token)
      expect(audit).not.toContain(stored[0]?.tokenHash)
    })

    it('never answers the token again: the rules list the kiosk without it, newest first', async () => {
      const first = await pair().expect(201)
      const second = await pair('test-centre-admin').expect(201)
      expect(second.body.token).not.toBe(first.body.token)
      const res = await request(app.getHttpServer())
        .get(centreUrl('jih', '/booking/rules'))
        .set(getAuthHeader('test-reception'))
        .expect(200)
      expect(res.body.checkIn.kiosks).toEqual([second.body.kiosk, first.body.kiosk])
      expect(JSON.stringify(res.body)).not.toContain(first.body.token)
      expect(JSON.stringify(res.body)).not.toContain(second.body.token)
    })

    it('writes the token to no log', async () => {
      const logger = app.get(CustomLogger)
      const log = jest.spyOn(logger, 'log')
      const res = await pair().expect(201)
      expect(log).toHaveBeenCalled()
      expect(JSON.stringify(log.mock.calls)).not.toContain(res.body.token)
    })

    it('409 SELF_CHECK_IN_OFF with the toggle off or the mode off; nothing is written', async () => {
      const off = conflict('SELF_CHECK_IN_OFF', 'Self check-in is turned off.')
      await setSettings(CheckInMode.when_needed, false)
      expect((await pair().expect(409)).body).toEqual(off)
      await setSettings(CheckInMode.off, false)
      expect((await pair().expect(409)).body).toEqual(off)
      expect(await rows()).toEqual([])
      expect(await auditEntries()).toEqual([])
    })

    it('409 KIOSK_LIMIT_REACHED on the 11th live kiosk; revoking one makes room', async () => {
      const paired: string[] = []
      for (let n = 0; n < 10; n += 1) paired.push((await pair().expect(201)).body.kiosk.id)
      const res = await pair().expect(409)
      expect(res.body).toEqual(conflict('KIOSK_LIMIT_REACHED', 'A centre can have at most 10 paired tablets.'))
      expect(await rows()).toHaveLength(10)
      await revoke(paired[0] ?? '').expect(204)
      await pair().expect(201)
      expect(await rows()).toHaveLength(11)
    })

    it('400 on any property: the client never chooses a token', async () => {
      for (const property of ['token', 'tokenHash']) {
        const res = await pair()
          .send({ [property]: 'a'.repeat(64) })
          .expect(400)
        expect(res.body).toEqual(invalid([`property ${property} should not exist`]))
      }
      expect(await rows()).toEqual([])
    })

    it('is staff-only, reception and up (no otp 403, customers and other centres 404)', async () => {
      await expectStaffProtected(app, 'post', jihKiosks, { minRole: StaffRoleEnum.RECEPTION })
      const foreign = await pair('test-sever-reception').expect(404)
      expect(foreign.body.code).toBe('NOT_FOUND')
      expect(await rows()).toEqual([])
    })

    it('takes no kiosk token: a paired tablet cannot pair another', async () => {
      const { token } = (await pair().expect(201)).body as { token: string }
      const server = app.getHttpServer()
      await request(server).post(jihKiosks).set({ 'X-Kiosk-Token': token }).expect(401)
      await request(server)
        .post(jihKiosks)
        .set({ Authorization: `Bearer ${token}` })
        .expect(401)
      expect(await rows()).toHaveLength(1)
    })

    it('is closed to a support reader: an active grant answers the unknown-route 404 (XC-20)', async () => {
      await createSupportGrant(db, 'active')
      try {
        const res = await request(app.getHttpServer()).post(jihKiosks).set(platformAdminToken()).expect(404)
        expect(res.body.code).toBe('NOT_FOUND')
      } finally {
        await deleteSupportGrants(db)
      }
    })
  })

  describe(`[DELETE] ${KIOSKS}/:${KIOSK_PARAM}`, () => {
    let kioskId: string

    beforeEach(async () => {
      kioskId = (await pair().expect(201)).body.kiosk.id
      await inCentre(db, JIH, (tx) => tx.auditLogEntry.deleteMany({ where: { centreId: JIH } }))
    })

    it('revokes for reception 403, then for the admin 204 twice: one write, one audit entry, the row kept', async () => {
      const reception = await revoke(kioskId, 'test-reception').expect(403)
      expect(reception.body.code).toBe('FORBIDDEN')
      expect((await rows())[0]?.revokedAt).toBeNull()
      const res = await revoke(kioskId).expect(204)
      expect(res.body).toEqual({})
      expect(res.headers['cache-control']).toBe('no-store')
      const [revoked] = await rows()
      expect(revoked?.revokedAt).toBeInstanceOf(Date)
      expect(revoked?.updatedBy).toBe(adminAccountId)
      await revoke(kioskId).expect(204)
      const [again] = await rows()
      expect(again?.revokedAt).toEqual(revoked?.revokedAt)
      expect(await auditEntries()).toEqual([
        {
          actorAccountId: adminAccountId,
          actorKind: 'staff',
          entityType: 'CheckInKiosk',
          entityId: kioskId,
          oldValues: { revokedAt: null },
          newValues: { revokedAt: revoked?.revokedAt?.toISOString() },
        },
      ])
    })

    it('leaves the rules list once revoked', async () => {
      await revoke(kioskId).expect(204)
      const res = await request(app.getHttpServer())
        .get(centreUrl('jih', '/booking/rules'))
        .set(getAuthHeader('test-reception'))
        .expect(200)
      expect(res.body.checkIn.kiosks).toEqual([])
    })

    it('404 for an unknown id and a kiosk of another centre (XC-3); 400 for a malformed id', async () => {
      const severStaff = await inCentre(db, SEVER, (tx) =>
        tx.staffMember.findFirstOrThrow({ where: { centreId: SEVER }, select: { id: true } }),
      )
      const foreign = await inCentre(db, SEVER, (tx) =>
        tx.checkInKiosk.create({
          data: { centreId: SEVER, tokenHash: 'b'.repeat(64), createdByStaffId: severStaff.id },
        }),
      )
      try {
        await expectForeignCentre404(app, 'delete', jihKiosk(foreign.id))
        await expectForeignCentre404(app, 'delete', jihKiosk(UNKNOWN_ID))
        const stored = await inCentre(db, SEVER, (tx) =>
          tx.checkInKiosk.findUniqueOrThrow({ where: { id: foreign.id } }),
        )
        expect(stored.revokedAt).toBeNull()
      } finally {
        await inCentre(db, SEVER, (tx) => tx.checkInKiosk.delete({ where: { id: foreign.id } }))
      }
      const malformed = await revoke('not-a-uuid').expect(400)
      expect(malformed.body.code).toBe('VALIDATION_FAILED')
    })

    it('is the centre admin’s (no otp 403, customers 404, reception 403, other centres 404)', async () => {
      await expectStaffProtected(app, 'delete', jihKiosk(kioskId), { minRole: StaffRoleEnum.CENTRE_ADMIN })
      const foreign = await revoke(kioskId, 'test-sever-admin').expect(404)
      expect(foreign.body.code).toBe('NOT_FOUND')
      expect((await rows())[0]?.revokedAt).toBeNull()
    })
  })
})
