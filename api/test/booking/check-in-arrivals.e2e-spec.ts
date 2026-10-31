import { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { TestUsername } from '../../prisma/seed/identities.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { StaffRoleEnum } from '../../src/auth/authorization/staff-role.enum'
import { ARRIVALS_PATH } from '../../src/booking/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { SETTLEMENT, Settlement } from '../../src/sales/settlement/settlement.port'
import { cardBooking, CardBookingInput, createCardTestApp, deskProfile, JIH } from '../customer-desk/card-fixtures'
import { getAuthHeader } from '../utils/auth.utils'
import { jihAt } from '../utils/booking.utils'
import { inCentre, OwnerTx } from '../utils/centre.utils'
import { freezeDate } from '../utils/clock.utils'
import { court } from '../utils/my-bookings.utils'
import { expectForeignCentre404, expectStaffProtected } from '../utils/security.utils'
import { createSupportGrant, deleteSupportGrants } from '../utils/support.utils'
import { CHECK_INS, setCheckInMode } from './check-in-fixtures'
import { EVA, jihUrl, NOW, seedEvaDebt, viewsOf } from './reception-fixtures'

const ARRIVALS = jihUrl(`${CHECK_INS}/${ARRIVALS_PATH}`)
/** The clock's date (Tuesday 10 November 2026, 10:00 at jih). */
const TODAY = '2026-11-10'
const MINUTE_MS = 60_000
const AT_NOW = new Date(NOW)

const minutesFromNow = (minutes: number) => new Date(AT_NOW.getTime() + minutes * MINUTE_MS)

interface Arrival {
  bookingId: string
  customerName: string
  status: string
  needsCheckIn: boolean
  checkedIn: boolean
}

/**
 * Check-in design §4.2, §5.2 (CHK-2): who is due at the desk now, or one customer's today. Names only, not a logged view.
 */
describe('CheckInController', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient

  const onJih = <T>(fn: (tx: OwnerTx) => Promise<T>) => inCentre(db, JIH, fn)
  const get = (query = '', identity: TestUsername = 'test-reception') =>
    request(app.getHttpServer()).get(`${ARRIVALS}${query}`).set(getAuthHeader(identity))
  const items = async (query = '') => {
    const res = await get(query)
    expect({ status: res.status, body: res.status === 200 ? null : res.body }).toEqual({ status: 200, body: null })
    return (res.body as { items: Arrival[] }).items
  }
  const ids = async (query = '') => (await items(query)).map((item) => item.bookingId)
  const named = (name: [string, string], input: Partial<CardBookingInput> & { startsAt: Date }) =>
    onJih(async (tx) => {
      const profileId = await deskProfile(tx, { firstName: name[0], lastName: name[1], phoneE164: null })
      const { bookingId } = await cardBooking(tx, { profileId, status: 'confirmed_unpaid', ...input })
      return { bookingId, profileId }
    })

  beforeAll(async () => {
    ;({ app, db } = await createCardTestApp())
  })

  beforeEach(() => {
    freezeDate(NOW)
  })

  afterEach(async () => {
    jest.useRealTimers()
    jest.restoreAllMocks()
    // A history import is immutable and blocks no time, so it stays.
    await onJih(async (tx) => {
      await tx.booking.updateMany({
        where: { origin: { not: 'imported_history' }, status: { notIn: ['cancelled', 'expired'] } },
        data: { status: 'cancelled', holdExpiresAt: null },
      })
      await setCheckInMode(tx, 'when_needed')
    })
  })

  afterAll(async () => {
    await app.close()
  })

  describe(`[GET] ${CHECK_INS}/${ARRIVALS_PATH}`, () => {
    it('has the staff security matrix, and no foreign staff or support gets through', async () => {
      await expectStaffProtected(app, 'get', ARRIVALS, { minRole: StaffRoleEnum.RECEPTION })
      const sever = await get('', 'test-sever-reception')
      expect({ status: sever.status, code: sever.body.code }).toEqual({ status: 404, code: 'NOT_FOUND' })
      try {
        await createSupportGrant(db, 'active')
        const support = await get('', 'test-platform-admin')
        expect({ status: support.status, code: support.body.code }).toEqual({ status: 404, code: 'NOT_FOUND' })
      } finally {
        await deleteSupportGrants(db)
      }
    })

    it('answers the whole row, no-store, and logs no personal-data view', async () => {
      const startsAt = minutesFromNow(30)
      const { bookingId } = await named(['Karel', 'Novotný'], { startsAt, payLater: true })
      const { orderId } = await onJih((tx) =>
        tx.booking.findUniqueOrThrow({ where: { id: bookingId }, select: { orderId: true } }),
      )
      const before = await viewsOf(db, 'booking_view')
      const res = await get()
      expect(res.status).toBe(200)
      expect(res.headers['cache-control']).toBe('no-store')
      expect(res.body).toEqual({
        mode: 'when_needed',
        serverNow: NOW,
        items: [
          {
            bookingId,
            orderId,
            date: TODAY,
            startMinute: 630,
            endMinute: 690,
            startsAt: startsAt.toISOString(),
            resourceName: 'Kurt 4',
            activityName: 'Squash',
            customerName: 'Karel Novotný',
            status: 'confirmed_unpaid',
            payment: { state: 'unpaid', outstandingMinor: 30_000 },
            benefit: null,
            needsCheckIn: true,
            checkedIn: false,
          },
        ],
      })
      expect(await viewsOf(db, 'booking_view')).toBe(before)
    })

    it('without a customer: from an hour before the start until the end', async () => {
      const ended = await named(['B', 'Skončil'], { startsAt: minutesFromNow(-60) })
      const running = await named(['A', 'Běží'], { startsAt: minutesFromNow(0), minutes: 60 })
      const atTheHour = await named(['C', 'Včas'], { startsAt: minutesFromNow(60), minutes: 1 })
      const tooEarly = await named(['D', 'Brzy'], { startsAt: minutesFromNow(61) })
      const list = await ids()
      expect(list).toEqual([running.bookingId, atTheHour.bookingId])
      expect(list).not.toContain(ended.bookingId)
      expect(list).not.toContain(tooEarly.bookingId)
    })

    it('orders the same start by name, whatever the id', async () => {
      const startsAt = minutesFromNow(15)
      const zdenek = await named(['Zdeněk', 'Adamec'], { startsAt: minutesFromNow(-300) })
      const cenek = await named(['Čeněk', 'Zelený'], { startsAt })
      // Kurt 4 holds one booking at a time: the first row moves to Kurt 5, at the same start.
      await onJih((tx) =>
        tx.booking.update({
          where: { id: zdenek.bookingId },
          data: { resourceId: court(5), startsAt, endsAt: minutesFromNow(75) },
        }),
      )
      expect(await ids()).toEqual([cenek.bookingId, zdenek.bookingId])
    })

    it('lists confirmed and checked-in bookings only, never a history import', async () => {
      const short = (minutes: number) => ({ startsAt: minutesFromNow(minutes), minutes: 1 })
      const unpaid = await named(['A', 'A'], short(1))
      const paid = await named(['B', 'B'], { ...short(2), status: 'confirmed_paid', paid: true })
      const checkedIn = await named(['C', 'C'], { ...short(3), status: 'checked_in' })
      await named(['D', 'D'], { ...short(4), status: 'completed' })
      await named(['E', 'E'], { ...short(5), status: 'no_show' })
      await named(['F', 'F'], { ...short(6), status: 'cancelled' })
      await named(['G', 'G'], { ...short(7), status: 'held', holdExpiresAt: minutesFromNow(5) })
      await named(['H', 'H'], { ...short(8), origin: 'imported_history' })
      expect((await items()).map(({ bookingId, status, checkedIn: done }) => ({ bookingId, status, done }))).toEqual([
        { bookingId: unpaid.bookingId, status: 'confirmed_unpaid', done: false },
        { bookingId: paid.bookingId, status: 'confirmed_paid', done: false },
        { bookingId: checkedIn.bookingId, status: 'checked_in', done: true },
      ])
    })

    it('needsCheckIn and the payment follow one evaluation; everyone needs it under everyone', async () => {
      const unpaid = await named(['A', 'Dluží'], { startsAt: minutesFromNow(-50), minutes: 55 })
      const paid = await named(['B', 'Zaplatil'], {
        startsAt: minutesFromNow(10),
        status: 'confirmed_paid',
        paid: true,
      })
      expect(await items()).toEqual([
        expect.objectContaining({
          bookingId: unpaid.bookingId,
          needsCheckIn: true,
          payment: { state: 'unpaid', outstandingMinor: 30_000 },
        }),
        expect.objectContaining({
          bookingId: paid.bookingId,
          needsCheckIn: false,
          payment: { state: 'paid', outstandingMinor: 0 },
        }),
      ])
      await onJih((tx) => setCheckInMode(tx, 'everyone'))
      const res = await get()
      expect(res.body.mode).toBe('everyone')
      expect((res.body.items as Arrival[]).map((item) => item.needsCheckIn)).toEqual([true, true])
    })

    it('debt puts a paid booking of a debtor on the list as needing the desk', async () => {
      await seedEvaDebt(db)
      const { bookingId } = await onJih((tx) =>
        cardBooking(tx, { profileId: EVA, startsAt: minutesFromNow(10), status: 'confirmed_paid', paid: true }),
      )
      expect(await items()).toEqual([expect.objectContaining({ bookingId, needsCheckIn: true })])
    })

    it('stops at 50 rows, reading the settlement a fixed number of times', async () => {
      const settlement = app.get<Settlement>(SETTLEMENT)
      const settled = jest.spyOn(settlement, 'settledByBooking')
      const debt = jest.spyOn(settlement, 'otherDebtMany')
      const profileId = await onJih((tx) => deskProfile(tx, { firstName: 'Hodně', lastName: 'Krát', phoneE164: null }))
      await onJih(async (tx) => {
        for (let i = 0; i < 51; i++)
          await cardBooking(tx, { profileId, startsAt: minutesFromNow(i), minutes: 1, status: 'confirmed_unpaid' })
      })
      expect(await ids()).toHaveLength(50)
      expect(settled).toHaveBeenCalledTimes(2)
      expect(debt).toHaveBeenCalledTimes(1)
    })

    describe('with customerProfileId', () => {
      it('answers that profile only, its whole local today, in the same statuses, at most 10', async () => {
        const { bookingId: morning, profileId } = await named(['Iva', 'Malá'], {
          startsAt: jihAt(TODAY, '00:00'),
          minutes: 30,
        })
        const add = (input: Partial<CardBookingInput> & { startsAt: Date }) =>
          onJih((tx) => cardBooking(tx, { profileId, status: 'confirmed_unpaid', ...input }))
        const evening = await add({ startsAt: jihAt(TODAY, '23:00'), minutes: 60 })
        await add({ startsAt: jihAt(TODAY, '21:00'), status: 'cancelled' })
        await add({ startsAt: jihAt('2026-11-11', '00:00') })
        await add({ startsAt: jihAt('2026-11-09', '23:00') })
        await named(['Jiný', 'Zákazník'], { startsAt: jihAt(TODAY, '08:00') })
        expect(await ids(`?customerProfileId=${profileId}`)).toEqual([morning, evening.bookingId])
        for (let i = 0; i < 10; i++) await add({ startsAt: jihAt(TODAY, `${String(10 + i)}:00`), minutes: 5 })
        expect(await ids(`?customerProfileId=${profileId}`)).toHaveLength(10)
      })

      it('answers 409 CUSTOMER_MERGED with the survivor for a merged profile', async () => {
        const merged = await onJih(async (tx) => {
          const id = await deskProfile(tx, { firstName: 'Eva', lastName: 'Duplicitní', phoneE164: null })
          await tx.customerProfile.update({ where: { id }, data: { mergedIntoId: EVA, mergedAt: AT_NOW } })
          return id
        })
        const res = await get(`?customerProfileId=${merged}`)
        expect({ status: res.status, body: res.body }).toEqual({
          status: 409,
          body: {
            statusCode: 409,
            code: 'CUSTOMER_MERGED',
            message: 'This customer was merged into another profile.',
            details: [EVA],
          },
        })
      })

      it('answers 404 for a foreign or unknown profile, 400 for a malformed id or an unknown field', async () => {
        await expectForeignCentre404(app, 'get', `${ARRIVALS}?customerProfileId=${PEOPLE_IDS.severCustomer}`)
        await expectForeignCentre404(app, 'get', `${ARRIVALS}?customerProfileId=00000000-0000-4000-8000-00000000dead`)
        const malformed = await get('?customerProfileId=nope')
        expect({ status: malformed.status, code: malformed.body.code, details: malformed.body.details }).toEqual({
          status: 400,
          code: 'VALIDATION_FAILED',
          details: ['customerProfileId must be a UUID'],
        })
        const extra = await get('?status=checked_in')
        expect(extra.body.details).toEqual(['property status should not exist'])
      })
    })

    it('answers 409 CHECK_IN_OFF under the off mode, with or without a customer', async () => {
      await onJih((tx) => setCheckInMode(tx, 'off'))
      for (const query of ['', `?customerProfileId=${EVA}`]) {
        const res = await get(query)
        expect({ status: res.status, code: res.body.code }).toEqual({ status: 409, code: 'CHECK_IN_OFF' })
      }
    })
  })
})
