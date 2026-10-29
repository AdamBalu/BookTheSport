import { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { seedIdentities } from '../../prisma/seed/identities.seed'
import { STAFF_TAG } from '../../src/staff/config'
import { keycloakAdminFake } from '../mocks/keycloak-admin.mock'
import { getAuthHeader } from '../utils/auth.utils'
import { seedTestCentres, TEST_BASE_DOMAIN } from '../utils/centre.utils'

const STAFF = `/${STAFF_TAG}`

/**
 * Review of T5: the setup e-mail's link is built from the resolved centre and PUBLIC_WEB_SCHEME / PUBLIC_WEB_PORT,
 * never from request headers. TRUST_PROXY=1 is set before `createTestApp` is imported (the config is read when
 * AppModule is first loaded; jest gives every spec file its own module registry).
 */
describe('StaffController invitation link behind a trusted proxy (TRUST_PROXY=1)', () => {
  let app: INestApplication
  const previous = process.env.TRUST_PROXY

  beforeAll(async () => {
    process.env.TRUST_PROXY = '1'
    const { createTestApp } = await import('../create-app')
    app = await createTestApp()
    await seedIdentities(await seedTestCentres(app))
  })

  beforeEach(() => {
    keycloakAdminFake.reset()
  })

  afterAll(async () => {
    await app.close()
    process.env.TRUST_PROXY = previous
  })

  it('links to the centre X-Forwarded-Host resolved to, with the configured scheme and port, not the header values', async () => {
    const res = await request(app.getHttpServer())
      .post(STAFF)
      .set('Host', `sever.${TEST_BASE_DOMAIN}:7777`)
      .set('X-Forwarded-Host', `jih.${TEST_BASE_DOMAIN}:6666`)
      .set('X-Forwarded-Proto', 'https')
      .set(getAuthHeader('test-centre-admin'))
      .send({
        firstName: 'Eva',
        lastName: 'Nová',
        email: 'eva.nova@example.com',
        role: 'reception',
        canRefund: false,
        canExport: false,
      })
    expect(res.status).toBe(201)
    expect(res.body.invitationSentAt).toEqual(expect.any(String))
    expect(keycloakAdminFake.setupEmails.map((mail) => mail.redirectUri)).toEqual([
      `http://jih.${TEST_BASE_DOMAIN}:8443/`,
    ])
  })
})
