import { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { CATALOGUE_IDS, seedCatalogue } from '../../prisma/seed/catalogue.seed'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { seedIdentities, TestUsername } from '../../prisma/seed/identities.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { PRICING_IDS, seedPricing } from '../../prisma/seed/pricing.seed'
import { StaffRoleEnum } from '../../src/auth/authorization/staff-role.enum'
import { BookingEligibilityService } from '../../src/booking/bookings/eligibility.service'
import { BOOKINGS_PATH, PAY_LATER_PATH, RECEPTION_PATH } from '../../src/booking/config'
import { OnlineStandingService } from '../../src/customer/online-standing'
import { CustomerProfileLock } from '../../src/customer/profile-lock'
import { DESK_QUOTES_PATH, PRICING_PATH } from '../../src/pricing/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { createTestApp } from '../create-app'
import { deskProfile } from '../customer-desk/customer-fixtures'
import { accountIdOf, getAuthHeader } from '../utils/auth.utils'
import { jihAt, ownerBooking } from '../utils/booking.utils'
import { invalid, RECORD_NOT_FOUND } from '../utils/catalogue-items.utils'
import { centreUrl, inCentre, OwnerTx, seedTestCentres } from '../utils/centre.utils'
import { freezeDate } from '../utils/clock.utils'
import { expectForeignCentre404, expectStaffProtected } from '../utils/security.utils'
import { createSupportGrant, deleteSupportGrants } from '../utils/support.utils'

const JIH = CENTRE_IDS.jih
const ACT = CATALOGUE_IDS.activities
const DESK = `/${RECEPTION_PATH}/${BOOKINGS_PATH}`
const PAY_LATER = `${DESK}/${PAY_LATER_PATH}`
const DESK_QUOTE = `/${PRICING_PATH}/${DESK_QUOTES_PATH}`
/** The seeded courts (prisma/seed/catalogue.seed.ts): `ca7a0000-…-0000000200nn`. */
const court = (n: number) => `ca7a0000-0000-4000-8000-0000000${String(20000 + n)}`
const BADMINTON_KURT_1 = court(7)
const RAKETA = 'ca7a0000-0000-4000-8000-000000030001'
const SEVER_COURT = court(101)
/** Tuesday 10 November 2026, 10:00 at jih (CET): the clock of every test unless it moves it. */
const NOW = '2026-11-10T09:00:00.000Z'
const TODAY = '2026-11-10'
/** Thursday: Squash costs 400 an hour from 15:00, Členové 320 (prisma/seed/pricing.seed.ts). */
const D = '2026-11-12'
const HOUR = 3_600_000
const WALK_IN = { firstName: 'Martin', lastName: 'Šťastný', phone: '608 220 000' }
/** jih without a BKG-7 rule (the test centres' default): no action adds a counted strike. */
const NO_RULE = { ruleOn: false, adds: false, strikesAfter: 0, limitCount: 0, reachesLimit: false }
const SLOT_TAKEN = { statusCode: 409, code: 'SLOT_TAKEN', message: 'Someone else has just booked this time.' }
const SLOT_UNAVAILABLE = {
  statusCode: 409,
  code: 'SLOT_UNAVAILABLE',
  message: 'This time cannot be booked at the desk.',
}

/** One hour of court time on a Squash court at `time` on D, as the panel shows a line. */
const courtLine = (resourceId: string, amountMinor: number, time = '19:00', date = D) => ({
  kind: 'court_time',
  label: null,
  addOnId: null,
  resourceId,
  quantity: 60,
  unitPriceMinor: amountMinor,
  amountMinor,
  vatRateBp: 2100,
  startsAt: jihAt(date, time).toISOString(),
  endsAt: new Date(jihAt(date, time).getTime() + HOUR).toISOString(),
})

interface Slot {
  activityId: string
  resourceId: string
  startsAt: string
  minutes: number
  addOns: { addOnId: string; quantity: number }[]
}

const squash = (resource: number, time: string, minutes = 60, date = D): Slot => ({
  activityId: ACT.squash,
  resourceId: court(resource),
  startsAt: jihAt(date, time).toISOString(),
  minutes,
  addOns: [],
})

describe('DeskBookingsController', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let receptionAccountId: string
  let receptionStaffId: string

  const onJih = <T>(fn: (tx: OwnerTx) => Promise<T>): Promise<T> => inCentre(db, JIH, fn)
  const server = () => app.getHttpServer()
  const url = (path: string) => centreUrl('jih', path)

  /** The desk quote the dialog shows (pricing §4): its fingerprint goes back with the create. */
  const deskQuote = async (slot: Slot, customerProfileId: string | null) => {
    const res = await request(server())
      .post(url(DESK_QUOTE))
      .set(getAuthHeader('test-reception'))
      .send({ ...slot, customerProfileId })
    expect(res.status).toBe(200)
    return res.body as { fingerprint: string; totalMinor: number }
  }
  const create = (body: object, identity: TestUsername = 'test-reception') =>
    request(server()).post(url(DESK)).set(getAuthHeader(identity)).send(body)
  /** A create body for `slot` with the fingerprint the desk quote answers. */
  const bodyFor = async (
    slot: Slot,
    who: { customerProfileId: string } | { walkIn: object },
    extra: object = {},
  ): Promise<Record<string, unknown>> => {
    const quote = await deskQuote(slot, 'customerProfileId' in who ? who.customerProfileId : null)
    return { ...slot, ...who, payment: 'at_desk', expectedFingerprint: quote.fingerprint, ...extra }
  }
  const created = async (body: object) => {
    const res = await create(body)
    expect({ status: res.status, body: res.status === 201 ? undefined : res.body }).toEqual({
      status: 201,
      body: undefined,
    })
    return res.body as { id: string; customer: { id: string } }
  }
  const payLater = (query: Record<string, string>, identity: TestUsername = 'test-reception') =>
    request(server()).get(url(PAY_LATER)).query(query).set(getAuthHeader(identity))
  const error = (statusCode: number, code: string, message: string, details?: string[]) => ({
    statusCode,
    code,
    message,
    ...(details ? { details } : {}),
  })
  const profileCount = () => onJih((tx) => tx.customerProfile.count())
  const stored = (id: string) =>
    onJih((tx) =>
      tx.booking.findUniqueOrThrow({
        where: { id },
        select: {
          status: true,
          source: true,
          payLater: true,
          createdByStaffId: true,
          holdExpiresAt: true,
          updatedBy: true,
          bookerProfileId: true,
          order: {
            select: {
              customerProfileId: true,
              createdByStaffId: true,
              dueParts: { select: { seq: true, purpose: true, amountMinor: true, dueAt: true } },
            },
          },
          orderLines: { select: { kind: true, revision: true, amountMinor: true }, orderBy: { id: 'asc' } },
          participants: { select: { person: { select: { firstName: true, lastName: true, relation: true } } } },
          events: {
            select: {
              kind: true,
              fromStatus: true,
              toStatus: true,
              actorKind: true,
              actorAccountId: true,
              details: true,
            },
          },
        },
      }),
    )
  const outboxOf = (profileId: string) =>
    onJih((tx) =>
      tx.notificationOutbox.findMany({
        where: { recipientProfileId: profileId },
        select: { kind: true, dedupeKey: true, payload: true },
      }),
    )

  beforeAll(async () => {
    app = await createTestApp()
    db = await seedTestCentres(app)
    await seedIdentities(db)
    await seedCatalogue(db)
    await seedPricing(db)
    receptionAccountId = await accountIdOf(db, 'test-reception')
    receptionStaffId = (
      await onJih((tx) => tx.staffMember.findFirstOrThrow({ where: { userAccountId: receptionAccountId } }))
    ).id
    // Pay later (BKG-5): Členové by group (test-customer), Jana by the trusted flag.
    await onJih(async (tx) => {
      await tx.customerGroup.update({ where: { id: PRICING_IDS.groups.clenove }, data: { payLaterAllowed: true } })
      await tx.customerProfile.update({ where: { id: PEOPLE_IDS.jihTrusted }, data: { trustedPayLater: true } })
    })
  })

  beforeEach(() => {
    freezeDate(NOW)
  })

  afterEach(async () => {
    jest.useRealTimers()
    jest.restoreAllMocks()
    // Every test starts with free courts: the bookings of the previous one are cancelled (no constraint on those).
    await onJih((tx) =>
      tx.booking.updateMany({
        where: { status: { notIn: ['cancelled', 'expired'] } },
        data: { status: 'cancelled', holdExpiresAt: null },
      }),
    )
  })

  afterAll(async () => {
    await app.close()
  })

  describe(`[POST] ${DESK}`, () => {
    it('has the staff security matrix; foreign-centre staff and a support grant holder get the unknown-route 404', async () => {
      await expectStaffProtected(app, 'post', url(DESK), { minRole: StaffRoleEnum.RECEPTION })
      const sever = await create(squash(1, '19:00'), 'test-sever-reception')
      expect({ status: sever.status, code: sever.body.code }).toEqual({ status: 404, code: 'NOT_FOUND' })
      try {
        await createSupportGrant(db, 'active')
        const support = await request(server()).post(url(DESK)).set(getAuthHeader('test-platform-admin')).send({})
        expect({ status: support.status, code: support.body.code }).toEqual({ status: 404, code: 'NOT_FOUND' })
      } finally {
        await deleteSupportGrants(db)
      }
    })

    it('books a walk-in at the desk price, confirmed unpaid and due at once, with the profile in one transaction', async () => {
      const profilesBefore = await profileCount()
      const res = await create(await bodyFor(squash(2, '19:00'), { walkIn: WALK_IN }))

      expect(res.status).toBe(201)
      expect(res.headers['cache-control']).toBe('no-store')
      expect(res.body).toEqual({
        id: expect.any(String),
        activity: { id: ACT.squash, name: 'Squash' },
        resource: { id: court(2), name: 'Kurt 2', surface: 'wood', indoor: true },
        date: D,
        startMinute: 1140,
        endMinute: 1200,
        startsAt: '2026-11-12T18:00:00.000Z',
        endsAt: '2026-11-12T19:00:00.000Z',
        minutes: 60,
        version: 0,
        status: 'confirmed_unpaid',
        attention: 'unpaid',
        flags: { closure: null, outsideHours: false },
        source: 'desk',
        origin: 'native',
        customer: { id: expect.any(String), name: 'Martin Šťastný', phoneE164: '+420608220000', hasAccount: false },
        createdByName: 'Test R.',
        payLater: false,
        lines: [courtLine(court(2), 40000)],
        totalMinor: 40000,
        payment: { state: 'unpaid', settledMinor: 0, outstandingMinor: 40000 },
        customerDebtMinor: 0,
        // The panel's previews (T4): a booking ahead moves, is not yet a no-show and cancels free (no tiers here).
        actions: {
          move: { allowed: true, reason: null },
          noShow: {
            allowed: false,
            reason: 'not_started',
            feeKind: 'percent',
            feeValue: 0,
            feeMinor: 0,
            debtMinor: 0,
            refundMinor: 0,
            refundAllowed: false,
            strike: NO_RULE,
          },
          cancel: {
            allowed: true,
            reason: null,
            feeMinor: 0,
            tierBeforeStartMinutes: null,
            free: null,
            waivable: false,
            debtMinor: 0,
            refundMinor: 0,
            refundTarget: 'credit',
            refundAllowed: false,
            strike: NO_RULE,
          },
        },
        history: [
          {
            kind: 'created',
            fromStatus: null,
            toStatus: 'confirmed_unpaid',
            actorKind: 'staff',
            actorName: 'Test R.',
            at: NOW,
            details: {},
          },
        ],
      })
      const { id, customer } = res.body as { id: string; customer: { id: string } }
      expect(await profileCount()).toBe(profilesBefore + 1)
      expect(await stored(id)).toEqual({
        status: 'confirmed_unpaid',
        source: 'desk',
        payLater: false,
        createdByStaffId: receptionStaffId,
        holdExpiresAt: null,
        updatedBy: receptionAccountId,
        bookerProfileId: customer.id,
        order: {
          customerProfileId: customer.id,
          createdByStaffId: receptionStaffId,
          dueParts: [{ seq: 1, purpose: 'charge', amountMinor: 40000, dueAt: new Date(NOW) }],
        },
        orderLines: [{ kind: 'court_time', revision: 0, amountMinor: 40000 }],
        participants: [{ person: { firstName: 'Martin', lastName: 'Šťastný', relation: 'self' } }],
        events: [
          {
            kind: 'created',
            fromStatus: null,
            toStatus: 'confirmed_unpaid',
            actorKind: 'staff',
            actorAccountId: receptionAccountId,
            details: null,
          },
        ],
      })
      // The e-mail row holds ids only (no personal data); notifications skips a profile without an e-mail.
      const { orderId } = await onJih((tx) =>
        tx.booking.findUniqueOrThrow({ where: { id }, select: { orderId: true } }),
      )
      expect(await outboxOf(customer.id)).toEqual([
        { kind: 'booking_confirmed', dedupeKey: `booking_confirmed:${orderId}`, payload: { orderId } },
      ])
    })

    it('books a customer with the group price and pay later due at the end; the same window again is SLOT_TAKEN', async () => {
      const slot = squash(1, '19:00')
      const body = await bodyFor(slot, { customerProfileId: PEOPLE_IDS.jihCustomer }, { payment: 'pay_later' })
      const res = await create(body)

      expect(res.status).toBe(201)
      expect(res.body).toMatchObject({
        status: 'confirmed_unpaid',
        customer: { id: PEOPLE_IDS.jihCustomer, name: 'Jana Nováková', hasAccount: true },
        payLater: true,
        lines: [courtLine(court(1), 32000)],
        totalMinor: 32000,
        payment: { state: 'unpaid', settledMinor: 0, outstandingMinor: 32000 },
      })
      const { id } = res.body as { id: string }
      expect((await stored(id)).order.dueParts).toEqual([
        { seq: 1, purpose: 'charge', amountMinor: 32000, dueAt: new Date('2026-11-12T19:00:00.000Z') },
      ])

      const profilesBefore = await profileCount()
      const again = await create(await bodyFor(slot, { walkIn: WALK_IN }))
      expect({ status: again.status, body: again.body }).toEqual({
        status: 409,
        body: { ...SLOT_TAKEN, details: [court(1)] },
      })
      // The walk-in profile of the refused booking was rolled back with it.
      expect(await profileCount()).toBe(profilesBefore)
    })

    it('takes the shared profile lock before reading the customer and books blocked and indebted customers', async () => {
      const share = jest.spyOn(CustomerProfileLock.prototype, 'share')
      const eligibility = jest.spyOn(BookingEligibilityService.prototype, 'blockOf')
      const standing = jest.spyOn(OnlineStandingService.prototype, 'onlineBlocked')
      // CUS-7 and BKG-13: blocked by staff, and in debt (a fee past due) — neither stops a desk booking.
      await onJih(async (tx) => {
        await tx.customerProfile.update({
          where: { id: PEOPLE_IDS.jihBlocked },
          data: {
            blockedAt: new Date('2026-10-20T10:00:00.000Z'),
            blockReason: 'Neplatí.',
            blockedByStaffId: receptionStaffId,
          },
        })
        const { orderId } = await ownerBooking(tx, {
          centreId: JIH,
          profileId: PEOPLE_IDS.jihDebt,
          activityId: ACT.squash,
          resourceId: court(6),
          startsAt: jihAt('2026-11-02', '19:00'),
          endsAt: jihAt('2026-11-02', '20:00'),
          status: 'no_show',
        })
        await tx.orderDuePart.create({
          data: {
            centreId: JIH,
            orderId,
            seq: 1,
            purpose: 'fee',
            amountMinor: 15000,
            dueAt: new Date('2026-11-02T20:00:00Z'),
          },
        })
      })

      await created(await bodyFor(squash(3, '19:00'), { customerProfileId: PEOPLE_IDS.jihBlocked }))
      await created(await bodyFor(squash(4, '19:00'), { customerProfileId: PEOPLE_IDS.jihDebt }))

      expect(share.mock.calls.map(([, profileId]) => profileId)).toEqual([PEOPLE_IDS.jihBlocked, PEOPLE_IDS.jihDebt])
      expect(eligibility).not.toHaveBeenCalled()
      expect(standing).not.toHaveBeenCalled()
    })

    it('answers 409 CUSTOMER_MERGED with the survivor for a merged profile', async () => {
      const merged = await deskProfile(db, JIH, {
        firstName: 'Petr',
        lastName: 'Novák',
        mergedIntoId: PEOPLE_IDS.jihCustomer,
      })
      const res = await create(
        await bodyFor(
          squash(1, '19:00'),
          { customerProfileId: PEOPLE_IDS.jihCustomer },
          {
            customerProfileId: merged,
          },
        ),
      )
      expect({ status: res.status, body: res.body }).toEqual({
        status: 409,
        body: error(409, 'CUSTOMER_MERGED', 'This customer was merged into another profile.', [PEOPLE_IDS.jihCustomer]),
      })
    })

    it('expires a stale hold under the slot first and books it', async () => {
      const { bookingId } = await onJih((tx) =>
        ownerBooking(tx, {
          centreId: JIH,
          profileId: PEOPLE_IDS.jihWatch,
          activityId: ACT.squash,
          resourceId: court(5),
          startsAt: jihAt(D, '19:00'),
          endsAt: jihAt(D, '20:00'),
          status: 'held',
          holdExpiresAt: new Date(new Date(NOW).getTime() - 60_000),
        }),
      )
      await created(await bodyFor(squash(5, '19:00'), { walkIn: WALK_IN }))
      const hold = await onJih((tx) =>
        tx.booking.findUniqueOrThrow({ where: { id: bookingId }, select: { status: true } }),
      )
      expect(hold.status).toBe('expired')
    })

    it('adds an add-on the centre does not offer online', async () => {
      await onJih((tx) => tx.addOn.update({ where: { id: RAKETA }, data: { onlineEnabled: false } }))
      try {
        const slot = { ...squash(1, '19:00'), addOns: [{ addOnId: RAKETA, quantity: 1 }] }
        const res = await create(await bodyFor(slot, { walkIn: WALK_IN }))
        expect(res.status).toBe(201)
        expect(res.body).toMatchObject({
          lines: [
            courtLine(court(1), 40000),
            {
              kind: 'add_on',
              label: 'Zapůjčení rakety',
              addOnId: RAKETA,
              resourceId: court(1),
              quantity: 1,
              unitPriceMinor: 5000,
              amountMinor: 5000,
              vatRateBp: 2100,
              startsAt: null,
              endsAt: null,
            },
          ],
          totalMinor: 45000,
        })
      } finally {
        await onJih((tx) => tx.addOn.update({ where: { id: RAKETA }, data: { onlineEnabled: true } }))
      }
    })

    it('answers 409 PRICE_CHANGED with the current total and fingerprint', async () => {
      const body = await bodyFor(squash(1, '19:00'), { walkIn: WALK_IN })
      const current = String(body.expectedFingerprint)
      const res = await create({ ...body, expectedFingerprint: '0'.repeat(64) })
      expect({ status: res.status, body: res.body }).toEqual({
        status: 409,
        body: error(409, 'PRICE_CHANGED', 'The price has changed since it was shown.', ['40000', current]),
      })
    })

    it('takes any multiple of the slot in the desk range, not only the online lengths', async () => {
      await onJih((tx) => tx.activity.update({ where: { id: ACT.squash }, data: { offeredMinutes: [60] } }))
      try {
        const res = await create(await bodyFor(squash(1, '19:00', 90), { walkIn: WALK_IN }))
        expect(res.status).toBe(201)
        expect(res.body).toMatchObject({ minutes: 90, endMinute: 1230, totalMinor: 60000 })
      } finally {
        await onJih((tx) =>
          tx.activity.update({ where: { id: ACT.squash }, data: { offeredMinutes: [30, 60, 90, 120] } }),
        )
      }
    })

    it('answers 400 INVALID_BOOKING_LENGTHS off the slot or outside the desk range, and off the grid', async () => {
      const body = { walkIn: WALK_IN, payment: 'at_desk', expectedFingerprint: 'a'.repeat(64) }
      const length = 'The length must be a multiple of 30 minutes from 30 to 120.'
      for (const minutes of [45, 150]) {
        const res = await create({ ...squash(1, '19:00', minutes), ...body })
        expect({ minutes, status: res.status, body: res.body }).toEqual({
          minutes,
          status: 400,
          body: error(400, 'INVALID_BOOKING_LENGTHS', length),
        })
      }
      const offGrid = await create({ ...squash(1, '19:15'), ...body })
      expect(offGrid.body).toEqual(
        error(400, 'INVALID_BOOKING_LENGTHS', "The start must be on the activity's 30-minute grid."),
      )
    })

    it('answers 409 SLOT_UNAVAILABLE outside the hours, under a closure and before the slot containing now', async () => {
      await onJih((tx) =>
        tx.resourceClosure.create({
          data: {
            centreId: JIH,
            resourceId: court(3),
            startsAt: jihAt(D, '18:00'),
            endsAt: jihAt(D, '20:00'),
            reasonKind: 'repair',
            reason: 'Oprava',
          },
        }),
      )
      // 10:10 now: the 10:00 slot is still bookable (a walk-in already on court), the 9:30 one is not.
      freezeDate('2026-11-10T09:10:00.000Z')
      const body = { walkIn: WALK_IN, payment: 'at_desk', expectedFingerprint: 'a'.repeat(64) }
      for (const [label, slot] of [
        ['after closing', squash(1, '21:30', 60)],
        ['under a closure', squash(3, '19:00')],
        ['an ended slot', squash(1, '09:30', 60, TODAY)],
      ] as const) {
        const res = await create({ ...slot, ...body })
        expect({ label, status: res.status, body: res.body }).toEqual({
          label,
          status: 409,
          body: { ...SLOT_UNAVAILABLE, details: [slot.resourceId] },
        })
      }
      await created(await bodyFor(squash(1, '10:00', 60, TODAY), { walkIn: WALK_IN }))
    })

    it('answers 409 PAYMENT_METHOD_UNAVAILABLE for pay later without a reason, leaving no walk-in behind', async () => {
      const profilesBefore = await profileCount()
      for (const who of [{ walkIn: WALK_IN }, { customerProfileId: PEOPLE_IDS.jihWatch }]) {
        const res = await create(await bodyFor(squash(1, '19:00'), who, { payment: 'pay_later' }))
        expect({ status: res.status, body: res.body }).toEqual({
          status: 409,
          body: error(409, 'PAYMENT_METHOD_UNAVAILABLE', 'This payment method is not available for this booking.'),
        })
      }
      expect(await profileCount()).toBe(profilesBefore)
    })

    it('answers 400 RESOURCE_NOT_FOR_ACTIVITY and 400 INVALID_PHONE', async () => {
      const body = { payment: 'at_desk', expectedFingerprint: 'a'.repeat(64) }
      const wrong = await create({ ...squash(1, '19:00'), resourceId: BADMINTON_KURT_1, walkIn: WALK_IN, ...body })
      expect(wrong.body).toEqual(error(400, 'RESOURCE_NOT_FOR_ACTIVITY', 'The resource does not serve this activity.'))
      const profilesBefore = await profileCount()
      const phone = await create({ ...squash(1, '19:00'), walkIn: { ...WALK_IN, phone: '12' }, ...body })
      expect({ status: phone.status, code: phone.body.code }).toEqual({ status: 400, code: 'INVALID_PHONE' })
      expect(await profileCount()).toBe(profilesBefore)
    })

    it("answers 404 for another centre's activity, court, customer and add-on (XC-3)", async () => {
      const body = { ...squash(1, '19:00'), walkIn: WALK_IN, payment: 'at_desk', expectedFingerprint: 'a'.repeat(64) }
      await expectForeignCentre404(app, 'post', url(DESK), { ...body, activityId: ACT.severTennis })
      await expectForeignCentre404(app, 'post', url(DESK), { ...body, resourceId: SEVER_COURT })
      const { walkIn: _walkIn, ...customer } = body
      await expectForeignCentre404(app, 'post', url(DESK), { ...customer, customerProfileId: PEOPLE_IDS.severCustomer })
      const foreignAddOn = await inCentre(db, CENTRE_IDS.sever, (tx) =>
        tx.addOn.create({
          data: {
            centreId: CENTRE_IDS.sever,
            activityId: ACT.severTennis,
            name: 'Balls',
            priceMinor: 300,
            unit: 'per_booking',
            sortOrder: 0,
          },
          select: { id: true },
        }),
      )
      await expectForeignCentre404(app, 'post', url(DESK), {
        ...(await bodyFor(squash(1, '19:00'), { walkIn: WALK_IN })),
        addOns: [{ addOnId: foreignAddOn.id, quantity: 1 }],
      })
    })

    it('rejects an empty body, both or neither customer, a walk-in e-mail and server-decided fields', async () => {
      const empty = await create({})
      expect(empty.body).toEqual(
        invalid([
          'activityId must be a UUID',
          'resourceId must be a UUID',
          'startsAt and its end must lie in the years 2000-2100.',
          'startsAt must name its offset (Z or ±hh:mm).',
          'startsAt must be a valid ISO 8601 date string',
          'minutes must not be greater than 480',
          'minutes must not be less than 1',
          'minutes must be an integer number',
          'addOns must be an array',
          'addOns must contain no more than 30 elements',
          "All addOns's elements must be unique",
          'payment must be one of the following values: pay_later, at_desk',
          'Send exactly one of customerProfileId and walkIn.',
          'expectedFingerprint must be 64 lower-case hex digits.',
        ]),
      )
      const valid = await bodyFor(squash(1, '19:00'), { walkIn: WALK_IN })
      const both = await create({ ...valid, customerProfileId: PEOPLE_IDS.jihCustomer })
      expect(both.body).toEqual(invalid(['Send exactly one of customerProfileId and walkIn.']))
      const { walkIn: _walkIn, ...neither } = valid
      expect((await create(neither)).body).toEqual(invalid(['Send exactly one of customerProfileId and walkIn.']))
      const email = await create({ ...valid, walkIn: { ...WALK_IN, email: 'martin@example.com' } })
      expect(email.body).toEqual(invalid(['walkIn.property email should not exist']))
      const forged = {
        status: 'confirmed_paid',
        source: 'online',
        origin: 'native',
        createdByStaffId: receptionStaffId,
        bookerProfileId: PEOPLE_IDS.jihCustomer,
        orderId: PEOPLE_IDS.jihCustomer,
        payLater: true,
        priceMinor: 1,
        totalMinor: 1,
        amountMinor: 1,
        qrToken: 'x',
        holdExpiresAt: NOW,
        cancellationPolicyId: PEOPLE_IDS.jihCustomer,
        revision: 1,
      }
      const extras = await create({ ...valid, ...forged })
      expect(extras.body).toEqual(invalid(Object.keys(forged).map((key) => `property ${key} should not exist`)))
    })
  })

  describe(`[GET] ${PAY_LATER}`, () => {
    it('has the staff security matrix and 404 for foreign-centre staff', async () => {
      const query = `?activityId=${ACT.squash}&date=${D}`
      await expectStaffProtected(app, 'get', url(`${PAY_LATER}${query}`), { minRole: StaffRoleEnum.RECEPTION })
      const sever = await payLater({ activityId: ACT.squash, date: D }, 'test-sever-reception')
      expect({ status: sever.status, code: sever.body.code }).toEqual({ status: 404, code: 'NOT_FOUND' })
    })

    it('names the reason: none for a walk-in on Squash, the group, the trusted flag, the activity', async () => {
      const ask = async (customerProfileId?: string) => {
        const res = await payLater({
          activityId: ACT.squash,
          date: D,
          ...(customerProfileId ? { customerProfileId } : {}),
        })
        expect(res.status).toBe(200)
        expect(res.headers['cache-control']).toBe('no-store')
        return res.body as unknown
      }
      expect(await ask()).toEqual({ allowed: false, reason: null, groupName: null })
      expect(await ask(PEOPLE_IDS.jihWatch)).toEqual({ allowed: false, reason: null, groupName: null })
      expect(await ask(PEOPLE_IDS.jihCustomer)).toEqual({ allowed: true, reason: 'group', groupName: 'Členové' })
      expect(await ask(PEOPLE_IDS.jihTrusted)).toEqual({ allowed: true, reason: 'trusted', groupName: null })
      await onJih((tx) => tx.activity.update({ where: { id: ACT.squash }, data: { payLaterAllowed: true } }))
      try {
        expect(await ask()).toEqual({ allowed: true, reason: 'activity', groupName: null })
      } finally {
        await onJih((tx) => tx.activity.update({ where: { id: ACT.squash }, data: { payLaterAllowed: false } }))
      }
    })

    it("answers 404 for an unknown or another centre's activity or customer and 400 for a bad query", async () => {
      await expectForeignCentre404(app, 'get', url(`${PAY_LATER}?activityId=${ACT.severTennis}&date=${D}`))
      await expectForeignCentre404(
        app,
        'get',
        url(`${PAY_LATER}?activityId=${ACT.squash}&date=${D}&customerProfileId=${PEOPLE_IDS.severCustomer}`),
      )
      const bad = await payLater({ activityId: 'x', date: '2026-02-30', extra: '1' })
      expect(bad.body).toEqual(
        invalid([
          'property extra should not exist',
          'activityId must be a UUID',
          'date must be a calendar date YYYY-MM-DD.',
        ]),
      )
      const unknown = await payLater({
        activityId: ACT.squash,
        date: D,
        customerProfileId: PEOPLE_IDS.walkIn.replace('201', '999'),
      })
      expect({ status: unknown.status, body: unknown.body }).toEqual({ status: 404, body: RECORD_NOT_FOUND })
    })
  })
})
