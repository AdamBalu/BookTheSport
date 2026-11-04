import { INestApplication } from '@nestjs/common'
import { randomUUID } from 'node:crypto'
import request from 'supertest'

import { seedDefaultNumberSeries } from '../../prisma/seed/billing.seed'
import { CATALOGUE_IDS, seedCatalogue } from '../../prisma/seed/catalogue.seed'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { seedIdentities, seedProfile } from '../../prisma/seed/identities.seed'
import { seedPricing } from '../../prisma/seed/pricing.seed'
import { BOOKING_PATH, BOOKINGS_PATH, DAY_PATH, RECEPTION_PATH, RULES_PATH } from '../../src/booking/config'
import { CUSTOMERS_TAG } from '../../src/customer/config'
import { CARD_PATH, CUSTOMER_PARAM } from '../../src/customer-desk/config'
import { CUSTOMER_CREDIT_PATH } from '../../src/payments/config'
import { DESK_QUOTES_PATH, PRICING_PATH } from '../../src/pricing/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { createTestApp } from '../create-app'
import { accountIdOf, getAuthHeader } from '../utils/auth.utils'
import { jihAt, ownerBooking } from '../utils/booking.utils'
import { centreUrl, inCentre, OwnerTx, seedTestCentres, setCentreModules } from '../utils/centre.utils'
import { freezeDate } from '../utils/clock.utils'
import { expectSignedIn } from '../utils/security.utils'

const JIH = CENTRE_IDS.jih
const ACT = CATALOGUE_IDS.activities
const RULES = `/${BOOKING_PATH}/${RULES_PATH}`
const DAY = `/${BOOKING_PATH}/${DAY_PATH}`
const HOLDS = `/${BOOKINGS_PATH}`
const DESK = `/${RECEPTION_PATH}/${BOOKINGS_PATH}`
const DESK_QUOTE = `/${PRICING_PATH}/${DESK_QUOTES_PATH}`
const cardOf = (id: string) => `/${CUSTOMERS_TAG}/${CARD_PATH.replace(`:${CUSTOMER_PARAM}`, id)}`
const topUpsOf = (id: string) => `/reception/${CUSTOMER_CREDIT_PATH.replace(':customerId', `customers/${id}`)}/top-ups`
/** The seeded courts (prisma/seed/catalogue.seed.ts): Squash Kurt 1–6. */
const court = (n: number) => `ca7a0000-0000-4000-8000-0000000${String(20000 + n)}`
/** Tuesday 10 November 2026, 10:00 at jih (CET): the clock of every test. */
const NOW = '2026-11-10T09:00:00.000Z'
/** Thursday, open 7–22 at jih; no seed books it. */
const D = '2026-11-12'
const CUSTOMER = 'test-customer-watch'
/** The rules form as the defaults hold it; each test adds its own `topUpRule`. */
const RULES_BODY = {
  holdMinutes: 15,
  payLater: { activityIds: [], groupIds: [] },
  cancellation: { refundTarget: 'credit', tiers: [], noShow: { feeKind: 'percent', feeValue: 0 } },
  lateCancel: { count: 0, periodDays: 90, depositMinor: 0 },
}
const NEEDS_CREDIT = {
  statusCode: 409,
  code: 'TOP_UP_RULE_NEEDS_CREDIT',
  message: 'Asking for a top-up before booking needs credit, which is not available at this centre.',
}
const blocked = (mode: string, requiredMinor: number, missingMinor: number) => ({
  statusCode: 409,
  code: 'BOOKING_BLOCKED_TOP_UP',
  message: 'This centre asks for credit before booking online: top up your credit or book at the reception.',
  details: [mode, String(requiredMinor), String(missingMinor)],
})
const dayBlock = (mode: string, requiredMinor: number, missingMinor: number) => ({
  reason: 'top_up',
  owedMinor: null,
  strikes: null,
  depositMinor: null,
  topUpMode: mode,
  requiredMinor,
  missingMinor,
})

/**
 * Centre booking rules plan §1: the top-up rule. `first_booking` asks a customer who has not had a booking for an amount
 * topped up in total, once; `every_booking` asks for available credit before every online booking. Desk bookings are
 * never refused; with Kredit off the rule asks nothing and can't be turned on. Every test books as a fresh profile of
 * its own, on a court and hour of its own.
 */
describe('Top-up rule (centre booking rules plan §1)', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let accountId: string
  let slot = 0

  const server = () => app.getHttpServer()
  const url = (path: string) => centreUrl('jih', path)
  const onJih = <T>(fn: (tx: OwnerTx) => Promise<T>): Promise<T> => inCentre(db, JIH, fn)

  /** A new profile of the customer's login: no booking and no credit yet. The old one keeps its rows, unlinked. */
  const freshProfile = async (): Promise<string> => {
    const id = randomUUID()
    await onJih(async (tx) => {
      await tx.customerProfile.updateMany({ where: { userAccountId: accountId }, data: { userAccountId: null } })
      await seedProfile(
        tx,
        {
          id,
          centreId: JIH,
          username: CUSTOMER,
          emailNormalized: null,
          phoneE164: null,
          phoneRaw: null,
          language: 'cs',
          person: { firstName: 'Nový', lastName: 'Zákazník' },
          signUpConsents: true,
        },
        { [CUSTOMER]: accountId },
      )
      await tx.customerProfile.update({
        where: { centreId_id: { centreId: JIH, id } },
        data: { trustedPayLater: true },
      })
    })
    return id
  }

  /** The next free hour of a Squash court on D, never shared between tests. */
  const nextSlot = () => {
    slot += 1
    const hour = 8 + (slot % 13)
    return {
      activityId: ACT.squash,
      resourceIds: [court(1 + Math.floor(slot / 13))],
      startsAt: jihAt(D, `${String(hour).padStart(2, '0')}:00`).toISOString(),
      minutes: 60,
    }
  }
  const hold = (body = nextSlot()) => request(server()).post(url(HOLDS)).set(getAuthHeader(CUSTOMER)).send(body)
  const release = (orderId: string) =>
    request(server())
      .delete(url(`${HOLDS}/orders/${orderId}/hold`))
      .set(getAuthHeader(CUSTOMER))
  const confirm = (orderId: string, fingerprint: string) =>
    request(server())
      .post(url(`${HOLDS}/orders/${orderId}/confirm`))
      .set(getAuthHeader(CUSTOMER))
      .send({ remainder: 'pay_later', addOns: [], expectedFingerprint: fingerprint, acceptTermsVersion: null })
  const day = async () => {
    const res = await request(server())
      .get(url(DAY))
      .query({ activityId: ACT.squash, date: D })
      .set(getAuthHeader(CUSTOMER))
      .expect(200)
    return (res.body as { me: { blocked: unknown } }).me.blocked
  }
  const topUp = (profileId: string, amountMinor: number) =>
    request(server())
      .post(url(topUpsOf(profileId)))
      .set(getAuthHeader('test-reception'))
      .send({ clientRequestId: randomUUID(), amountMinor, tender: 'cash' })
  const card = async (profileId: string) => {
    const res = await request(server())
      .get(url(cardOf(profileId)))
      .set(getAuthHeader('test-reception'))
      .expect(200)
    return (res.body as { topUpRule: unknown }).topUpRule
  }
  const saveRule = (
    topUpRule: object | undefined,
    identity: 'test-centre-admin' | 'test-reception' = 'test-centre-admin',
    body: object = RULES_BODY,
  ) =>
    request(server())
      .put(url(RULES))
      .set(getAuthHeader(identity))
      .send({ ...body, ...(topUpRule ? { topUpRule } : {}) })
  const ruleOn = async (mode: string, amountMinor: number) => {
    const res = await saveRule({ mode, amountMinor })
    expect({ status: res.status, topUpRule: res.body.topUpRule }).toEqual({
      status: 200,
      topUpRule: { mode, amountMinor, available: true },
    })
  }
  const settings = () =>
    onJih((tx) =>
      tx.centreSettings.findUniqueOrThrow({
        where: { centreId: JIH },
        select: { topUpRuleMode: true, topUpRuleMinor: true, topUpRuleSince: true },
      }),
    )

  beforeAll(async () => {
    app = await createTestApp()
    db = await seedTestCentres(app)
    await seedIdentities(db)
    await seedCatalogue(db)
    await seedPricing(db)
    await seedDefaultNumberSeries(db)
    accountId = await accountIdOf(db, CUSTOMER)
    await onJih(async (tx) => {
      const fields = {
        legalName: 'Sportcentrum s.r.o.',
        ico: '87654321',
        addressLines: ['Hlavní 1'],
        country: 'CZ' as const,
        vatPayer: true,
      }
      await tx.centreCompany.upsert({ where: { centreId: JIH }, create: { centreId: JIH, ...fields }, update: fields })
      await tx.centreSettings.update({
        where: { centreId: JIH },
        data: {
          creditTopUpPresetsMinor: [30_000, 60_000],
          creditCustomAmountAllowed: true,
          creditCustomMinMinor: 10_000,
          creditCustomMaxMinor: 2_000_000,
        },
      })
    })
  })

  beforeEach(async () => {
    freezeDate(NOW)
    await onJih((tx) =>
      tx.centreSettings.update({
        where: { centreId: JIH },
        data: { topUpRuleMode: 'off', topUpRuleMinor: 0, topUpRuleSince: null },
      }),
    )
    await setCentreModules(app, db, JIH, { moduleCredit: true })
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  afterAll(async () => {
    await app.close()
  })

  describe(`[PUT] ${RULES}: topUpRule`, () => {
    it('is off with 0 by default, and reception may not change it', async () => {
      const res = await request(server()).get(url(RULES)).set(getAuthHeader('test-reception')).expect(200)
      expect(res.body.topUpRule).toEqual({ mode: 'off', amountMinor: 0, available: true })
      expect((await saveRule({ mode: 'first_booking', amountMinor: 60_000 }, 'test-reception')).status).toBe(403)
      await expectSignedIn(app, 'put', url(RULES))
    })

    it('saves the rule, starts first_booking now, and audits the changed fields', async () => {
      await ruleOn('first_booking', 60_000)
      expect(await settings()).toEqual({
        topUpRuleMode: 'first_booking',
        topUpRuleMinor: 60_000,
        topUpRuleSince: new Date(NOW),
      })
      const entry = await onJih((tx) =>
        tx.auditLogEntry.findFirstOrThrow({
          where: { centreId: JIH, entityType: 'CentreSettings' },
          orderBy: { createdAt: 'desc' },
          select: { oldValues: true, newValues: true },
        }),
      )
      expect(entry).toEqual({
        oldValues: { topUpRuleMode: 'off', topUpRuleMinor: 0 },
        newValues: { topUpRuleMode: 'first_booking', topUpRuleMinor: 60_000 },
      })
      // An amount change keeps the start: the customers it counted as existing stay so.
      jest.setSystemTime(new Date('2026-11-10T10:00:00.000Z'))
      await ruleOn('first_booking', 80_000)
      expect((await settings()).topUpRuleSince).toEqual(new Date(NOW))
    })

    it('a save without topUpRule keeps the rule', async () => {
      await ruleOn('every_booking', 50_000)
      const res = await saveRule(undefined).expect(200)
      expect(res.body.topUpRule).toEqual({ mode: 'every_booking', amountMinor: 50_000, available: true })
    })

    it('400 on a rule that is on with 0, an amount over the bound or an unknown mode, and nothing is written', async () => {
      const zero = await saveRule({ mode: 'first_booking', amountMinor: 0 }).expect(400)
      expect(zero.body.details).toEqual(['topUpRule.amountMinor must be greater than 0 while the rule is on.'])
      const over = await saveRule({ mode: 'every_booking', amountMinor: 10_000_001 }).expect(400)
      expect(over.body.details).toEqual(['topUpRule.amountMinor must not be greater than 10000000'])
      const mode = await saveRule({ mode: 'always', amountMinor: 1000, extra: 1 }).expect(400)
      expect(mode.body.details).toEqual([
        'topUpRule.property extra should not exist',
        'topUpRule.mode must be one of the following values: off, first_booking, every_booking',
      ])
      expect(await settings()).toEqual({ topUpRuleMode: 'off', topUpRuleMinor: 0, topUpRuleSince: null })
    })

    it('with Kredit off: 409 on turning it on or changing it; off and the stored rule save, and it reads unavailable', async () => {
      await ruleOn('every_booking', 50_000)
      await setCentreModules(app, db, JIH, { moduleCredit: false })
      // With Kredit off the form refunds the way money came, which needs a gateway account (payments design §4).
      const { id } = await onJih((tx) =>
        tx.paymentGatewayAccount.create({
          data: {
            centreId: JIH,
            provider: 'comgate',
            merchantId: 'fake-merchant-top-up',
            secretCiphertext: Buffer.from('x'),
            keyRef: 'test',
          },
          select: { id: true },
        }),
      )
      const original = {
        ...RULES_BODY,
        cancellation: { ...RULES_BODY.cancellation, refundTarget: 'original_method' },
      }
      const save = (mode: string, amountMinor: number) => saveRule({ mode, amountMinor }, 'test-centre-admin', original)
      try {
        expect((await save('every_booking', 60_000)).body).toEqual(NEEDS_CREDIT)
        expect((await save('first_booking', 50_000)).body).toEqual(NEEDS_CREDIT)
        const kept = await save('every_booking', 50_000).expect(200)
        expect(kept.body.topUpRule).toEqual({ mode: 'every_booking', amountMinor: 50_000, available: false })
        const off = await save('off', 50_000).expect(200)
        expect(off.body.topUpRule).toEqual({ mode: 'off', amountMinor: 50_000, available: false })
        expect((await save('every_booking', 50_000)).body).toEqual(NEEDS_CREDIT)
      } finally {
        await setCentreModules(app, db, JIH, { moduleCredit: true })
        await saveRule(undefined).expect(200)
        await onJih((tx) => tx.paymentGatewayAccount.delete({ where: { id } }))
      }
    })
  })

  describe('first_booking', () => {
    it('blocks a new customer online with what is missing, and lets them book once topped up in total', async () => {
      const profileId = await freshProfile()
      await ruleOn('first_booking', 60_000)
      expect((await hold()).body).toEqual(blocked('first_booking', 60_000, 60_000))
      expect(await day()).toEqual(dayBlock('first_booking', 60_000, 60_000))
      await topUp(profileId, 30_000).expect(201)
      expect((await hold()).body).toEqual(blocked('first_booking', 60_000, 30_000))
      expect(await card(profileId)).toEqual({
        mode: 'first_booking',
        requiredMinor: 60_000,
        currentMinor: 30_000,
        missingMinor: 30_000,
      })
      await topUp(profileId, 30_000).expect(201)
      expect(await day()).toBeNull()
      const held = await hold().expect(201)
      await confirm(held.body.orderId, held.body.price.fingerprint).expect(200)
    })

    it('once met, never asked again: spending the credit or raising the amount asks nothing after an online booking', async () => {
      const profileId = await freshProfile()
      await ruleOn('first_booking', 60_000)
      await topUp(profileId, 60_000).expect(201)
      const held = await hold().expect(201)
      await confirm(held.body.orderId, held.body.price.fingerprint).expect(200)
      await ruleOn('first_booking', 200_000)
      expect(await day()).toBeNull()
      expect(await card(profileId)).toEqual({
        mode: 'first_booking',
        requiredMinor: 200_000,
        currentMinor: null,
        missingMinor: 0,
      })
      const again = await hold().expect(201)
      await release(again.body.orderId).expect(204)
    })

    it('asks nothing of a customer who had a desk booking before the rule was turned on', async () => {
      const profileId = await freshProfile()
      await onJih(async (tx) => {
        const { bookingId } = await ownerBooking(tx, {
          centreId: JIH,
          profileId,
          activityId: ACT.squash,
          resourceId: court(6),
          startsAt: jihAt('2026-10-20', '18:00'),
          endsAt: jihAt('2026-10-20', '19:00'),
          status: 'completed',
          createdAt: new Date('2026-10-19T12:00:00.000Z'),
        })
        await tx.booking.update({ where: { centreId_id: { centreId: JIH, id: bookingId } }, data: { source: 'desk' } })
      })
      await ruleOn('first_booking', 60_000)
      expect(await day()).toBeNull()
      const held = await hold().expect(201)
      await release(held.body.orderId).expect(204)
    })

    it('a desk booking is never refused, and does not meet the rule online: the card shows what is missing', async () => {
      const profileId = await freshProfile()
      await ruleOn('first_booking', 60_000)
      const desk = nextSlot()
      const one = { activityId: desk.activityId, resourceId: desk.resourceIds[0], startsAt: desk.startsAt, minutes: 60 }
      const quote = await request(server())
        .post(url(DESK_QUOTE))
        .set(getAuthHeader('test-reception'))
        .send({ ...one, addOns: [], customerProfileId: profileId })
        .expect(200)
      await request(server())
        .post(url(DESK))
        .set(getAuthHeader('test-reception'))
        .send({
          ...one,
          addOns: [],
          customerProfileId: profileId,
          payment: 'at_desk',
          expectedFingerprint: quote.body.fingerprint,
        })
        .expect(201)
      expect((await hold()).body).toEqual(blocked('first_booking', 60_000, 60_000))
      expect(await card(profileId)).toEqual({
        mode: 'first_booking',
        requiredMinor: 60_000,
        currentMinor: 0,
        missingMinor: 60_000,
      })
    })

    it('a top-up racing a hold: the hold either waits for the money or is refused, never fails, and books after', async () => {
      const profileId = await freshProfile()
      await ruleOn('first_booking', 60_000)
      const [money, raced] = await Promise.all([topUp(profileId, 60_000), hold()])
      expect(money.status).toBe(201)
      expect([201, 409]).toContain(raced.status)
      if (raced.status === 409) expect(raced.body).toEqual(blocked('first_booking', 60_000, 60_000))
      else await release(raced.body.orderId).expect(204)
      const held = await hold().expect(201)
      await confirm(held.body.orderId, held.body.price.fingerprint).expect(200)
    })
  })

  describe('every_booking', () => {
    it('asks for the amount of available credit before every online booking, existing customers too', async () => {
      const profileId = await freshProfile()
      await onJih((tx) =>
        ownerBooking(tx, {
          centreId: JIH,
          profileId,
          activityId: ACT.squash,
          resourceId: court(6),
          startsAt: jihAt('2026-10-21', '18:00'),
          endsAt: jihAt('2026-10-21', '19:00'),
          status: 'completed',
        }),
      )
      await ruleOn('every_booking', 50_000)
      expect((await hold()).body).toEqual(blocked('every_booking', 50_000, 50_000))
      await topUp(profileId, 30_000).expect(201)
      expect(await day()).toEqual(dayBlock('every_booking', 50_000, 20_000))
      expect(await card(profileId)).toEqual({
        mode: 'every_booking',
        requiredMinor: 50_000,
        currentMinor: 30_000,
        missingMinor: 20_000,
      })
      await topUp(profileId, 30_000).expect(201)
      const held = await hold().expect(201)
      await confirm(held.body.orderId, held.body.price.fingerprint).expect(200)
      expect(await day()).toBeNull()
    })

    it('the rule turned on between the hold and the confirmation refuses the confirmation', async () => {
      await freshProfile()
      const held = await hold().expect(201)
      await ruleOn('every_booking', 50_000)
      expect((await confirm(held.body.orderId, held.body.price.fingerprint)).body).toEqual(
        blocked('every_booking', 50_000, 50_000),
      )
      await release(held.body.orderId).expect(204)
    })
  })

  describe('Kredit off', () => {
    it('a stored rule asks for nothing: no block online, none on the card', async () => {
      const profileId = await freshProfile()
      await ruleOn('first_booking', 60_000)
      await setCentreModules(app, db, JIH, { moduleCredit: false })
      expect(await day()).toBeNull()
      expect(await card(profileId)).toBeNull()
      const held = await hold().expect(201)
      await release(held.body.orderId).expect(204)
    })
  })

  it('the customer card is null while the rule is off', async () => {
    const profileId = await freshProfile()
    expect(await card(profileId)).toBeNull()
  })
})
