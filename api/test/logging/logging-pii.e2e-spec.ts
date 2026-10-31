import { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { seedDefaultNumberSeries } from '../../prisma/seed/billing.seed'
import { CATALOGUE_IDS, seedCatalogue } from '../../prisma/seed/catalogue.seed'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { seedIdentities } from '../../prisma/seed/identities.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { seedPricing } from '../../prisma/seed/pricing.seed'
import { AUDIT_LOG_TAG, EXPORT_PATH } from '../../src/audit/log/audit-log.controller'
import { createKioskToken } from '../../src/auth/authorization/kiosk-token'
import {
  BOOKINGS_PATH,
  CHECK_IN_PATH,
  CHECK_INS_PATH,
  LOOKUP_PATH,
  RECEPTION_PATH,
  SELF_CHECK_IN_PATH,
  SUMMARY_PATH,
  UNDO_PATH,
} from '../../src/booking/config'
import { COMPANY_PATH } from '../../src/centre/company/config'
import { CENTRE_CONTEXT_TAG } from '../../src/centre/config'
import { AppConfigService } from '../../src/config/app-config.service'
import { CUSTOMERS_TAG, ME_TAG } from '../../src/customer/config'
import {
  CUSTOMER_DATA_EXPORT_PATH,
  CUSTOMER_LIST_EXPORT_PATH,
  CUSTOMER_PARAM,
  ME_DATA_EXPORT_PATH,
} from '../../src/customer-data/config'
import { CustomLogger, LogRecord } from '../../src/logging/logger.service'
import {
  MY_PAYMENTS_PATH,
  PAYMENT_GATEWAY_PATH,
  PAYMENT_REFRESH_PATH,
  WALLET_PATH,
  WALLET_TOP_UPS_PATH,
} from '../../src/payments/config'
import { DESK_QUOTES_PATH, PRICING_PATH } from '../../src/pricing/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { TenantDb } from '../../src/tenancy/tenant-db.service'
import { participate } from '../booking/check-in-fixtures'
import { createTestApp } from '../create-app'
import { cardBooking, deskProfile } from '../customer-desk/card-fixtures'
import { comgateFake } from '../mocks/fake-comgate/comgate.mock'
import { FAKE_COMGATE_ACCOUNTS } from '../mocks/fake-comgate/state'
import { getAuthHeader } from '../utils/auth.utils'
import { jihAt } from '../utils/booking.utils'
import { centreUrl, inCentre, seedTestCentres } from '../utils/centre.utils'
import { freezeDate } from '../utils/clock.utils'
import { smtpFailure } from '../utils/fake-mail-sender'
import { queueRows, STUB_CONTENT, STUB_SUBJECT, workerHarness } from '../utils/notifications.utils'

const EMAIL = 'jana.novakova@example.com'
const TOKEN = 'Bearer secret-token-value'

describe('LoggingInterceptor (NFR-11)', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient

  beforeAll(async () => {
    app = await createTestApp()
    db = await seedTestCentres(app)
    await seedIdentities(db)
    await seedCatalogue(db)
    await seedPricing(db)
  })

  afterEach(() => {
    jest.useRealTimers()
    jest.restoreAllMocks()
  })

  afterAll(async () => {
    await app.close()
  })

  it('logs the route template, the query keys and the centre, never query values or credentials', async () => {
    const log = jest.spyOn(app.get(CustomLogger), 'log')
    const run = jest.spyOn(app.get(TenantDb), 'run')

    await request(app.getHttpServer())
      .get(centreUrl('jih', `/${CENTRE_CONTEXT_TAG}?email=${encodeURIComponent(EMAIL)}`))
      .set({ Authorization: TOKEN, 'X-Forwarded-For': '203.0.113.7' })
      .expect(200)

    const records = log.mock.calls.map(([record]) => record as LogRecord)
    const start = records.find((record) => record.code === 'REQUEST_START')
    expect(start).toEqual({
      message: 'Request started',
      code: 'REQUEST_START',
      requestId: expect.any(String),
      resolver: 'CentreContextController#get',
      method: 'GET',
      route: `/${CENTRE_CONTEXT_TAG}`,
      params: {},
      queryKeys: ['email'],
      centreId: CENTRE_IDS.jih,
      headers: expect.objectContaining({ authorization: '[REDACTED]', 'x-forwarded-for': '[REDACTED]' }),
    })
    const logged = JSON.stringify(records)
    expect(logged).not.toContain('jana.novakova')
    expect(logged).not.toContain('secret-token-value')
    expect(logged).not.toContain('203.0.113.7')
    expect(records.map((record) => record.code)).toEqual(['REQUEST_START', 'REQUEST_END'])

    // Request logging is the outermost interceptor: REQUEST_START (call 0) is logged before the tenant transaction opens.
    expect(log.mock.invocationCallOrder[0] ?? Infinity).toBeLessThan(run.mock.invocationCallOrder[0] ?? 0)
  })

  it('logs only the query keys of the audit log, and nothing of its file', async () => {
    const log = jest.spyOn(app.get(CustomLogger), 'log')
    const customerId = PEOPLE_IDS.evaSvobodova
    const admin = getAuthHeader('test-centre-admin')
    const url = centreUrl('jih', `/${AUDIT_LOG_TAG}`)
    await request(app.getHttpServer()).get(`${url}?customerId=${customerId}`).set(admin).expect(200)
    await request(app.getHttpServer()).post(`${url}/${EXPORT_PATH}`).set(admin).send({}).expect(200)
    const records = log.mock.calls.map(([record]) => record as LogRecord)
    expect(records.find((record) => record.code === 'REQUEST_START')).toMatchObject({ queryKeys: ['customerId'] })
    const logged = JSON.stringify(records)
    expect(logged).not.toContain(customerId)
    expect(logged).not.toContain('Svobodov')
  })

  describe('PUT /payment-gateway with LOG_BODY_ENABLED=true (payments design §5.2, §13.7)', () => {
    const [ACCOUNT] = FAKE_COMGATE_ACCOUNTS
    const WRONG_SECRET = 'fake-canary-wrong-secret'
    const url = centreUrl('jih', `/${PAYMENT_GATEWAY_PATH}`)
    const spies = () => {
      const logger = app.get(CustomLogger)
      return [jest.spyOn(logger, 'log'), jest.spyOn(logger, 'warn'), jest.spyOn(logger, 'error')]
    }
    const loggedBy = (logSpies: jest.SpyInstance[]) => JSON.stringify(logSpies.flatMap((spy) => spy.mock.calls))

    beforeAll(async () => {
      await seedDefaultNumberSeries(db)
    })

    beforeEach(() => {
      comgateFake.reset()
    })

    it('still writes the body of another route, so the flag is really on', async () => {
      expect(app.get(AppConfigService).log.bodyEnabled).toBe(true)
      const log = jest.spyOn(app.get(CustomLogger), 'log')
      await request(app.getHttpServer())
        .patch(centreUrl('jih', `/${COMPANY_PATH}`))
        .set(getAuthHeader('test-centre-admin'))
        .send({ legalName: 'Sportcentrum Jih s.r.o.', ico: '87654321', addressLines: ['Hlavní 1'] })
        .expect(200)
      const start = log.mock.calls.map(([record]) => record as LogRecord).find((r) => r.code === 'REQUEST_START')
      expect(start).toMatchObject({ body: { legalName: 'Sportcentrum Jih s.r.o.' } })
    })

    it('writes no secret, on success and on every refusal', async () => {
      const logSpies = spies()
      const server = app.getHttpServer()
      const admin = getAuthHeader('test-centre-admin')
      const secrets = [ACCOUNT.secret, WRONG_SECRET]

      await request(server)
        .put(url)
        .set(admin)
        .send({ merchantId: ACCOUNT.merchant, secret: ACCOUNT.secret })
        .expect(200)
      await request(server).put(url).set(admin).send({ merchantId: ACCOUNT.merchant, secret: WRONG_SECRET }).expect(400)
      await request(server).put(url).set(admin).send({ merchantId: 'a:b', secret: WRONG_SECRET }).expect(400)
      jest.spyOn(comgateFake, 'handle').mockReturnValue({ status: 500, body: { code: 1500 } })
      await request(server).put(url).set(admin).send({ merchantId: ACCOUNT.merchant, secret: WRONG_SECRET }).expect(502)

      const logged = loggedBy(logSpies)
      expect(logged).toContain('GATEWAY_VERIFY_FAILED')
      expect(logged).toContain('RESPONSE_ERROR')
      for (const secret of secrets)
        expect({ secret, logged: logged.includes(secret) }).toEqual({ secret, logged: false })
      expect(logged).not.toContain(ACCOUNT.merchant)
      const authorization = Buffer.from(`${ACCOUNT.merchant}:${ACCOUNT.secret}`).toString('base64')
      expect(logged).not.toContain(authorization)
      const start = logSpies[0]?.mock.calls
        .map(([record]) => record as LogRecord)
        .find((r) => r.code === 'REQUEST_START')
      expect(start).not.toHaveProperty('body')
    })

    it('POST /me/wallet/top-ups and its refresh write no name, e-mail or phone, answered or refused', async () => {
      const profile = await inCentre(db, CENTRE_IDS.jih, async (tx) => {
        const centreId = CENTRE_IDS.jih
        const fields = {
          legalName: 'Sportcentrum Jih s.r.o.',
          ico: '87654321',
          addressLines: ['Hlavní 1'],
          country: 'CZ' as const,
        }
        await tx.centreCompany.upsert({ where: { centreId }, create: { centreId, ...fields }, update: fields })
        await tx.centreSettings.update({ where: { centreId }, data: { creditTopUpPresetsMinor: [75000] } })
        return tx.customerProfile.update({
          where: { id: PEOPLE_IDS.jihCustomer },
          data: { phoneE164: '+420731555021' },
          select: {
            emailNormalized: true,
            phoneE164: true,
            people: { where: { relation: 'self' }, select: { firstName: true, lastName: true } },
          },
        })
      })
      const server = app.getHttpServer()
      await request(server)
        .put(url)
        .set(getAuthHeader('test-centre-admin'))
        .send({ merchantId: ACCOUNT.merchant, secret: ACCOUNT.secret })
        .expect(200)
      const logSpies = spies()
      const customer = getAuthHeader('test-customer')
      const topUp = () =>
        request(server)
          .post(centreUrl('jih', `/${WALLET_PATH}/${WALLET_TOP_UPS_PATH}`))
          .set(customer)
          .send({ amountMinor: 75000, channel: 'all' })

      comgateFake.failNextCreate()
      await topUp().expect(502)
      const { paymentId } = (await topUp().expect(201)).body as { paymentId: string }
      await request(server)
        .post(centreUrl('jih', `/${MY_PAYMENTS_PATH}/${paymentId}/${PAYMENT_REFRESH_PATH}`))
        .set(customer)
        .expect(200)

      const logged = loggedBy(logSpies)
      expect(logged).toContain('PAYMENT_CREATE_FAILED')
      const [self] = profile.people
      const canaries = [profile.emailNormalized, profile.phoneE164, self?.firstName, self?.lastName]
      expect(canaries.every(Boolean)).toBe(true)
      for (const canary of canaries)
        expect({ canary, logged: logged.includes(canary ?? '') }).toEqual({ canary, logged: false })
    })
  })

  it('logs no name or phone of a walk-in booked at the desk, its panel or its hover card (body logging off)', async () => {
    // Stage and production refuse LOG_BODY_ENABLED (config schema); the test env turns it on for debugging only.
    const config = app.get(AppConfigService)
    jest.spyOn(config, 'log', 'get').mockReturnValue({ sentryDSN: '', bodyEnabled: false })
    freezeDate('2026-11-10T09:00:00.000Z')
    const server = app.getHttpServer()
    const reception = getAuthHeader('test-reception')
    const slot = {
      activityId: CATALOGUE_IDS.activities.squash,
      resourceId: CATALOGUE_IDS.resources.squashKurt4,
      startsAt: jihAt('2026-11-12', '19:00').toISOString(),
      minutes: 60,
      addOns: [],
    }
    const quote = await request(server)
      .post(centreUrl('jih', `/${PRICING_PATH}/${DESK_QUOTES_PATH}`))
      .set(reception)
      .send({ ...slot, customerProfileId: null })
      .expect(200)
    const logger = app.get(CustomLogger)
    const spies = (['log', 'warn', 'error'] as const).map((level) => jest.spyOn(logger, level))

    const desk = `/${RECEPTION_PATH}/${BOOKINGS_PATH}`
    const created = await request(server)
      .post(centreUrl('jih', desk))
      .set(reception)
      .send({
        ...slot,
        walkIn: { firstName: 'Ludmila', lastName: 'Vránová', phone: '+420 731 555 019' },
        payment: 'at_desk',
        expectedFingerprint: (quote.body as { fingerprint: string }).fingerprint,
      })
      .expect(201)
    const id = (created.body as { id: string }).id
    await request(server)
      .get(centreUrl('jih', `${desk}/${id}`))
      .set(reception)
      .expect(200)
    await request(server)
      .get(centreUrl('jih', `${desk}/${id}/${SUMMARY_PATH}`))
      .set(reception)
      .expect(200)

    const records = spies.flatMap((spy) => spy.mock.calls.map(([record]) => record as LogRecord))
    expect(records.filter((record) => record.code === 'REQUEST_END')).toHaveLength(3)
    const logged = JSON.stringify(records)
    for (const personal of ['Ludmila', 'Vránová', '+420731555019', '731 555 019'])
      expect({ personal, logged: logged.includes(personal) }).toEqual({ personal, logged: false })
  })

  it('logs no name, phone or code of a lookup by code, a check-in or its undo, and none is in the event', async () => {
    jest.spyOn(app.get(AppConfigService), 'log', 'get').mockReturnValue({ sentryDSN: '', bodyEnabled: false })
    const startsAt = jihAt('2026-11-13', '19:00')
    freezeDate(startsAt.toISOString())
    const server = app.getHttpServer()
    const reception = getAuthHeader('test-reception')
    const slot = {
      activityId: CATALOGUE_IDS.activities.squash,
      resourceId: CATALOGUE_IDS.resources.squashKurt4,
      startsAt: startsAt.toISOString(),
      minutes: 60,
      addOns: [],
    }
    const quote = await request(server)
      .post(centreUrl('jih', `/${PRICING_PATH}/${DESK_QUOTES_PATH}`))
      .set(reception)
      .send({ ...slot, customerProfileId: null })
      .expect(200)
    const desk = `/${RECEPTION_PATH}/${BOOKINGS_PATH}`
    const created = await request(server)
      .post(centreUrl('jih', desk))
      .set(reception)
      .send({
        ...slot,
        walkIn: { firstName: 'Radmila', lastName: 'Šedivá', phone: '+420 731 555 027' },
        payment: 'at_desk',
        expectedFingerprint: (quote.body as { fingerprint: string }).fingerprint,
      })
      .expect(201)
    const id = (created.body as { id: string }).id
    const { qrToken } = await inCentre(db, CENTRE_IDS.jih, (tx) =>
      tx.booking.findUniqueOrThrow({ where: { id }, select: { qrToken: true } }),
    )
    const logger = app.get(CustomLogger)
    const spies = (['log', 'warn', 'error'] as const).map((level) => jest.spyOn(logger, level))

    await request(server)
      .post(centreUrl('jih', `/${RECEPTION_PATH}/${CHECK_INS_PATH}/${LOOKUP_PATH}`))
      .set(reception)
      .send({ qr: qrToken })
      .expect(200)
    await request(server)
      .post(centreUrl('jih', `${desk}/${id}/${CHECK_IN_PATH}`))
      .set(reception)
      .send({ expectedVersion: 0, via: 'qr', siblings: [] })
      .expect(200)
    await request(server)
      .post(centreUrl('jih', `${desk}/${id}/${CHECK_IN_PATH}/${UNDO_PATH}`))
      .set(reception)
      .send({ expectedVersion: 1 })
      .expect(200)

    const records = spies.flatMap((spy) => spy.mock.calls.map(([record]) => record as LogRecord))
    expect(records.filter((record) => record.code === 'REQUEST_END')).toHaveLength(3)
    const events = await inCentre(db, CENTRE_IDS.jih, (tx) =>
      tx.bookingEvent.findMany({ where: { bookingId: id }, select: { details: true } }),
    )
    const written = JSON.stringify([records, events])
    for (const personal of ['Radmila', 'Šedivá', '+420731555027', '731 555 027', qrToken])
      expect({ personal, written: written.includes(personal) }).toEqual({ personal, written: false })
  })

  it('logs no card count, name or scheme of a check-in with benefit cards; the event holds ids and integers only', async () => {
    jest.spyOn(app.get(AppConfigService), 'log', 'get').mockReturnValue({ sentryDSN: '', bodyEnabled: false })
    const startsAt = jihAt('2026-11-13', '20:00')
    freezeDate(startsAt.toISOString())
    const server = app.getHttpServer()
    const reception = getAuthHeader('test-reception')
    const profileId = PEOPLE_IDS.evaSvobodova
    const { id, providerId } = await inCentre(db, CENTRE_IDS.jih, async (tx) => {
      const policy = await tx.cancellationPolicy.findFirstOrThrow({
        where: { centreId: CENTRE_IDS.jih, archivedAt: null },
      })
      const provider = await tx.benefitProvider.findFirstOrThrow({
        where: { centreId: CENTRE_IDS.jih, name: 'MultiSport' },
      })
      const order = await tx.order.create({
        data: {
          centreId: CENTRE_IDS.jih,
          customerProfileId: profileId,
          currency: 'CZK',
          dueParts: { create: [{ seq: 1, purpose: 'charge', amountMinor: 30_000, dueAt: startsAt }] },
        },
      })
      const booking = await tx.booking.create({
        data: {
          centreId: CENTRE_IDS.jih,
          resourceId: CATALOGUE_IDS.resources.squashKurt4,
          activityId: CATALOGUE_IDS.activities.squash,
          orderId: order.id,
          bookerProfileId: profileId,
          cancellationPolicyId: policy.id,
          status: 'confirmed_unpaid',
          source: 'online',
          startsAt,
          endsAt: new Date(startsAt.getTime() + 3_600_000),
          qrToken: 'bc'.repeat(21) + 'x',
          orderLines: {
            create: [
              {
                orderId: order.id,
                kind: 'court_time',
                quantity: 60,
                unitPriceMinor: 30_000,
                amountMinor: 30_000,
                vatRateBp: 2100,
              },
            ],
          },
        },
      })
      await tx.benefitCardUse.create({
        data: {
          centreId: CENTRE_IDS.jih,
          bookingId: booking.id,
          providerId: provider.id,
          cardsDeclared: 2,
          minutesPerCard: 30,
        },
      })
      return { id: booking.id, providerId: provider.id }
    })
    const logger = app.get(CustomLogger)
    const spies = (['log', 'warn', 'error'] as const).map((level) => jest.spyOn(logger, level))
    const desk = `/${RECEPTION_PATH}/${BOOKINGS_PATH}`

    await request(server)
      .post(centreUrl('jih', `/${RECEPTION_PATH}/${CHECK_INS_PATH}/${LOOKUP_PATH}`))
      .set(reception)
      .send({ bookingId: id })
      .expect(200)
    await request(server)
      .post(centreUrl('jih', `${desk}/${id}/${CHECK_IN_PATH}`))
      .set(reception)
      .send({
        expectedVersion: 0,
        via: 'manual',
        siblings: [],
        benefitCards: [{ bookingId: id, providerId, cardsUsed: 1 }],
      })
      .expect(200)

    const records = spies.flatMap((spy) => spy.mock.calls.map(([record]) => record as LogRecord))
    expect(records.filter((record) => record.code === 'REQUEST_END')).toHaveLength(2)
    const logged = JSON.stringify(records)
    for (const secret of ['cardsUsed', 'cardsDeclared', 'benefitCards', 'MultiSport', 'Svobodová'])
      expect({ secret, logged: logged.includes(secret) }).toEqual({ secret, logged: false })
    const events = await inCentre(db, CENTRE_IDS.jih, (tx) =>
      tx.bookingEvent.findMany({ where: { bookingId: id, toStatus: 'checked_in' }, select: { details: true } }),
    )
    expect(events).toEqual([
      {
        details: {
          method: 'desk_manual',
          reasons: ['verify_benefit'],
          benefit: { providerId, cardsDeclared: 2, cardsUsed: 1, coveredMinor: 15_000 },
        },
      },
    ])
  })

  it('logs no name, phone, code or kiosk token of a self check-in, and none is in the event (check-in design §6)', async () => {
    jest.spyOn(app.get(AppConfigService), 'log', 'get').mockReturnValue({ sentryDSN: '', bodyEnabled: false })
    const startsAt = jihAt('2026-11-14', '19:00')
    freezeDate(startsAt.toISOString())
    const jih = CENTRE_IDS.jih
    const { bookingId, qrToken, token } = await inCentre(db, jih, async (tx) => {
      await tx.centreSettings.update({ where: { centreId: jih }, data: { selfCheckInEnabled: true } })
      const profileId = await deskProfile(tx, { firstName: 'Vlasta', lastName: 'Hrubá', phoneE164: '+420731555033' })
      const booking = await cardBooking(tx, { profileId, startsAt, status: 'confirmed_paid', paid: true })
      await participate(tx, booking.bookingId, profileId)
      const staff = await tx.staffMember.findFirstOrThrow({ where: { centreId: jih } })
      const kiosk = createKioskToken()
      await tx.checkInKiosk.create({ data: { centreId: jih, tokenHash: kiosk.hash, createdByStaffId: staff.id } })
      const { qrToken } = await tx.booking.findUniqueOrThrow({
        where: { id: booking.bookingId },
        select: { qrToken: true },
      })
      return { bookingId: booking.bookingId, qrToken, token: kiosk.token }
    })
    const logger = app.get(CustomLogger)
    const spies = (['log', 'warn', 'error'] as const).map((level) => jest.spyOn(logger, level))

    const res = await request(app.getHttpServer())
      .post(centreUrl('jih', `/${SELF_CHECK_IN_PATH}`))
      .set({ 'X-Kiosk-Token': token })
      .send({ qr: qrToken })
      .expect(200)
    expect(res.body.firstName).toBe('Vlasta')

    const records = spies.flatMap((spy) => spy.mock.calls.map(([record]) => record as LogRecord))
    expect(records.filter((record) => record.code === 'REQUEST_END')).toHaveLength(1)
    const events = await inCentre(db, jih, (tx) =>
      tx.bookingEvent.findMany({ where: { bookingId }, select: { details: true } }),
    )
    const written = JSON.stringify([records, events])
    for (const personal of ['Vlasta', 'Hrubá', '+420731555033', '731555033', qrToken, token])
      expect({ personal, written: written.includes(personal) }).toEqual({ personal, written: false })
  })

  it.each([true, false])('logs nothing of the copy or the list export, with body logging %s', async (bodyEnabled) => {
    jest.spyOn(app.get(AppConfigService), 'log', 'get').mockReturnValue({ sentryDSN: '', bodyEnabled })
    const logger = app.get(CustomLogger)
    const spies = (['log', 'warn', 'error'] as const).map((level) => jest.spyOn(logger, level))
    const phone = `+42073155504${bodyEnabled ? '1' : '2'}`
    const email = `bohumila.${String(bodyEnabled)}@example.cz`
    const profileId = await inCentre(db, CENTRE_IDS.jih, async (tx) => {
      const id = await deskProfile(tx, { firstName: 'Bohumila', lastName: 'Exportní', phoneE164: phone })
      await tx.customerProfile.update({ where: { id }, data: { emailNormalized: email } })
      return id
    })
    const server = app.getHttpServer()
    const admin = getAuthHeader('test-centre-admin')
    const copy = await request(server)
      .post(centreUrl('jih', `/${CUSTOMERS_TAG}/${CUSTOMER_DATA_EXPORT_PATH.replace(`:${CUSTOMER_PARAM}`, profileId)}`))
      .set(admin)
      .expect(200)
    const list = await request(server)
      .post(centreUrl('jih', `/${CUSTOMERS_TAG}/${CUSTOMER_LIST_EXPORT_PATH}`))
      .set(admin)
      .send({})
      .expect(200)
    const own = await request(server)
      .post(centreUrl('jih', `/${ME_TAG}/${ME_DATA_EXPORT_PATH}`))
      .set(getAuthHeader('test-customer'))
      .expect(200)
    const records = spies.flatMap((spy) => spy.mock.calls.map(([record]) => record as LogRecord))
    expect(records.filter((record) => record.code === 'REQUEST_END').length).toBeGreaterThanOrEqual(3)
    const logged = JSON.stringify(records)
    const ownEmail = (JSON.parse(own.text) as { account: { email: string } }).account.email
    for (const answer of [copy.text, list.text]) expect(answer).toContain('Exportní')
    for (const personal of ['Bohumila', 'Exportní', phone, email, ownEmail])
      expect({ personal, logged: logged.includes(personal) }).toEqual({ personal, logged: false })
  })
})

describe('NotificationsSendTask (NFR-11, notifications design §6)', () => {
  it('logs no address, subject or mail server message, on a rejection that quotes the address', async () => {
    const { context, db, task, sender, load } = await workerHarness()
    const logger = context.get(CustomLogger)
    const spies = [jest.spyOn(logger, 'log'), jest.spyOn(logger, 'warn'), jest.spyOn(logger, 'error')]
    const now = new Date()
    load.mockResolvedValue(STUB_CONTENT)
    await queueRows(db, CENTRE_IDS.jih, [
      { recipientProfileId: PEOPLE_IDS.jihCustomer, sendAfter: now, createdAt: now },
    ])
    sender.failNext(smtpFailure({ responseCode: 550, message: '550 <test-customer@example.com> no such mailbox' }))

    await task.run(now)

    expect(sender.attempts).toHaveLength(1)
    const logged = JSON.stringify(spies.flatMap((spy) => spy.mock.calls))
    expect(logged).toContain('NOTIFICATION_FAILED')
    expect(logged).not.toContain('example.com')
    expect(logged).not.toContain(STUB_SUBJECT)
    expect(logged).not.toContain('no such mailbox')
    await context.close()
  })
})
