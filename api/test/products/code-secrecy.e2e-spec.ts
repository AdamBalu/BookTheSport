import { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { CATALOGUE_IDS } from '../../prisma/seed/catalogue.seed'
import { AppConfigService } from '../../src/config/app-config.service'
import { CustomLogger } from '../../src/logging/logger.service'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { CHECK_PATH, CODES_PATH } from '../../src/products/config'
import { getAuthHeader } from '../utils/auth.utils'
import { inCentre } from '../utils/centre.utils'
import { freezeDate } from '../utils/clock.utils'
import { bookingSpecApp, freeTheCourts, JIH } from '../utils/my-bookings.utils'
import { checkoutOf, createCode, jih, NOW } from './code-fixtures'

const CANARY_WRONG = 'CANARY-WRONG-CODE-0000'

/** Passes design §2.6, §14, plan V3, Review Focus 15: the code reaches no log, no answer and no row but its own. */
describe('Code secrecy', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient

  beforeAll(async () => {
    ;({ app, db } = await bookingSpecApp())
    await inCentre(db, JIH, freeTheCourts)
  })

  beforeEach(() => {
    freezeDate(NOW)
  })

  afterEach(() => {
    jest.useRealTimers()
    jest.restoreAllMocks()
  })

  afterAll(async () => {
    await app.close()
  })

  it('leaves no trace with LOG_BODY_ENABLED=true, on success and on refusal', async () => {
    expect(app.get(AppConfigService).log.bodyEnabled).toBe(true)
    const { code, id } = await createCode(app, { prefix: 'CANARY', kind: 'percent', value: 2000 })
    const logger = app.get(CustomLogger)
    const spies = [
      jest.spyOn(logger, 'log'),
      jest.spyOn(logger, 'warn'),
      jest.spyOn(logger, 'error'),
      jest.spyOn(logger, 'errorWithCapture'),
    ]
    const checkout = checkoutOf(app)
    const server = app.getHttpServer()
    const answers: unknown[] = []
    const noted = async <T extends request.Response>(call: PromiseLike<T>): Promise<T> => {
      const res = await call
      answers.push(res.body)
      return res
    }

    const activityId = CATALOGUE_IDS.activities.squash
    for (const candidate of [code, CANARY_WRONG]) {
      await noted(
        request(server)
          .post(jih(`/${CODES_PATH}/${CHECK_PATH}`))
          .set(getAuthHeader('test-customer'))
          .send({ code: candidate, activityId }),
      )
      await noted(
        request(server)
          .post(jih(`/reception/${CODES_PATH}/${CHECK_PATH}`))
          .set(getAuthHeader('test-reception'))
          .send({ code: candidate }),
      )
    }
    await noted(checkout.price([2], CANARY_WRONG))
    const priced = await noted(checkout.price([2], code))
    expect(priced.status).toBe(200)
    const { orderId, bookingIds } = await checkout.hold([2])
    await noted(checkout.confirm(orderId, priced.body.fingerprint, CANARY_WRONG, priced.body.remainderMinor))
    const confirmed = await noted(checkout.confirm(orderId, priced.body.fingerprint, code, priced.body.remainderMinor))
    expect(confirmed.status).toBe(200)

    const logged = JSON.stringify(spies.flatMap((spy) => spy.mock.calls))
    expect(logged).toContain('REQUEST_START')
    for (const secret of [code, CANARY_WRONG]) {
      expect({ secret, logged: logged.includes(secret) }).toEqual({ secret, logged: false })
      expect({ secret, answered: JSON.stringify(answers).includes(secret) }).toEqual({ secret, answered: false })
    }

    const rows = await inCentre(db, JIH, async (tx) => ({
      bookings: await tx.booking.findMany({ where: { id: { in: bookingIds } } }),
      lines: await tx.orderLine.findMany({ where: { orderId } }),
      redemptions: await tx.discountCodeRedemption.findMany({ where: { discountCodeId: id } }),
      attempts: await tx.codeAttempt.findMany({ where: { centreId: JIH } }),
      outbox: await tx.notificationOutbox.findMany({ where: { centreId: JIH } }),
      audit: await tx.auditLogEntry.findMany({ where: { centreId: JIH, entityType: { not: 'DiscountCode' } } }),
      events: await tx.bookingEvent.findMany({ where: { bookingId: { in: bookingIds } } }),
    }))
    expect(rows.lines.some((line) => line.kind === 'discount')).toBe(true)
    expect(rows.attempts.length).toBeGreaterThan(0)
    const stored = JSON.stringify(rows, (_key, value: unknown) =>
      typeof value === 'bigint' ? value.toString() : value,
    )
    for (const secret of [code, CANARY_WRONG])
      expect({ secret, stored: stored.includes(secret) }).toEqual({ secret, stored: false })
  })
})
