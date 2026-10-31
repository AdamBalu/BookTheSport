import { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { TEST_IDENTITIES } from '../../prisma/seed/identities.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { StaffRoleEnum } from '../../src/auth/authorization/staff-role.enum'
import { CUSTOMERS_TAG, WALK_IN_PATH } from '../../src/customer/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { getAuthHeader } from '../utils/auth.utils'
import { centreUrl, inCentre } from '../utils/centre.utils'
import { expectStaffProtected } from '../utils/security.utils'
import { createCustomerTestApp } from './customer-app'

const WALK_IN = `/${CUSTOMERS_TAG}/${WALK_IN_PATH}`

describe('WalkInController', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient

  beforeAll(async () => {
    ;({ app, db } = await createCustomerTestApp())
  })

  afterAll(async () => {
    await app.close()
  })

  const api = () => request(app.getHttpServer())
  const jih = centreUrl('jih', WALK_IN)

  describe(`[POST] ${WALK_IN}`, () => {
    it('has the staff security matrix (customer and platform admin 404, no 2FA 403)', async () => {
      await expectStaffProtected(app, 'post', jih, { minRole: StaffRoleEnum.RECEPTION })
    })

    it('answers reception of another centre like a route that does not exist', async () => {
      const res = await api()
        .post(centreUrl('sever', WALK_IN))
        .set(getAuthHeader('test-reception'))
        .send({ firstName: 'Eva', lastName: 'Malá', phone: '905 111 222' })
      expect(res.status).toBe(404)
      expect(res.body.code).toBe('NOT_FOUND')
    })

    it('creates a desk profile without account or e-mail, attributed to the reception account', async () => {
      const res = await api()
        .post(jih)
        .set(getAuthHeader('test-reception'))
        .send({ firstName: 'Eva', lastName: 'Malá', phone: '777 999 888' })
      expect(res.status).toBe(201)
      expect(res.body).toEqual({
        id: expect.any(String),
        customerNumber: expect.stringMatching(/^\d{6,}$/),
        firstName: 'Eva',
        lastName: 'Malá',
        phone: '+420777999888',
        email: null,
      })
      const reception = await db.userAccount.findUniqueOrThrow({
        where: { keycloakSubject: TEST_IDENTITIES['test-reception'].subject },
      })
      const profile = await db.customerProfile.findUniqueOrThrow({
        where: { id: res.body.id },
        include: { people: true },
      })
      expect(profile).toEqual(
        expect.objectContaining({
          userAccountId: null,
          phoneRaw: '777 999 888',
          language: 'cs',
          updatedBy: reception.id,
          people: [expect.objectContaining({ relation: 'self', firstName: 'Eva', lastName: 'Malá' })],
        }),
      )
    })

    it('writes an audit entry with ids only, in the same transaction as the profile', async () => {
      const res = await api()
        .post(jih)
        .set(getAuthHeader('test-reception'))
        .send({ firstName: 'Vít', lastName: 'Audit', phone: '777 999 222', email: 'vit.audit@example.com' })
      expect(res.status).toBe(201)
      const reception = await db.userAccount.findUniqueOrThrow({
        where: { keycloakSubject: TEST_IDENTITIES['test-reception'].subject },
      })
      const entries = await inCentre(db, CENTRE_IDS.jih, (tx) =>
        tx.auditLogEntry.findMany({
          where: { entityType: 'CustomerProfile', entityId: res.body.id },
          select: { actorKind: true, actorAccountId: true, oldValues: true, newValues: true },
        }),
      )
      expect(entries).toEqual([
        {
          actorKind: 'staff',
          actorAccountId: reception.id,
          oldValues: null,
          newValues: { customerProfileId: res.body.id, source: 'walk_in' },
        },
      ])
    })

    it('writes no entry for a refused walk-in', async () => {
      const count = () => inCentre(db, CENTRE_IDS.jih, (tx) => tx.auditLogEntry.count())
      const before = await count()
      await api()
        .post(jih)
        .set(getAuthHeader('test-reception'))
        .send({ firstName: 'Eva', lastName: 'Malá', phone: '12' })
        .expect(400)
      expect(await count()).toBe(before)
    })

    it('lets a centre admin create one with a normalised e-mail', async () => {
      const res = await api()
        .post(jih)
        .set(getAuthHeader('test-centre-admin'))
        .send({ firstName: 'Ota', lastName: 'Veselý', phone: '+421 905 333 444', email: 'Ota.Vesely@Example.com' })
      expect(res.status).toBe(201)
      expect(res.body).toEqual(expect.objectContaining({ phone: '+421905333444', email: 'ota.vesely@example.com' }))
    })

    it('answers 409 EMAIL_TAKEN for an e-mail a profile here already has, in any case', async () => {
      const res = await api()
        .post(jih)
        .set(getAuthHeader('test-reception'))
        .send({ firstName: 'Klára', lastName: 'Dvořáková', phone: '603 000 000', email: 'TEST-CLAIMER@example.com' })
      expect(res.status).toBe(409)
      expect(res.body).toEqual({
        statusCode: 409,
        code: 'EMAIL_TAKEN',
        message: 'A customer with this e-mail already exists here.',
      })
    })

    it('takes an e-mail that only a merged profile holds (customers §7.1), and is never cached', async () => {
      const email = 'merged-walk-in@example.com'
      await db.customerProfile.create({
        data: {
          centreId: CENTRE_IDS.jih,
          emailNormalized: email,
          language: 'cs',
          mergedIntoId: PEOPLE_IDS.walkIn,
          mergedAt: new Date('2026-10-30T09:00:00Z'),
        },
      })
      const res = await api()
        .post(jih)
        .set(getAuthHeader('test-reception'))
        .send({ firstName: 'Iva', lastName: 'Nová', phone: '777 999 111', email })
      expect(res.status).toBe(201)
      expect(res.headers['cache-control']).toBe('no-store')
      expect(res.body).toEqual(expect.objectContaining({ email, phone: '+420777999111' }))
      const again = await api()
        .post(jih)
        .set(getAuthHeader('test-reception'))
        .send({ firstName: 'Iva', lastName: 'Nová', phone: '777 999 111', email })
      expect(again.status).toBe(409)
      expect(again.headers['cache-control']).toBe('no-store')
      expect(again.body.code).toBe('EMAIL_TAKEN')
    })

    it('answers 400 INVALID_PHONE', async () => {
      const res = await api()
        .post(jih)
        .set(getAuthHeader('test-reception'))
        .send({ firstName: 'Eva', lastName: 'Malá', phone: '12' })
      expect(res.status).toBe(400)
      expect(res.body.code).toBe('INVALID_PHONE')
    })

    it('rejects an empty body and unknown properties with every validation message', async () => {
      const empty = await api().post(jih).set(getAuthHeader('test-reception')).send({})
      expect(empty.status).toBe(400)
      expect(empty.body.details).toEqual([
        'phone must be longer than or equal to 1 characters',
        'phone must be a string',
        'firstName must be longer than or equal to 1 characters',
        'firstName must be a string',
        'lastName must be longer than or equal to 1 characters',
        'lastName must be a string',
      ])
      const extra = await api()
        .post(jih)
        .set(getAuthHeader('test-reception'))
        .send({ firstName: 'Eva', lastName: 'Malá', phone: '777 999 000', email: 'not-an-email', userAccountId: 'x' })
      expect(extra.body.details).toEqual(['property userAccountId should not exist', 'email must be an email'])
      const mailto = await api()
        .post(jih)
        .set(getAuthHeader('test-reception'))
        .send({ firstName: 'Eva', lastName: 'Malá', phone: '777 999 000', email: 'x?bcc=someone&subject=Hi@evil.cz' })
        .expect(400)
      expect(mailto.body.details).toEqual([
        'email may use only letters, digits, dots, hyphens, underscores and plus signs before the @.',
      ])
    })
  })
})
