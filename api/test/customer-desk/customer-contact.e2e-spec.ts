import { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { PersonRelation } from '../../generated/prisma'
import { TestUsername } from '../../prisma/seed/identities.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { StaffRoleEnum } from '../../src/auth/authorization/staff-role.enum'
import { CONTACT_PATH } from '../../src/customer-desk/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { accountIdOf, getAuthHeader } from '../utils/auth.utils'
import { invalid } from '../utils/catalogue-items.utils'
import { inCentre, OwnerTx } from '../utils/centre.utils'
import { expectForeignCentre404, expectStaffProtected } from '../utils/security.utils'
import { createCardTestApp, deskProfile, JIH } from './card-fixtures'
import { customerUrl, deskAudit } from './desk-fixtures'

const EVA = PEOPLE_IDS.evaSvobodova
const EVA_PHONE = '+420605987654'
const ACCOUNT = PEOPLE_IDS.jihCustomer
const ACCOUNT_EMAIL = 'test-customer@example.com'
const contactUrl = (id: string) => customerUrl(CONTACT_PATH, id)
const error = (statusCode: number, code: string, message: string) => ({ statusCode, code, message })
const EMAIL_TAKEN = error(409, 'EMAIL_TAKEN', 'A customer with this e-mail already exists here.')

/**
 * Customers T5 (design §2.7, architect's call 17; CUS-3): reception edits a desk profile's name, phone and e-mail and an
 * account profile's phone only. An omitted field stays, `null` clears; e-mail is unique among live profiles. Audited by
 * changed field names, never values (ADR draft E).
 */
describe('CustomerContactController', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let reception: string
  let merged: string

  const onJih = <T>(fn: (tx: OwnerTx) => Promise<T>): Promise<T> => inCentre(db, JIH, fn)
  const patch = (id: string, body: object, username: TestUsername = 'test-reception') =>
    request(app.getHttpServer()).patch(contactUrl(id)).set(getAuthHeader(username)).send(body)
  const stored = (id: string) =>
    onJih(async (tx) => {
      const profile = await tx.customerProfile.findUniqueOrThrow({
        where: { id },
        select: { phoneE164: true, phoneRaw: true, emailNormalized: true, updatedBy: true },
      })
      const self = await tx.person.findFirstOrThrow({
        where: { customerProfileId: id, relation: PersonRelation.self },
        select: { firstName: true, lastName: true },
      })
      return { ...profile, ...self }
    })

  beforeAll(async () => {
    ;({ app, db } = await createCardTestApp())
    reception = await accountIdOf(db, 'test-reception')
    await onJih(async (tx) => {
      merged = await deskProfile(tx, { firstName: 'Eva', lastName: 'Svobodová', phoneE164: null })
      await tx.customerProfile.update({
        where: { id: merged },
        data: { mergedIntoId: EVA, mergedAt: new Date(), emailNormalized: 'eva.stara@example.cz' },
      })
    })
  })

  afterEach(async () => {
    await onJih(async (tx) => {
      await tx.customerProfile.update({
        where: { id: EVA },
        data: { phoneE164: EVA_PHONE, phoneRaw: '605 987 654', emailNormalized: null },
      })
      await tx.person.updateMany({
        where: { customerProfileId: EVA, relation: PersonRelation.self },
        data: { firstName: 'Eva', lastName: 'Svobodová' },
      })
      await tx.auditLogEntry.deleteMany()
    })
  })

  afterAll(async () => {
    await app.close()
  })

  describe(`[PATCH] ${CONTACT_PATH}`, () => {
    it('has the staff security matrix', async () => {
      await expectStaffProtected(app, 'patch', contactUrl(EVA), { minRole: StaffRoleEnum.RECEPTION })
    })

    it("answers another centre's customer and an unknown id with 404", async () => {
      await expectForeignCentre404(app, 'patch', contactUrl(PEOPLE_IDS.severCustomer), { phone: '603111222' })
      await expectForeignCentre404(app, 'patch', contactUrl('00000000-0000-4000-8000-000000000000'), {
        phone: '603111222',
      })
    })

    it('edits a desk profile: name, phone and e-mail, audited by field names only', async () => {
      const res = await patch(EVA, {
        firstName: '  Eva ',
        lastName: 'Svobodová-Malá',
        phone: '+420 603 111 222',
        email: 'Eva.Svobodova@Example.cz',
      })
      expect({ status: res.status, body: res.body }).toEqual({
        status: 200,
        body: {
          id: EVA,
          firstName: 'Eva',
          lastName: 'Svobodová-Malá',
          phoneE164: '+420603111222',
          email: 'eva.svobodova@example.cz',
        },
      })
      expect(res.headers['cache-control']).toBe('no-store')
      expect(await stored(EVA)).toEqual({
        firstName: 'Eva',
        lastName: 'Svobodová-Malá',
        phoneE164: '+420603111222',
        phoneRaw: '+420 603 111 222',
        emailNormalized: 'eva.svobodova@example.cz',
        updatedBy: reception,
      })
      // The first name was the same after trimming: not changed.
      expect(await deskAudit(db, 'CustomerProfile')).toEqual([
        {
          actorAccountId: reception,
          entityId: EVA,
          oldValues: { changedFields: null },
          newValues: { changedFields: ['lastName', 'phone', 'email'] },
        },
      ])
    })

    it('leaves omitted fields and clears the phone and e-mail with null', async () => {
      await patch(EVA, { email: 'eva@example.cz' }).expect(200)
      const res = await patch(EVA, { phone: null, email: null })
      expect(res.body).toEqual({ id: EVA, firstName: 'Eva', lastName: 'Svobodová', phoneE164: null, email: null })
      expect(await stored(EVA)).toMatchObject({ phoneE164: null, phoneRaw: null, emailNormalized: null })
      expect((await deskAudit(db, 'CustomerProfile')).map((entry) => entry.newValues)).toEqual([
        { changedFields: ['email'] },
        { changedFields: ['phone', 'email'] },
      ])
    })

    it('writes nothing for a request that changes nothing', async () => {
      const res = await patch(EVA, { firstName: 'Eva', phone: '605 987 654' })
      expect({ status: res.status, phoneE164: res.body.phoneE164 }).toEqual({ status: 200, phoneE164: EVA_PHONE })
      expect(await deskAudit(db, 'CustomerProfile')).toEqual([])
    })

    it('edits only the phone of an account profile (409 CUSTOMER_FIELD_OWNED_BY_ACCOUNT for name or e-mail)', async () => {
      for (const body of [{ firstName: 'Jana' }, { lastName: 'Nová' }, { email: 'jana@example.cz' }, { email: null }]) {
        const res = await patch(ACCOUNT, { phone: '603111222', ...body })
        expect({ body, status: res.status, error: res.body }).toEqual({
          body,
          status: 409,
          error: error(
            409,
            'CUSTOMER_FIELD_OWNED_BY_ACCOUNT',
            'The customer changes their name and e-mail in their own account.',
          ),
        })
      }
      const res = await patch(ACCOUNT, { phone: '603 111 223' })
      expect(res.body).toEqual({
        id: ACCOUNT,
        firstName: expect.any(String),
        lastName: expect.any(String),
        phoneE164: '+420603111223',
        email: ACCOUNT_EMAIL,
      })
      await onJih((tx) =>
        tx.customerProfile.update({
          where: { id: ACCOUNT },
          data: { phoneE164: '+420604123456', phoneRaw: '+420 604 123 456' },
        }),
      )
    })

    it("refuses another live profile's e-mail (409 EMAIL_TAKEN) and takes a merged one's", async () => {
      const taken = await patch(EVA, { email: ACCOUNT_EMAIL.toUpperCase() })
      expect({ status: taken.status, body: taken.body }).toEqual({ status: 409, body: EMAIL_TAKEN })
      const freed = await patch(EVA, { email: 'eva.stara@example.cz' })
      expect({ status: freed.status, email: freed.body.email }).toEqual({ status: 200, email: 'eva.stara@example.cz' })
    })

    it('answers 400 INVALID_PHONE for a phone that is not a number', async () => {
      const res = await patch(EVA, { phone: '12' })
      expect({ status: res.status, body: res.body }).toEqual({
        status: 400,
        body: error(400, 'INVALID_PHONE', 'The phone number is not valid.'),
      })
    })

    it('refuses an empty body, invalid values and the fields the desk does not set', async () => {
      const empty = await patch(EVA, {})
      expect({ status: empty.status, body: empty.body }).toEqual({
        status: 400,
        body: error(400, 'VALIDATION_FAILED', 'Change at least one field.'),
      })
      const bad = await patch(EVA, { firstName: '', lastName: null, phone: 5, email: 'eva' })
      expect({ status: bad.status, body: bad.body }).toEqual({
        status: 400,
        body: invalid([
          'firstName must be longer than or equal to 1 characters',
          'lastName must be a string',
          'lastName must be longer than or equal to 1 characters',
          'phone must be string or null, string must have at least 1 and at most 32 characters.',
          'email must be an email',
        ]),
      })
      const extra = await patch(EVA, {
        phone: '603111222',
        mergedIntoId: EVA,
        blockedAt: '2026-11-04T09:00:00.000Z',
        blockedByStaffId: EVA,
        userAccountId: EVA,
        customerNumber: '1',
        emailNormalized: 'x@example.cz',
        phoneE164: '+420603111222',
        trustedPayLater: true,
      })
      expect(extra.body).toEqual(
        invalid([
          'property mergedIntoId should not exist',
          'property blockedAt should not exist',
          'property blockedByStaffId should not exist',
          'property userAccountId should not exist',
          'property customerNumber should not exist',
          'property emailNormalized should not exist',
          'property phoneE164 should not exist',
          'property trustedPayLater should not exist',
        ]),
      )
    })

    it('answers a merged profile with 409 CUSTOMER_MERGED and the survivor', async () => {
      const res = await patch(merged, { phone: '603111222' })
      expect({ status: res.status, code: res.body.code, details: res.body.details }).toEqual({
        status: 409,
        code: 'CUSTOMER_MERGED',
        details: [EVA],
      })
    })
  })
})
