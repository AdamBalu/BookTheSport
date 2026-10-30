import { INestApplication } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import request from 'supertest'

import { seedIdentities, TEST_IDENTITIES, TestUsername } from '../../prisma/seed/identities.seed'
import { ME_TAG } from '../../src/customer/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { keycloakAdminFake } from '../mocks/keycloak-admin.mock'
import { getAuthHeader } from '../utils/auth.utils'
import { centreUrl } from '../utils/centre.utils'
import { expectSignedIn } from '../utils/security.utils'
import { createCustomerTestApp } from './customer-app'

const ME_PATH = `/${ME_TAG}`
const CUSTOMER_EMAIL = TEST_IDENTITIES['test-customer'].email
const MOVED_EMAIL = 'test-customer.moved@example.com'
const CONFLICT = {
  statusCode: 409,
  code: 'ACCOUNT_CONFLICT',
  message: 'Another account already uses this e-mail address.',
}

/**
 * Design §10 T6, the stale e-mail mirror: test-customer changed its e-mail in Keycloak and has not signed in since, so
 * its mirror still holds the old address, which test-claimer now signs in with.
 */
describe('MeController: a stale e-mail mirror (design §10 T6)', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient

  beforeAll(async () => {
    ;({ app, db } = await createCustomerTestApp())
  })

  beforeEach(async () => {
    // Free every e-mail first: the seed's upserts run one by one and would collide with a moved address.
    await db.$executeRaw`UPDATE identity_user_account SET email = keycloak_subject || '@reset.invalid'`
    await seedIdentities(db)
    keycloakAdminFake.reset()
    const txHost = app.get(TransactionHost)
    keycloakAdminFake.txProbe = () => txHost.isTransactionActive()
  })

  afterAll(async () => {
    await app.close()
  })

  const getMe = () =>
    request(app.getHttpServer())
      .get(centreUrl('jih', ME_PATH))
      .set(getAuthHeader('test-claimer', { email: CUSTOMER_EMAIL }))
  const mirrorOf = (identity: TestUsername) =>
    db.userAccount.findUniqueOrThrow({
      where: { keycloakSubject: TEST_IDENTITIES[identity].subject },
      select: { email: true, firstName: true, lastName: true },
    })
  const moveInKeycloak = (identity: TestUsername, email: string) => {
    const user = keycloakAdminFake.users.get(TEST_IDENTITIES[identity].subject)
    if (user) user.email = email
  }

  it('answers 401 without a valid token', async () => {
    await expectSignedIn(app, 'get', centreUrl('jih', ME_PATH))
  })

  it('makes no Keycloak call without a conflict', async () => {
    await request(app.getHttpServer()).get(centreUrl('jih', ME_PATH)).set(getAuthHeader('test-customer')).expect(200)
    expect(keycloakAdminFake.calls).toEqual([])
  })

  it("re-syncs the holder from Keycloak outside any transaction, then retries the caller's sync once", async () => {
    moveInKeycloak('test-customer', MOVED_EMAIL)
    const res = await getMe()
    expect(res.status).toBe(200)
    expect(res.body.account).toEqual(
      expect.objectContaining({ email: CUSTOMER_EMAIL, firstName: 'Test', lastName: 'test-claimer' }),
    )
    expect(await mirrorOf('test-customer')).toEqual({
      email: MOVED_EMAIL,
      firstName: 'Test',
      lastName: 'test-customer',
    })
    expect(await mirrorOf('test-claimer')).toEqual({
      email: CUSTOMER_EMAIL,
      firstName: 'Test',
      lastName: 'test-claimer',
    })
    expect(keycloakAdminFake.calls).toEqual([{ operation: 'GET /users/:id', txActive: false }])

    // Repaired for good: the next sign-in needs no Keycloak call.
    keycloakAdminFake.calls = []
    await getMe().expect(200)
    expect(keycloakAdminFake.calls).toEqual([])
  })

  it('answers 409 when the holder still has the e-mail in Keycloak (a genuine conflict)', async () => {
    const res = await getMe()
    expect(res.status).toBe(409)
    expect(res.body).toEqual(CONFLICT)
    expect(await mirrorOf('test-customer')).toEqual(expect.objectContaining({ email: CUSTOMER_EMAIL }))
    expect(keycloakAdminFake.calls).toEqual([{ operation: 'GET /users/:id', txActive: false }])
  })

  it("releases a holder Keycloak reports as 'User not found' to a tombstone e-mail, keeps its profiles there, and lets the caller in", async () => {
    keycloakAdminFake.users.delete(TEST_IDENTITIES['test-customer'].subject)
    const holder = await db.userAccount.findUniqueOrThrow({
      where: { keycloakSubject: TEST_IDENTITIES['test-customer'].subject },
      select: { id: true },
    })
    const holderBefore = await mirrorOf('test-customer')
    const holderProfiles = await db.customerProfile.findMany({
      where: { userAccountId: holder.id },
      select: { id: true },
      orderBy: { id: 'asc' },
    })
    const res = await getMe()
    expect(res.status).toBe(200)
    expect(res.body.account).toEqual(expect.objectContaining({ email: CUSTOMER_EMAIL, lastName: 'test-claimer' }))
    expect(res.body.profile).toBeNull()
    expect(await mirrorOf('test-customer')).toEqual({ ...holderBefore, email: `deleted+${holder.id}@invalid` })
    expect(await mirrorOf('test-claimer')).toEqual(expect.objectContaining({ email: CUSTOMER_EMAIL }))
    // Nothing moves to the new account: the deleted user's profiles stay on its released mirror.
    expect(holderProfiles).toHaveLength(2)
    expect(
      await db.customerProfile.findMany({
        where: { userAccountId: holder.id },
        select: { id: true },
        orderBy: { id: 'asc' },
      }),
    ).toEqual(holderProfiles)
    const claimer = await db.userAccount.findUniqueOrThrow({
      where: { keycloakSubject: TEST_IDENTITIES['test-claimer'].subject },
      select: { id: true },
    })
    expect(await db.customerProfile.count({ where: { userAccountId: claimer.id } })).toBe(0)
    expect(keycloakAdminFake.calls).toEqual([{ operation: 'GET /users/:id', txActive: false }])
  })

  it('answers 503 IDENTITY_UNAVAILABLE on any other Keycloak 404 (an unknown realm), and releases nothing', async () => {
    keycloakAdminFake.realmMissing = true
    const res = await getMe()
    expect(res.status).toBe(503)
    expect(res.body).toEqual({ statusCode: 503, code: 'IDENTITY_UNAVAILABLE', message: 'Service unavailable.' })
    expect(await mirrorOf('test-customer')).toEqual(expect.objectContaining({ email: CUSTOMER_EMAIL }))
    expect(await mirrorOf('test-claimer')).toEqual(
      expect.objectContaining({ email: TEST_IDENTITIES['test-claimer'].email }),
    )
    expect(keycloakAdminFake.calls).toEqual([{ operation: 'GET /users/:id', txActive: false }])
  })

  it("answers 409 when the holder's new e-mail is held by yet another stale mirror (one repair, never a chain)", async () => {
    moveInKeycloak('test-customer', TEST_IDENTITIES['test-reception'].email)
    const res = await getMe()
    expect(res.status).toBe(409)
    expect(res.body).toEqual(CONFLICT)
    expect(await mirrorOf('test-customer')).toEqual(expect.objectContaining({ email: CUSTOMER_EMAIL }))
    expect(await mirrorOf('test-reception')).toEqual(
      expect.objectContaining({ email: TEST_IDENTITIES['test-reception'].email }),
    )
    expect(await mirrorOf('test-claimer')).toEqual(
      expect.objectContaining({ email: TEST_IDENTITIES['test-claimer'].email }),
    )
  })

  it('answers 503 IDENTITY_UNAVAILABLE when Keycloak cannot be reached for the repair', async () => {
    moveInKeycloak('test-customer', MOVED_EMAIL)
    keycloakAdminFake.down = true
    const res = await getMe()
    expect(res.status).toBe(503)
    expect(res.body).toEqual({ statusCode: 503, code: 'IDENTITY_UNAVAILABLE', message: 'Service unavailable.' })
    expect(await mirrorOf('test-customer')).toEqual(expect.objectContaining({ email: CUSTOMER_EMAIL }))
  })
})
