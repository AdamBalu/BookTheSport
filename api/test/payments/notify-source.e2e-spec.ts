import { INestApplication } from '@nestjs/common'
import { NestExpressApplication } from '@nestjs/platform-express'
import request from 'supertest'

import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { CustomLogger, LogRecord } from '../../src/logging/logger.service'
import { COMGATE_NOTIFY_PATH } from '../../src/payments/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { FAKE_COMGATE_ACCOUNTS } from '../mocks/fake-comgate/state'
import { centreUrl, inCentre, seedTestCentres } from '../utils/centre.utils'

const JIH = CENTRE_IDS.jih
const [ACCOUNT] = FAKE_COMGATE_ACCOUNTS
const ALLOWED = '198.51.100.7'
const FOREIGN = '203.0.113.9'
const NOTE = { merchant: ACCOUNT.merchant, secret: ACCOUNT.secret, transId: 'NOTIFY-SOURCE-1', status: 'PAID' }

/**
 * Who may reach the route (payments design §5.2 step 1, §11.1). The list holds no loopback, so the test's own connection
 * is a foreign source, and the config is read when AppModule is first loaded, so the variables are set before
 * `createTestApp` is imported (jest gives every spec file its own module registry and process.env).
 */
describe('POST /payments/comgate/notify: the source address', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  const previous = { ips: process.env.COMGATE_NOTIFY_IPS, proxy: process.env.TRUST_PROXY }

  const push = (forwardedFor?: string) => {
    const call = request(app.getHttpServer()).post(centreUrl('jih', `/${COMGATE_NOTIFY_PATH}`))
    return (forwardedFor === undefined ? call : call.set('X-Forwarded-For', forwardedFor)).send(NOTE)
  }
  const events = () => inCentre(db, JIH, (tx) => tx.paymentGatewayEvent.findMany({ select: { sourceIp: true } }))
  /** `TRUST_PROXY=1`, one ingress in front; Express reads the setting per request. */
  const behindIngress = () => {
    ;(app as NestExpressApplication).set('trust proxy', 1)
  }

  beforeAll(async () => {
    process.env.COMGATE_NOTIFY_IPS = '198.51.100.0/24'
    process.env.TRUST_PROXY = '0'
    const { createTestApp } = await import('../create-app')
    app = await createTestApp()
    db = await seedTestCentres(app)
  })

  afterEach(() => {
    jest.restoreAllMocks()
    ;(app as NestExpressApplication).set('trust proxy', 0)
  })

  afterAll(async () => {
    await app.close()
    process.env.COMGATE_NOTIFY_IPS = previous.ips
    process.env.TRUST_PROXY = previous.proxy
  })

  it('a foreign address: 403, empty, an id-only log, nothing written', async () => {
    const warn = jest.spyOn(app.get(CustomLogger, { strict: false }), 'warn')
    const res = await push().expect(403)
    expect(res.text).toBe('')
    expect(res.body).toEqual({})
    const refusal = warn.mock.calls.map(([record]) => record as LogRecord).find((r) => r.message.includes('address'))
    expect(refusal).toEqual({
      message: 'A notification came from an address outside the list.',
      code: 'PAYMENT_NOTIFY_SOURCE_REFUSED',
      centreId: JIH,
    })
    expect(await events()).toEqual([])
  })

  it('refuses before it reads the body: a foreign address gets no 400', async () => {
    await request(app.getHttpServer())
      .post(centreUrl('jih', `/${COMGATE_NOTIFY_PATH}`))
      .send({})
      .expect(403)
  })

  it('TRUST_PROXY=0: X-Forwarded-For naming a listed address is not believed', async () => {
    await push(ALLOWED).expect(403)
    expect(await events()).toEqual([])
  })

  describe('behind one trusted ingress', () => {
    it('a listed address spoofed in front of the real one is not believed', async () => {
      behindIngress()
      await push(`${ALLOWED}, ${FOREIGN}`).expect(403)
      await push(FOREIGN).expect(403)
      expect(await events()).toEqual([])
    })

    it('the address the ingress saw is what counts, past the source check', async () => {
      behindIngress()
      // No account in this suite: past the source check the merchant is what refuses, which the spy tells apart.
      const warn = jest.spyOn(app.get(CustomLogger, { strict: false }), 'warn')
      await push(`${FOREIGN}, ${ALLOWED}`).expect(403)
      expect(warn.mock.calls.map(([record]) => (record as LogRecord).code)).toContain(
        'PAYMENT_NOTIFY_CREDENTIALS_REFUSED',
      )
      expect(warn.mock.calls.map(([record]) => (record as LogRecord).code)).not.toContain(
        'PAYMENT_NOTIFY_SOURCE_REFUSED',
      )
    })
  })
})
