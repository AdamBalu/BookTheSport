import { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { PRICING_IDS } from '../../prisma/seed/pricing.seed'
import { StaffRoleEnum } from '../../src/auth/authorization/staff-role.enum'
import { SUMMARIES_MAX, SUMMARIES_PATH, SUMMARY_PATH } from '../../src/booking/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { cardBooking, createCardTestApp, JIH, plusHours } from '../customer-desk/card-fixtures'
import { getAuthHeader } from '../utils/auth.utils'
import { jihAt } from '../utils/booking.utils'
import { inCentre, OwnerTx } from '../utils/centre.utils'
import { freezeDate } from '../utils/clock.utils'
import { expectForeignCentre404, expectStaffProtected } from '../utils/security.utils'
import {
  cancelActiveBookings,
  D,
  EVA,
  expectNoForeignStaffOrSupport,
  jihUrl,
  NOW,
  RECEPTION_BOOKINGS,
  seedEvaDebt,
  severBookingId,
  viewsOf,
} from './reception-fixtures'

const G = PRICING_IDS.groups
const summaryUrl = (id: string) => jihUrl(`${RECEPTION_BOOKINGS}/${id}/${SUMMARY_PATH}`)

describe('ReceptionBookingsController', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let receptionStaffId: string

  const onJih = <T>(fn: (tx: OwnerTx) => Promise<T>) => inCentre(db, JIH, fn)
  const summary = async (id: string) => {
    const res = await request(app.getHttpServer()).get(summaryUrl(id)).set(getAuthHeader('test-reception'))
    expect({ status: res.status, body: res.status === 200 ? undefined : res.body }).toEqual({
      status: 200,
      body: undefined,
    })
    return res.body as Record<string, unknown>
  }
  const evaBooking = (startsAt: Date, extra: Partial<Parameters<typeof cardBooking>[1]> = {}) =>
    onJih((tx) => cardBooking(tx, { profileId: EVA, startsAt, status: 'confirmed_unpaid', ...extra }))
  const note = (text: string, createdAt: string) =>
    onJih((tx) =>
      tx.customerNote.create({
        data: {
          centreId: JIH,
          customerProfileId: EVA,
          authorStaffId: receptionStaffId,
          text,
          createdAt: new Date(createdAt),
        },
      }),
    )

  beforeAll(async () => {
    ;({ app, db } = await createCardTestApp())
    await seedEvaDebt(db)
    receptionStaffId = (
      await onJih((tx) =>
        tx.staffMember.findFirstOrThrow({ where: { userAccount: { email: { startsWith: 'test-reception@' } } } }),
      )
    ).id
    // Three live notes and a deleted one: the card shows the newest two and counts the live ones.
    await note('Chce kurt u okna', '2026-10-01T09:00:00.000Z')
    await note('Preferuje kurt 6', '2026-10-02T09:00:00.000Z')
    await note('Platí vždy hotově', '2026-10-03T09:00:00.000Z')
    const deleted = await note('Smazaná poznámka', '2026-10-04T09:00:00.000Z')
    await onJih((tx) => tx.customerNote.softDelete({ id: deleted.id }))
  })

  beforeEach(() => {
    freezeDate(NOW)
  })

  afterEach(async () => {
    jest.useRealTimers()
    await cancelActiveBookings(db)
  })

  afterAll(async () => {
    await app.close()
  })

  describe(`[POST] ${RECEPTION_BOOKINGS}/${SUMMARIES_PATH}`, () => {
    const summariesUrl = jihUrl(`${RECEPTION_BOOKINGS}/${SUMMARIES_PATH}`)
    const post = (ids: unknown, identity: Parameters<typeof getAuthHeader>[0] = 'test-reception') =>
      request(app.getHttpServer()).post(summariesUrl).set(getAuthHeader(identity)).send({ ids })

    it('has the staff security matrix; foreign staff and foreign bookings get nothing', async () => {
      const { bookingId } = await evaBooking(jihAt(D, '19:00'))
      await expectStaffProtected(app, 'post', summariesUrl, { minRole: StaffRoleEnum.RECEPTION })
      const sever = await post([bookingId], 'test-sever-reception')
      expect({ status: sever.status, code: sever.body.code }).toEqual({ status: 404, code: 'NOT_FOUND' })
      const foreign = await post([await severBookingId(db)])
      expect({ status: foreign.status, body: foreign.body }).toEqual({ status: 200, body: [] })
    })

    it('answers what the card reads, in the order asked, no-store, leaving out what is not a live booking', async () => {
      const first = await evaBooking(jihAt(D, '19:00'), { payLater: true })
      const second = await evaBooking(jihAt(D, '20:00'))
      const gone = '00000000-0000-4000-8000-000000000000'
      const res = await post([second.bookingId, gone, first.bookingId])

      expect(res.status).toBe(200)
      expect(res.headers['cache-control']).toBe('no-store')
      expect(res.body).toEqual([await summary(second.bookingId), await summary(first.bookingId)])
    })

    it('logs no view: only the card a person sees does', async () => {
      const { bookingId } = await evaBooking(jihAt(D, '19:00'))
      const before = await viewsOf(db, 'hover_view')
      expect((await post([bookingId])).status).toBe(200)
      expect(await viewsOf(db, 'hover_view')).toBe(before)
    })

    it('asks for at least one and at most the cap of valid ids', async () => {
      const id = '00000000-0000-4000-8000-000000000000'
      expect((await post([])).status).toBe(400)
      expect((await post(['not-a-uuid'])).status).toBe(400)
      expect((await post(Array.from({ length: SUMMARIES_MAX + 1 }, () => id))).status).toBe(400)
    })
  })

  describe(`[GET] ${RECEPTION_BOOKINGS}/:bookingId/${SUMMARY_PATH}`, () => {
    it('has the staff security matrix, and no foreign staff, support or foreign booking gets through', async () => {
      const { bookingId } = await evaBooking(jihAt(D, '19:00'))
      await expectStaffProtected(app, 'get', summaryUrl(bookingId), { minRole: StaffRoleEnum.RECEPTION })
      await expectNoForeignStaffOrSupport(app, db, summaryUrl(bookingId))
      await expectForeignCentre404(app, 'get', summaryUrl(await severBookingId(db)))
    })

    it('shows the booker, the groups of the booking date, the money, the debt and the newest live notes, no-store', async () => {
      const { bookingId } = await evaBooking(jihAt(D, '19:00'), { payLater: true })
      const res = await request(app.getHttpServer()).get(summaryUrl(bookingId)).set(getAuthHeader('test-reception'))

      expect(res.status).toBe(200)
      expect(res.headers['cache-control']).toBe('no-store')
      expect(res.body).toEqual({
        bookingId,
        passUse: null,
        customer: { id: EVA, name: 'Eva Svobodová', phoneE164: '+420605987654', hasAccount: false },
        groups: [{ name: 'Studenti', joinRule: 'desk_verified', validUntil: '2026-12-31' }],
        booking: { date: D, startMinute: 1140, endMinute: 1200, resourceName: 'Kurt 4', activityName: 'Squash' },
        status: 'confirmed_unpaid',
        holdExpiresAt: null,
        payment: {
          state: 'unpaid',
          totalMinor: 30_000,
          settledMinor: 0,
          paidMinor: 0,
          outstandingMinor: 30_000,
          payLater: true,
        },
        benefit: null,
        debtMinor: 15_000,
        standing: null,
        notes: [
          { text: 'Platí vždy hotově', authorName: 'Test R.', createdAt: '2026-10-03T09:00:00.000Z' },
          { text: 'Preferuje kurt 6', authorName: 'Test R.', createdAt: '2026-10-02T09:00:00.000Z' },
        ],
        noteCount: 3,
        checkIn: { allowed: false },
      })
    })

    it('takes the groups valid on the booking date, not today, by the groups sort order', async () => {
      // Členové from 1 December only; Senioři valid today but ending the day before the booking (Studenti: the seed).
      const rows = await onJih(async (tx) => {
        const base = { centreId: JIH, customerProfileId: EVA, source: 'manual' as const }
        return Promise.all([
          tx.customerGroupMembership.create({
            data: { ...base, groupId: G.clenove, validFrom: new Date('2026-12-01'), validUntil: null },
          }),
          tx.customerGroupMembership.create({
            data: {
              ...base,
              groupId: G.seniori,
              validFrom: new Date('2026-01-01'),
              validUntil: new Date('2026-11-11'),
            },
          }),
        ])
      })
      try {
        const december = await evaBooking(jihAt('2026-12-03', '19:00'))
        expect((await summary(december.bookingId)).groups).toEqual([
          { name: 'Studenti', joinRule: 'desk_verified', validUntil: '2026-12-31' },
          { name: 'Členové', joinRule: 'manual', validUntil: null },
        ])
        const thursday = await evaBooking(jihAt(D, '19:00'))
        expect((await summary(thursday.bookingId)).groups).toEqual([
          { name: 'Studenti', joinRule: 'desk_verified', validUntil: '2026-12-31' },
        ])
      } finally {
        await onJih((tx) =>
          tx.customerGroupMembership.updateMany({
            where: { id: { in: rows.map((row) => row.id) } },
            data: { revokedAt: new Date('2026-11-01T00:00:00.000Z') },
          }),
        )
      }
    })

    it('names the standing: blocked wins over the online limit', async () => {
      const { bookingId } = await evaBooking(jihAt(D, '19:00'))
      // A second strike reaches jih's limit of 2.
      await onJih((tx) =>
        cardBooking(tx, {
          profileId: EVA,
          startsAt: new Date('2026-11-02T17:00:00.000Z'),
          status: 'cancelled',
          fee: { kind: 'cancellation_fee', amountMinor: 0, dueMinor: null, at: new Date('2026-11-02T09:00:00.000Z') },
        }),
      )
      expect((await summary(bookingId)).standing).toBe('limited')
      try {
        await onJih((tx) =>
          tx.customerProfile.update({
            where: { id: EVA },
            data: { blockedAt: new Date(NOW), blockReason: 'Neplatí.', blockedByStaffId: receptionStaffId },
          }),
        )
        expect((await summary(bookingId)).standing).toBe('blocked')
      } finally {
        await onJih((tx) =>
          tx.customerProfile.update({
            where: { id: EVA },
            data: { blockedAt: null, blockReason: null, blockedByStaffId: null },
          }),
        )
      }
    })

    it('shows a hold with its expiry and a paid booking as settled', async () => {
      const held = await evaBooking(jihAt(D, '19:00'), {
        status: 'held',
        holdExpiresAt: plusHours(new Date(NOW), 0.25),
      })
      expect(await summary(held.bookingId)).toEqual(
        expect.objectContaining({ status: 'held', holdExpiresAt: '2026-11-10T09:15:00.000Z' }),
      )
      const paid = await evaBooking(jihAt(D, '20:00'), { paid: true })
      expect((await summary(paid.bookingId)).payment).toEqual({
        state: 'paid',
        totalMinor: 30_000,
        settledMinor: 30_000,
        paidMinor: 30_000,
        outstandingMinor: 0,
        payLater: false,
      })
    })

    it('writes one hover_view per staff member and customer per 5 minutes, apart from the panel', async () => {
      freezeDate('2026-11-10T12:00:00.000Z')
      const { bookingId } = await evaBooking(jihAt(D, '19:00'))
      const before = await viewsOf(db, 'hover_view')
      const panelsBefore = await viewsOf(db, 'booking_view')

      await summary(bookingId)
      await summary(bookingId)
      expect(await viewsOf(db, 'hover_view')).toBe(before + 1)
      freezeDate('2026-11-10T12:05:01.000Z')
      await summary(bookingId)
      expect(await viewsOf(db, 'hover_view')).toBe(before + 2)
      expect(await viewsOf(db, 'booking_view')).toBe(panelsBefore)
    })
  })
})
