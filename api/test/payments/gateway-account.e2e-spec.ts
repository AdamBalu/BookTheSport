import { INestApplication } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import request from 'supertest'

import { PaymentProvider } from '../../generated/prisma'
import { seedDefaultNumberSeries } from '../../prisma/seed/billing.seed'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { seedIdentities } from '../../prisma/seed/identities.seed'
import { StaffRoleEnum } from '../../src/auth/authorization/staff-role.enum'
import { AppConfigService } from '../../src/config/app-config.service'
import { CustomLogger } from '../../src/logging/logger.service'
import { GATEWAY_MODE_PATH, GATEWAY_TEST_PATH, PAYMENT_GATEWAY_PATH } from '../../src/payments/config'
import { PAYMENT_GATEWAYS, PaymentGateway, PaymentGateways } from '../../src/payments/gateway/payment-gateway.port'
import { GatewayCredentialsService } from '../../src/payments/gateway-account/gateway-credentials.service'
import { GatewaySecretCipher, SecretOwner } from '../../src/payments/gateway-account/gateway-secret.cipher'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { TenantDb } from '../../src/tenancy/tenant-db.service'
import { createTestApp } from '../create-app'
import { comgateFake } from '../mocks/fake-comgate/comgate.mock'
import { FAKE_COMGATE_ACCOUNTS } from '../mocks/fake-comgate/state'
import { accountIdOf, getAuthHeader, platformAdminToken } from '../utils/auth.utils'
import { centreUrl, inCentre, seedTestCentres } from '../utils/centre.utils'
import { expectStaffProtected } from '../utils/security.utils'
import { createSupportGrant, deleteSupportGrants } from '../utils/support.utils'

const JIH = CENTRE_IDS.jih
const SEVER = CENTRE_IDS.sever
const GATEWAY = `/${PAYMENT_GATEWAY_PATH}`
const MODE = `${GATEWAY}/${GATEWAY_MODE_PATH}`
const TEST = `${GATEWAY}/${GATEWAY_TEST_PATH}`
const [ONE, TWO] = FAKE_COMGATE_ACCOUNTS
const ROTATED_SECRET = 'fake-rotated-secret-not-real'
const WRONG_SECRET = 'fake-wrong-secret-not-real'

const SETUP = {
  notifyUrl: 'http://jih.bookthesport.test/api/payments/comgate/notify',
  serverIps: ['203.0.113.10'],
  liveAllowed: false,
}
const MASK_ONE = '•••• nt-1'
const MASK_TWO = '•••• nt-2'

describe('PaymentGatewayController', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let adminAccountId: string

  beforeAll(async () => {
    app = await createTestApp()
    db = await seedTestCentres(app)
    await seedIdentities(db)
    await seedDefaultNumberSeries(db)
    adminAccountId = await accountIdOf(db, 'test-centre-admin')
  })

  beforeEach(async () => {
    comgateFake.reset()
    for (const centreId of [JIH, SEVER]) {
      await inCentre(db, centreId, async (tx) => {
        await tx.paymentGatewayAccount.deleteMany({ where: { centreId } })
        await tx.auditLogEntry.deleteMany({ where: { centreId, entityType: 'PaymentGatewayAccount' } })
      })
    }
    await completeCompany(JIH)
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  afterAll(async () => {
    await app.close()
  })

  const completeCompany = (centreId: string) =>
    inCentre(db, centreId, async (tx) => {
      const fields = {
        legalName: 'Sportcentrum s.r.o.',
        ico: '87654321',
        addressLines: ['Hlavní 1'],
        country: 'CZ' as const,
      }
      await tx.centreCompany.upsert({
        where: { centreId },
        create: { centreId, ...fields },
        update: fields,
      })
    })
  const gateway = (): PaymentGateway => {
    const bound = app.get<PaymentGateways>(PAYMENT_GATEWAYS, { strict: false }).comgate
    if (!bound) throw new Error('Comgate is bound in the payments module.')
    return bound
  }
  const admin = () => getAuthHeader('test-centre-admin')
  const server = () => app.getHttpServer()
  const getGateway = (slug = 'jih') => request(server()).get(centreUrl(slug, GATEWAY)).set(admin())
  const put = (body: object) => request(server()).put(centreUrl('jih', GATEWAY)).set(admin()).send(body)
  const connect = (account: { merchant: string; secret: string } = ONE) =>
    put({ merchantId: account.merchant, secret: account.secret }).expect(200)
  const patchMode = (testMode: unknown) =>
    request(server()).patch(centreUrl('jih', MODE)).set(admin()).send({ testMode })
  const postTest = () => request(server()).post(centreUrl('jih', TEST)).set(admin())
  const accountRows = () =>
    inCentre(db, JIH, (tx) =>
      tx.paymentGatewayAccount.findMany({ where: { centreId: JIH }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] }),
    )
  const auditEntries = () =>
    inCentre(db, JIH, (tx) =>
      tx.auditLogEntry.findMany({
        where: { centreId: JIH, entityType: 'PaymentGatewayAccount' },
        orderBy: { createdAt: 'asc' },
        select: { actorAccountId: true, entityId: true, oldValues: true, newValues: true },
      }),
    )
  const allowLive = () => {
    const config = app.get(AppConfigService)
    const { payments } = config
    jest.spyOn(config, 'payments', 'get').mockReturnValue({ ...payments, liveAllowed: true })
  }
  const asCentre = <T>(centreId: string, fn: (credentials: GatewayCredentialsService, tx: never) => Promise<T>) => {
    const credentials = app.get(GatewayCredentialsService, { strict: false })
    return app.get(TenantDb).run(centreId, (tx) => fn(credentials, tx as never))
  }

  describe('access', () => {
    it('is centre-admin only on all five routes', async () => {
      const guard = { minRole: StaffRoleEnum.CENTRE_ADMIN }
      await expectStaffProtected(app, 'get', centreUrl('jih', GATEWAY), guard)
      await expectStaffProtected(app, 'put', centreUrl('jih', GATEWAY), guard)
      await expectStaffProtected(app, 'delete', centreUrl('jih', GATEWAY), guard)
      await expectStaffProtected(app, 'patch', centreUrl('jih', MODE), guard)
      await expectStaffProtected(app, 'post', centreUrl('jih', TEST), guard)
    })

    it('stays out of a support session', async () => {
      await deleteSupportGrants(db)
      await createSupportGrant(db, 'active')
      try {
        for (const method of ['get', 'put', 'delete'] as const) {
          const res = await request(server())[method](centreUrl('jih', GATEWAY)).set(platformAdminToken())
          expect({ method, status: res.status, code: res.body.code }).toEqual({
            method,
            status: 404,
            code: 'NOT_FOUND',
          })
        }
      } finally {
        await deleteSupportGrants(db)
      }
    })

    it('answers no-store', async () => {
      const res = await getGateway().expect(200)
      expect(res.headers['cache-control']).toBe('no-store')
    })
  })

  describe('[GET] /payment-gateway', () => {
    it('gives a disconnected centre the setup facts, with no account', async () => {
      const res = await getGateway().expect(200)
      expect(res.body).toEqual({ account: null, ...SETUP })
    })

    it('shows the mask, the mode and the date, and never holds the secret or its ciphertext', async () => {
      await connect()
      const res = await getGateway().expect(200)
      expect(res.body).toEqual({
        account: {
          provider: 'comgate',
          merchantIdMasked: MASK_ONE,
          testMode: true,
          secretChangedAt: expect.any(String),
        },
        ...SETUP,
      })
      const [row] = await accountRows()
      const answer = JSON.stringify(res.body)
      expect(answer).not.toContain(ONE.secret)
      expect(answer).not.toContain(ONE.merchant)
      expect(answer).not.toContain(Buffer.from(row?.secretCiphertext ?? []).toString('base64'))
      expect(answer).not.toMatch(/ciphertext|keyRef/i)
    })

    it('stays in its own centre', async () => {
      await connect()
      const res = await getGateway('sever').expect(404)
      expect(res.body.code).toBe('NOT_FOUND')
      await asCentre(SEVER, async (credentials, tx) => {
        expect(await credentials.active(tx, PaymentProvider.comgate)).toBeNull()
      })
    })
  })

  describe('[PUT] /payment-gateway', () => {
    it('verifies, stores the secret encrypted in test mode, and audits only the mask', async () => {
      const res = await connect()
      expect(res.body.account).toMatchObject({ merchantIdMasked: MASK_ONE, testMode: true })
      expect(comgateFake.requests.map((call) => `${call.method} ${call.path}`)).toEqual(['GET /v2.0/method.json'])

      const rows = await accountRows()
      expect(rows).toHaveLength(1)
      const row = rows[0]
      expect(row).toMatchObject({
        provider: 'comgate',
        merchantId: ONE.merchant,
        keyRef: 'test-key-1',
        testMode: true,
        archivedAt: null,
        updatedBy: adminAccountId,
      })
      expect(Buffer.from(row?.secretCiphertext ?? []).toString('utf8')).not.toContain(ONE.secret)
      expect(Buffer.from(row?.secretCiphertext ?? []).includes(Buffer.from(ONE.secret))).toBe(false)

      const entries = await auditEntries()
      expect(entries).toEqual([
        {
          actorAccountId: adminAccountId,
          entityId: row?.id,
          oldValues: null,
          newValues: { merchantIdMasked: MASK_ONE, testMode: true, secretChangedAt: expect.any(String) },
        },
      ])
      expect(JSON.stringify(entries)).not.toContain(ONE.secret)
      expect(JSON.stringify(entries)).not.toContain(ONE.merchant)
    })

    it('asks the gateway with no transaction open and no row written yet', async () => {
      const txHost = app.get(TransactionHost)
      const seen: { inTransaction: boolean; rows: number }[] = []
      const realVerify = gateway().verify.bind(gateway())
      jest.spyOn(gateway(), 'verify').mockImplementation(async (credentials) => {
        seen.push({ inTransaction: txHost.isTransactionActive(), rows: (await accountRows()).length })
        return realVerify(credentials)
      })
      await connect()
      expect(seen).toEqual([{ inTransaction: false, rows: 0 }])
    })

    it('a refusal answers 400 and leaves the old keys as they are', async () => {
      await connect()
      const before = await accountRows()
      const entriesBefore = await auditEntries()

      const res = await put({ merchantId: TWO.merchant, secret: WRONG_SECRET }).expect(400)

      expect(res.body).toMatchObject({ statusCode: 400, code: 'GATEWAY_CREDENTIALS_REJECTED' })
      expect(JSON.stringify(res.body)).not.toContain(WRONG_SECRET)
      expect(await accountRows()).toEqual(before)
      expect(await auditEntries()).toEqual(entriesBefore)
    })

    it('a gateway it cannot ask answers 502, never that the keys are wrong', async () => {
      jest.spyOn(gateway(), 'verify').mockRejectedValue(new Error('Comgate verify failed (transport ECONNREFUSED).'))
      const warn = jest.spyOn(app.get(CustomLogger), 'warn')

      const res = await put({ merchantId: ONE.merchant, secret: ONE.secret }).expect(502)

      expect(res.body).toMatchObject({ statusCode: 502, code: 'GATEWAY_UNAVAILABLE' })
      expect(await accountRows()).toEqual([])
      expect(warn).toHaveBeenCalledWith(expect.objectContaining({ code: 'GATEWAY_VERIFY_FAILED' }))
      expect(JSON.stringify(warn.mock.calls)).not.toContain(ONE.secret)
    })

    it('a 5xx from the gateway is 502 too, through the real adapter', async () => {
      const verify = jest.spyOn(comgateFake, 'handle').mockReturnValue({ status: 500, body: { code: 1500 } })
      const res = await put({ merchantId: ONE.merchant, secret: ONE.secret }).expect(502)
      expect(res.body.code).toBe('GATEWAY_UNAVAILABLE')
      expect(verify).toHaveBeenCalledTimes(1)
    })

    it('an incomplete company answers 409 before the gateway is asked', async () => {
      await inCentre(db, JIH, (tx) => tx.centreCompany.deleteMany({ where: { centreId: JIH } }))
      const res = await put({ merchantId: ONE.merchant, secret: ONE.secret }).expect(409)
      expect(res.body).toMatchObject({ statusCode: 409, code: 'COMPANY_INCOMPLETE' })
      expect(comgateFake.requests).toEqual([])
      expect(await accountRows()).toEqual([])
    })

    it('replacing archives the old row, audits one change and a rotation is never an empty diff', async () => {
      await connect()
      comgateFake.setAccount(ONE.merchant, ROTATED_SECRET)
      await connect({ merchant: ONE.merchant, secret: ROTATED_SECRET })

      const rows = await accountRows()
      expect(rows.map((row) => row.archivedAt === null)).toEqual([false, true])

      const entries = await auditEntries()
      expect(entries).toHaveLength(2)
      expect(entries[1]).toEqual({
        actorAccountId: adminAccountId,
        entityId: rows[1]?.id,
        oldValues: { secretChangedAt: expect.any(String) },
        newValues: { secretChangedAt: expect.any(String) },
      })
    })

    it('whitelists its body, and never echoes a secret', async () => {
      const extra = await put({ merchantId: ONE.merchant, secret: ONE.secret, testMode: false }).expect(400)
      expect(extra.body.details).toEqual(['property testMode should not exist'])

      const empty = await put({}).expect(400)
      expect(empty.body.details).toEqual([
        'merchantId must match /^[A-Za-z0-9._-]{1,64}$/ regular expression',
        'merchantId must be a string',
        'secret must be longer than or equal to 1 characters',
        'secret must be a string',
      ])

      const badMerchant = await put({ merchantId: 'a:b|c', secret: 'fake-echo-secret' }).expect(400)
      expect(JSON.stringify(badMerchant.body)).not.toContain('fake-echo-secret')
      expect(comgateFake.requests).toEqual([])
    })
  })

  describe('GatewayCredentialsService', () => {
    it('active reads the connected row, and is null once there is none', async () => {
      await asCentre(JIH, async (credentials, tx) => {
        expect(await credentials.active(tx, PaymentProvider.comgate)).toBeNull()
      })
      await connect()
      const [row] = await accountRows()
      await asCentre(JIH, async (credentials, tx) => {
        expect(await credentials.active(tx, PaymentProvider.comgate)).toEqual({
          accountId: row?.id,
          merchantId: ONE.merchant,
          secret: ONE.secret,
          testMode: true,
        })
      })
    })

    it('P12: a same-merchant rotation resolves the old row to the new secret', async () => {
      await connect()
      comgateFake.setAccount(ONE.merchant, ROTATED_SECRET)
      await connect({ merchant: ONE.merchant, secret: ROTATED_SECRET })
      const [old, current] = await accountRows()

      await asCentre(JIH, async (credentials, tx) => {
        const pinned = await credentials.forAccount(tx, old?.id ?? '')
        expect(pinned).toEqual({ merchantId: ONE.merchant, secret: ROTATED_SECRET, testMode: true })
        expect(await credentials.forAccount(tx, current?.id ?? '')).toEqual(pinned)
      })
      // What the rotated-secret failure mode needs: the pinned row can still reach the gateway.
      await asCentre(JIH, async (credentials, tx) => {
        expect((await credentials.forAccount(tx, old?.id ?? '')).secret).not.toBe(ONE.secret)
      })
    })

    it('P12: another merchant archived row keeps its own secret', async () => {
      await connect(ONE)
      await connect(TWO)
      const [first, second] = await accountRows()
      expect(first?.archivedAt).not.toBeNull()

      await asCentre(JIH, async (credentials, tx) => {
        expect(await credentials.forAccount(tx, first?.id ?? '')).toEqual({
          merchantId: ONE.merchant,
          secret: ONE.secret,
          testMode: true,
        })
        expect(await credentials.forAccount(tx, second?.id ?? '')).toEqual({
          merchantId: TWO.merchant,
          secret: TWO.secret,
          testMode: true,
        })
      })
    })

    it('a merchant reconnected after another one uses its newest secret', async () => {
      await connect(ONE)
      await connect(TWO)
      comgateFake.setAccount(ONE.merchant, ROTATED_SECRET)
      await connect({ merchant: ONE.merchant, secret: ROTATED_SECRET })
      const [first] = await accountRows()
      await asCentre(JIH, async (credentials, tx) => {
        expect((await credentials.forAccount(tx, first?.id ?? '')).secret).toBe(ROTATED_SECRET)
      })
    })

    it('never opens another centre account', async () => {
      await connect()
      const [row] = await accountRows()
      await expect(
        asCentre(SEVER, (credentials, tx) => credentials.forAccount(tx, row?.id ?? '')),
      ).rejects.toMatchObject({ code: 'P2025' })
    })
  })

  describe('[PATCH] /payment-gateway/mode', () => {
    it('going live answers 409 while live payments are not allowed, and changes nothing', async () => {
      await connect()
      const res = await patchMode(false).expect(409)
      expect(res.body).toMatchObject({ statusCode: 409, code: 'LIVE_PAYMENTS_DISABLED' })
      expect((await accountRows())[0]?.testMode).toBe(true)
      expect(await auditEntries()).toHaveLength(1)
    })

    it('goes live once, audited, with the fact on the read', async () => {
      await connect()
      allowLive()
      const live = await patchMode(false).expect(200)
      expect(live.body).toMatchObject({ account: { testMode: false }, liveAllowed: true })
      expect((await getGateway().expect(200)).body).toMatchObject({ account: { testMode: false }, liveAllowed: true })
      expect((await accountRows())[0]?.wentLiveAt).toEqual(expect.any(Date))

      const entries = await auditEntries()
      expect(entries.map(({ oldValues, newValues }) => [oldValues, newValues]).slice(1)).toEqual([
        [
          {
            testMode: true,
            testCreditVoidedMinor: null,
            testCreditVoidedCount: null,
            testPaymentsVoidedMinor: null,
            testPaymentsVoidedCount: null,
            testHoldingsVoidedMinor: null,
            testHoldingsVoidedCount: null,
            testFutureBookingCount: null,
            testDebtCount: null,
          },
          {
            testMode: false,
            testCreditVoidedMinor: 0,
            testCreditVoidedCount: 0,
            testPaymentsVoidedMinor: 0,
            testPaymentsVoidedCount: 0,
            testHoldingsVoidedMinor: 0,
            testHoldingsVoidedCount: 0,
            testFutureBookingCount: 0,
            testDebtCount: 0,
          },
        ],
      ])
    })

    it('refuses the way back with 409 GATEWAY_WENT_LIVE, and changes and audits nothing', async () => {
      await connect()
      allowLive()
      await patchMode(false).expect(200)
      const [{ wentLiveAt } = { wentLiveAt: null }] = await accountRows()
      const before = (await auditEntries()).length

      const res = await patchMode(true).expect(409)

      expect(res.body).toMatchObject({ statusCode: 409, code: 'GATEWAY_WENT_LIVE' })
      expect(await accountRows()).toEqual([expect.objectContaining({ testMode: false, wentLiveAt })])
      expect(await auditEntries()).toHaveLength(before)
    })

    it('a repeat of live answers the same and writes nothing, and the time it went live stands', async () => {
      await connect()
      allowLive()
      await patchMode(false).expect(200)
      const [{ wentLiveAt } = { wentLiveAt: null }] = await accountRows()
      const before = (await auditEntries()).length

      const again = await patchMode(false).expect(200)

      expect(again.body).toMatchObject({ account: { testMode: false } })
      expect((await accountRows())[0]?.wentLiveAt).toEqual(wentLiveAt)
      expect(await auditEntries()).toHaveLength(before)
    })

    it('the row itself cannot read as test again: the database refuses it', async () => {
      await connect()
      allowLive()
      await patchMode(false).expect(200)
      await expect(
        inCentre(db, JIH, (tx) =>
          tx.paymentGatewayAccount.updateMany({ where: { centreId: JIH }, data: { testMode: true } }),
        ),
      ).rejects.toThrow(/payment_gateway_account_live_stays_live/)
    })

    it('the switch and its preview each get a minute: they walk all of a centre in one transaction', async () => {
      await connect()
      allowLive()
      const run = jest.spyOn(app.get(TenantDb), 'run')
      await request(server())
        .get(centreUrl('jih', `${GATEWAY}/mode/preview`))
        .set(admin())
        .expect(200)
      await patchMode(false).expect(200)
      const timed = run.mock.calls.filter(([, , options]) => options?.timeout === 60_000)
      expect(timed).toHaveLength(2)
    })

    it('saving the same mode writes nothing', async () => {
      await connect()
      await patchMode(true).expect(200)
      expect(await auditEntries()).toHaveLength(1)
    })

    it('another merchant starts in test mode on a centre that never went live', async () => {
      await connect()
      const other = await connect(TWO)
      expect(other.body.account.testMode).toBe(true)
    })

    it('a centre gone live stays live: a rotation, and another merchant', async () => {
      await connect()
      allowLive()
      await patchMode(false).expect(200)
      const [{ wentLiveAt } = { wentLiveAt: null }] = await accountRows()

      comgateFake.setAccount(ONE.merchant, ROTATED_SECRET)
      const rotated = await connect({ merchant: ONE.merchant, secret: ROTATED_SECRET })
      expect(rotated.body.account.testMode).toBe(false)

      const other = await connect(TWO)
      expect(other.body.account.testMode).toBe(false)
      expect((await accountRows()).map((row) => row.wentLiveAt)).toEqual([wentLiveAt, wentLiveAt, wentLiveAt])
      expect((await patchMode(true).expect(409)).body.code).toBe('GATEWAY_WENT_LIVE')
    })

    it('a centre gone live stays live through a disconnect and a reconnect', async () => {
      await connect()
      allowLive()
      await patchMode(false).expect(200)
      await request(server()).delete(centreUrl('jih', GATEWAY)).set(admin()).expect(204)

      const back = await connect(TWO)

      expect(back.body.account.testMode).toBe(false)
      expect((await patchMode(true).expect(409)).body.code).toBe('GATEWAY_WENT_LIVE')
    })

    it('stays live on a rotation even once the deployment no longer allows going live', async () => {
      await connect()
      allowLive()
      await patchMode(false).expect(200)
      jest.restoreAllMocks()

      comgateFake.setAccount(ONE.merchant, ROTATED_SECRET)
      const rotated = await connect({ merchant: ONE.merchant, secret: ROTATED_SECRET })
      expect(rotated.body.account.testMode).toBe(false)
    })

    it('is 404 with no account, and takes a boolean only', async () => {
      expect((await patchMode(true).expect(404)).body.code).toBe('NOT_FOUND')
      const res = await patchMode('false').expect(400)
      expect(res.body.details).toEqual(['testMode must be a boolean value'])
      const extra = await request(server())
        .patch(centreUrl('jih', MODE))
        .set(admin())
        .send({ testMode: true, merchantId: 'x' })
        .expect(400)
      expect(extra.body.details).toEqual(['property merchantId should not exist'])
    })
  })

  describe('[DELETE] /payment-gateway', () => {
    it('archives: the account is gone from reads, the setup block stays, pinned work still resolves', async () => {
      await connect()
      const [row] = await accountRows()

      await request(server()).delete(centreUrl('jih', GATEWAY)).set(admin()).expect(204)

      expect((await getGateway().expect(200)).body).toEqual({ account: null, ...SETUP })
      const [archived] = await accountRows()
      expect(archived?.archivedAt).not.toBeNull()
      expect(archived?.updatedBy).toBe(adminAccountId)
      await asCentre(JIH, async (credentials, tx) => {
        expect(await credentials.active(tx, PaymentProvider.comgate)).toBeNull()
        expect((await credentials.forAccount(tx, row?.id ?? '')).secret).toBe(ONE.secret)
      })
      const entries = await auditEntries()
      expect(entries[1]).toMatchObject({
        entityId: row?.id,
        oldValues: { merchantIdMasked: MASK_ONE, testMode: true },
        newValues: null,
      })
    })

    it('is 404 with no account, and another merchant connects afterwards', async () => {
      const none = await request(server()).delete(centreUrl('jih', GATEWAY)).set(admin()).expect(404)
      expect(none.body.code).toBe('NOT_FOUND')

      await connect()
      await request(server()).delete(centreUrl('jih', GATEWAY)).set(admin()).expect(204)
      const next = await connect(TWO)
      expect(next.body.account.merchantIdMasked).toBe(MASK_TWO)
    })
  })

  describe('[POST] /payment-gateway/test', () => {
    it('asks the gateway with the stored keys and changes nothing', async () => {
      await connect()
      comgateFake.requests = []
      const auditBefore = await auditEntries()
      const rowsBefore = await accountRows()

      const res = await postTest().expect(200)

      expect(res.body).toEqual({ ok: true, methods: expect.arrayContaining(['CARD_CZ_COMGATE']) })
      expect(comgateFake.requests).toHaveLength(1)
      expect(comgateFake.requests[0]?.authorization).toBe(
        `Basic ${Buffer.from(`${ONE.merchant}:${ONE.secret}`).toString('base64')}`,
      )
      expect(await auditEntries()).toEqual(auditBefore)
      expect(await accountRows()).toEqual(rowsBefore)
    })

    it('runs with no transaction open while the gateway answers', async () => {
      await connect()
      const txHost = app.get(TransactionHost)
      const realVerify = gateway().verify.bind(gateway())
      const seen: boolean[] = []
      jest.spyOn(gateway(), 'verify').mockImplementation(async (credentials) => {
        seen.push(txHost.isTransactionActive())
        return realVerify(credentials)
      })
      await postTest().expect(200)
      expect(seen).toEqual([false])
    })

    it('reports a refusal when the secret died in the portal', async () => {
      await connect()
      comgateFake.setAccount(ONE.merchant, ROTATED_SECRET)
      const res = await postTest().expect(200)
      expect(res.body).toEqual({ ok: false, methods: [] })
    })

    it('a gateway it cannot ask answers 502', async () => {
      await connect()
      jest.spyOn(gateway(), 'verify').mockRejectedValue(new Error('Comgate verify failed.'))
      const res = await postTest().expect(502)
      expect(res.body.code).toBe('GATEWAY_UNAVAILABLE')
    })

    it('is 404 with no account', async () => {
      expect((await postTest().expect(404)).body.code).toBe('NOT_FOUND')
    })
  })

  describe('GatewaySecretCipher', () => {
    const owner: SecretOwner = { centreId: JIH, provider: PaymentProvider.comgate, merchantId: ONE.merchant }
    const cipher = () => app.get(GatewaySecretCipher, { strict: false })
    const cipherSealingWith = (secretKeyId: string) => {
      const { payments } = app.get(AppConfigService)
      return new GatewaySecretCipher({ payments: { ...payments, secretKeyId } } as AppConfigService)
    }

    it('round-trips, with a fresh IV each time', () => {
      const one = cipher().encrypt(owner, ONE.secret)
      const two = cipher().encrypt(owner, ONE.secret)
      expect(cipher().decrypt(owner, one.keyRef, one.ciphertext)).toBe(ONE.secret)
      expect(one.keyRef).toBe('test-key-1')
      expect(one.ciphertext.equals(two.ciphertext)).toBe(false)
      expect(one.ciphertext.includes(Buffer.from(ONE.secret))).toBe(false)
    })

    it.each([
      ['another centre', { ...owner, centreId: SEVER }],
      ['another merchant', { ...owner, merchantId: TWO.merchant }],
      ['another provider', { ...owner, provider: PaymentProvider.stripe }],
    ])('fails for %s, and names no value', (_label, wrong) => {
      const { ciphertext, keyRef } = cipher().encrypt(owner, ONE.secret)
      let thrown: unknown
      try {
        cipher().decrypt(wrong, keyRef, ciphertext)
      } catch (err: unknown) {
        thrown = err
      }
      expect(String(thrown)).toMatch(/Error/)
      expect(String(thrown)).not.toContain(ONE.secret)
    })

    it('fails on another keyRef and on a changed byte', () => {
      const { ciphertext, keyRef } = cipher().encrypt(owner, ONE.secret)
      expect(() => cipher().decrypt(owner, 'test-old', ciphertext)).toThrow()
      expect(() => cipher().decrypt(owner, 'no-such-key', ciphertext)).toThrow(/not in PAYMENT_SECRET_KEYS/)
      const changed = Buffer.from(ciphertext)
      changed[changed.length - 1] = (changed.at(-1) ?? 0) ^ 1
      expect(() => cipher().decrypt(owner, keyRef, changed)).toThrow()
    })

    it('an old keyRef still decrypts after the active key moved on', () => {
      const sealed = cipherSealingWith('test-old').encrypt(owner, ONE.secret)
      expect(sealed.keyRef).toBe('test-old')
      expect(cipher().decrypt(owner, 'test-old', sealed.ciphertext)).toBe(ONE.secret)
    })

    it('refuses to start on a key id that is not in the keyring', () => {
      expect(() => cipherSealingWith('no-such-key')).toThrow(/names no key/)
    })

    it('a row sealed under the old key is read through the service', async () => {
      await connect()
      const [row] = await accountRows()
      const sealed = cipherSealingWith('test-old').encrypt(owner, ONE.secret)
      await inCentre(db, JIH, (tx) =>
        tx.paymentGatewayAccount.update({
          where: { id: row?.id ?? '' },
          data: { secretCiphertext: sealed.ciphertext, keyRef: sealed.keyRef },
        }),
      )
      await asCentre(JIH, async (credentials, tx) => {
        expect((await credentials.active(tx, PaymentProvider.comgate))?.secret).toBe(ONE.secret)
      })
    })
  })
})
