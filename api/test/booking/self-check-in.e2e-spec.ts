import { INestApplication } from '@nestjs/common'
import { randomBytes } from 'node:crypto'
import request from 'supertest'

import { GroupMembershipSource } from '../../generated/prisma'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { PRICING_IDS } from '../../prisma/seed/pricing.seed'
import { createKioskToken } from '../../src/auth/authorization/kiosk-token'
import { CheckInService } from '../../src/booking/check-in/check-in.service'
import { CHECK_IN_PATH, LOOKUP_PATH, SELF_CHECK_IN_PATH } from '../../src/booking/config'
import { bookingChanged } from '../../src/booking/desk/booking-version'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { CentreResolver } from '../../src/tenancy/centre-resolver.service'
import { cardBooking, CardBookingInput, createCardTestApp, deskProfile, JIH } from '../customer-desk/card-fixtures'
import { getAuthHeader } from '../utils/auth.utils'
import { jihAt } from '../utils/booking.utils'
import { centreUrl, inCentre, OwnerTx } from '../utils/centre.utils'
import { freezeDate } from '../utils/clock.utils'
import { createSupportGrant, deleteSupportGrants } from '../utils/support.utils'
import { CHECK_INS, membership, paidOrder, participate, setCheckInMode } from './check-in-fixtures'
import {
  cancelActiveBookings,
  EVA,
  jihUrl,
  NOW,
  RECEPTION_BOOKINGS,
  seedEvaDebt,
  severBookingId,
} from './reception-fixtures'

const SEVER = CENTRE_IDS.sever
const URL = jihUrl(`/${SELF_CHECK_IN_PATH}`)
/** The clock's date (Tuesday 10 November 2026, 10:00 at jih). */
const TODAY = '2026-11-10'
const AT_11 = jihAt(TODAY, '11:00')
const AT_10 = jihAt(TODAY, '10:00')
const G = PRICING_IDS.groups

const conflict = (code: string, message: string, details?: string[]) => ({
  statusCode: 409,
  code,
  message,
  ...(details ? { details } : {}),
})
const OFF = conflict('SELF_CHECK_IN_OFF', 'Self check-in is turned off.')
const NEEDS_DESK = conflict('SELF_CHECK_IN_NEEDS_DESK', 'Please see the reception.')
const refused = (...details: string[]) =>
  conflict('CHECK_IN_NOT_ALLOWED', 'This booking cannot be checked in now.', details)
const UNAUTHORIZED = { statusCode: 401, code: 'UNAUTHORIZED', message: 'The kiosk is not paired.' }

/**
 * Check-in design §2.7, §5.5, §11 T7, §11.1 (CHK-0, XC-3): self check-in at a paired tablet, with what it writes, what it
 * refuses and how little it says.
 */
describe('SelfCheckInController', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let kioskId: string
  let token: string
  let staffId: string

  const onJih = <T>(fn: (tx: OwnerTx) => Promise<T>) => inCentre(db, JIH, fn)
  const scan = (qr: unknown, kiosk: string = token) =>
    request(app.getHttpServer()).post(URL).set({ 'X-Kiosk-Token': kiosk }).send({ qr })
  const setKiosk = (selfCheckInEnabled: boolean) =>
    onJih((tx) => tx.centreSettings.update({ where: { centreId: JIH }, data: { selfCheckInEnabled } }))
  const qrOf = async (id: string) =>
    (await onJih((tx) => tx.booking.findUniqueOrThrow({ where: { id }, select: { qrToken: true } }))).qrToken
  const scanBooking = async (id: string) => scan(await qrOf(id))
  /** A fresh desk profile with a booking at 11:00, its self person taking part. */
  const booking = (extra: Partial<CardBookingInput> = {}, name = { firstName: 'Karel', lastName: 'Novotný' }) =>
    onJih(async (tx) => {
      const profileId = await deskProfile(tx, { ...name, phoneE164: '+420731555044' })
      const made = await cardBooking(tx, {
        profileId,
        startsAt: AT_11,
        status: 'confirmed_paid',
        paid: true,
        ...extra,
      })
      await participate(tx, made.bookingId, profileId)
      return { profileId, ...made }
    })
  const stored = (id: string) =>
    onJih((tx) =>
      tx.booking.findUniqueOrThrow({
        where: { id },
        select: { status: true, version: true, updatedBy: true },
      }),
    )
  const attendanceOf = (bookingId: string) =>
    onJih(
      (tx) =>
        tx.$queryRaw<{ day: Date; method: string; staff_id: string | null; kiosk_id: string | null }[]>`
        SELECT day, method, staff_id, kiosk_id FROM checkin_attendance WHERE booking_id = ${bookingId}::uuid ORDER BY id`,
    )
  const checkInEvents = (bookingId: string) =>
    onJih((tx) =>
      tx.bookingEvent.findMany({
        where: { bookingId, toStatus: 'checked_in' },
        select: { fromStatus: true, actorKind: true, actorAccountId: true, details: true },
      }),
    )
  const expectNothingWritten = async (id: string, status = 'confirmed_paid') => {
    expect(await stored(id)).toEqual(expect.objectContaining({ status, version: 0 }))
    expect(await attendanceOf(id)).toEqual([])
    expect(await checkInEvents(id)).toEqual([])
  }
  const lastUsedAt = async () =>
    (await onJih((tx) => tx.checkInKiosk.findUniqueOrThrow({ where: { id: kioskId } }))).lastUsedAt
  const newKiosk = async (centreId: string, createdByStaffId: string, revokedAt: Date | null = null) => {
    const { token: raw, hash } = createKioskToken()
    const row = await inCentre(db, centreId, (tx) =>
      tx.checkInKiosk.create({ data: { centreId, tokenHash: hash, createdByStaffId, revokedAt } }),
    )
    return { id: row.id, token: raw }
  }

  beforeAll(async () => {
    ;({ app, db } = await createCardTestApp())
    staffId = (await db.staffMember.findFirstOrThrow({ where: { centreId: JIH } })).id
  })

  beforeEach(async () => {
    freezeDate(NOW)
    await onJih((tx) => tx.checkInKiosk.updateMany({ where: { revokedAt: null }, data: { revokedAt: new Date(NOW) } }))
    await setKiosk(true)
    ;({ id: kioskId, token } = await newKiosk(JIH, staffId))
  })

  afterEach(async () => {
    jest.useRealTimers()
    jest.restoreAllMocks()
    await cancelActiveBookings(db)
    await onJih((tx) => setCheckInMode(tx, 'when_needed'))
  })

  afterAll(async () => {
    await app.close()
  })

  describe(`[POST] /${SELF_CHECK_IN_PATH}`, () => {
    it('checks in: a first name only in the answer, attendance and event as the kiosk, no-store, no personal-data log', async () => {
      const { bookingId } = await booking()
      const res = await scanBooking(bookingId)
      expect(res.status).toBe(200)
      expect(res.headers['cache-control']).toBe('no-store')
      expect(res.body).toEqual({
        outcome: 'checked_in',
        firstName: 'Karel',
        activityName: 'Squash',
        resourceNames: ['Kurt 4'],
        startMinute: 660,
        endMinute: 720,
      })
      expect(JSON.stringify(res.body)).not.toContain('Novotný')
      expect(JSON.stringify(res.body)).not.toContain('731555044')

      expect(await stored(bookingId)).toEqual({ status: 'checked_in', version: 1, updatedBy: null })
      expect(await attendanceOf(bookingId)).toEqual([
        { day: new Date(`${TODAY}T00:00:00.000Z`), method: 'self_service', staff_id: null, kiosk_id: kioskId },
      ])
      expect(await checkInEvents(bookingId)).toEqual([
        {
          fromStatus: 'confirmed_paid',
          actorKind: 'customer',
          actorAccountId: null,
          details: { method: 'self_service', reasons: [], kioskId },
        },
      ])
      const logged = await onJih((tx) => tx.personalDataAccess.count({ where: { kind: 'booking_view' } }))
      expect(logged).toBe(0)
      const qr = await qrOf(bookingId)
      const events = await onJih((tx) => tx.bookingEvent.findMany({ where: { bookingId }, select: { details: true } }))
      expect(JSON.stringify(events)).not.toContain(qr)
      expect(JSON.stringify(events)).not.toContain(token)
    })

    it('shows a valid student status as nothing to do: a confirmation is no reason', async () => {
      const { bookingId, profileId } = await booking()
      await onJih((tx) =>
        membership(tx, {
          profileId,
          groupId: G.studenti,
          source: GroupMembershipSource.desk_verified,
          validFrom: '2026-01-01',
          validUntil: '2026-12-31',
        }),
      )
      expect((await scanBooking(bookingId)).body.outcome).toBe('checked_in')
    })

    it('answers already_checked_in for a repeat, writing nothing more, and after the end too', async () => {
      const { bookingId } = await booking()
      expect((await scanBooking(bookingId)).body.outcome).toBe('checked_in')
      const again = await scanBooking(bookingId)
      expect(again.status).toBe(200)
      expect(again.body).toEqual({
        outcome: 'already_checked_in',
        firstName: 'Karel',
        activityName: 'Squash',
        resourceNames: ['Kurt 4'],
        startMinute: 660,
        endMinute: 720,
      })
      expect(await stored(bookingId)).toEqual(expect.objectContaining({ version: 1 }))
      expect(await attendanceOf(bookingId)).toHaveLength(1)
      expect(await checkInEvents(bookingId)).toHaveLength(1)
      freezeDate(jihAt(TODAY, '13:00').toISOString())
      expect((await scanBooking(bookingId)).body.outcome).toBe('already_checked_in')
    })

    it('answers already_checked_in for a booking checked in at the desk', async () => {
      const { bookingId } = await booking()
      await request(app.getHttpServer())
        .post(jihUrl(`${RECEPTION_BOOKINGS}/${bookingId}/${CHECK_IN_PATH}`))
        .set(getAuthHeader('test-reception'))
        .send({ expectedVersion: 0, via: 'manual', siblings: [] })
        .expect(200)
      const res = await scanBooking(bookingId)
      expect({ status: res.status, outcome: res.body.outcome }).toEqual({
        status: 200,
        outcome: 'already_checked_in',
      })
      expect(await attendanceOf(bookingId)).toEqual([expect.objectContaining({ method: 'desk_manual' })])
    })

    describe('needs the desk', () => {
      const expectSeeReception = async (id: string, status = 'confirmed_paid') => {
        const res = await scanBooking(id)
        expect({ status: res.status, body: res.body }).toEqual({ status: 409, body: NEEDS_DESK })
        await expectNothingWritten(id, status)
      }

      it('unpaid: names neither the kind nor the amount', async () => {
        const { bookingId } = await booking({ status: 'confirmed_unpaid', paid: false, payLater: true })
        await expectSeeReception(bookingId, 'confirmed_unpaid')
      })

      it('benefit cards to verify: a kiosk cannot confirm them (benefit-cards design §2.5)', async () => {
        const { bookingId } = await booking({ status: 'confirmed_unpaid', paid: false, payLater: true })
        const use = await onJih(async (tx) => {
          const provider = await tx.benefitProvider.findFirstOrThrow({ where: { centreId: JIH, name: 'MultiSport' } })
          return tx.benefitCardUse.create({
            data: { centreId: JIH, bookingId, providerId: provider.id, cardsDeclared: 2, minutesPerCard: 30 },
          })
        })
        await expectSeeReception(bookingId, 'confirmed_unpaid')
        expect(
          (await onJih((tx) => tx.benefitCardUse.findUniqueOrThrow({ where: { id: use.id } }))).cardsUsed,
        ).toBeNull()
      })

      it('debt of the booker', async () => {
        await seedEvaDebt(db)
        const { bookingId } = await onJih(async (tx) => {
          const made = await cardBooking(tx, { profileId: EVA, startsAt: AT_11, status: 'confirmed_paid', paid: true })
          await participate(tx, made.bookingId, EVA)
          return made
        })
        await expectSeeReception(bookingId)
      })

      it('an expired document', async () => {
        const { bookingId, profileId } = await booking()
        await onJih((tx) =>
          membership(tx, {
            profileId,
            groupId: G.studenti,
            source: GroupMembershipSource.desk_verified,
            validFrom: '2025-01-01',
            validUntil: '2026-09-30',
          }),
        )
        await expectSeeReception(bookingId)
      })

      it('an unverified document', async () => {
        const { bookingId, profileId } = await booking()
        await onJih((tx) =>
          membership(tx, {
            profileId,
            groupId: G.studenti,
            source: 'customer_claimed',
            validFrom: '2026-01-01',
            validUntil: '2026-12-31',
          }),
        )
        await expectSeeReception(bookingId)
      })

      it('a reason blocks under `everyone` too, and nothing else does', async () => {
        await onJih((tx) => setCheckInMode(tx, 'everyone'))
        const unpaid = await booking({ status: 'confirmed_unpaid', paid: false, payLater: true })
        await expectSeeReception(unpaid.bookingId, 'confirmed_unpaid')
        await cancelActiveBookings(db)
        const paid = await booking()
        expect((await scanBooking(paid.bookingId)).body.outcome).toBe('checked_in')
      })
    })

    describe('the desk rules', () => {
      it('too early until 60 minutes before the start, with when it opens', async () => {
        const { bookingId } = await booking({ startsAt: jihAt(TODAY, '11:01') })
        const res = await scanBooking(bookingId)
        expect({ status: res.status, body: res.body }).toEqual({
          status: 409,
          body: refused('too_early', jihAt(TODAY, '10:01').toISOString()),
        })
        await expectNothingWritten(bookingId)
        freezeDate(jihAt(TODAY, '10:01').toISOString())
        expect((await scanBooking(bookingId)).body.outcome).toBe('checked_in')
      })

      it('ended from the end on, where the desk could still check in; open until just before it', async () => {
        const { bookingId } = await booking({ startsAt: AT_10, minutes: 30 })
        freezeDate(jihAt(TODAY, '10:30').toISOString())
        const res = await scanBooking(bookingId)
        expect({ status: res.status, body: res.body }).toEqual({ status: 409, body: refused('ended') })
        await expectNothingWritten(bookingId)
        freezeDate(new Date(jihAt(TODAY, '10:30').getTime() - 1).toISOString())
        expect((await scanBooking(bookingId)).body.outcome).toBe('checked_in')
      })

      it('completed and every booking no longer taking place', async () => {
        const completed = await booking({ status: 'completed', paid: false })
        expect((await scanBooking(completed.bookingId)).body).toEqual(refused('completed'))
        for (const extra of [
          { status: 'no_show', startsAt: jihAt(TODAY, '16:00') },
          { status: 'cancelled', startsAt: jihAt(TODAY, '12:00') },
          { status: 'expired', startsAt: jihAt(TODAY, '13:00') },
          { status: 'held', startsAt: jihAt(TODAY, '14:00'), holdExpiresAt: new Date(NOW) },
          { origin: 'imported_history', startsAt: jihAt(TODAY, '15:00') },
        ] as Partial<CardBookingInput>[]) {
          const { bookingId } = await booking({ paid: false, ...extra })
          const res = await scanBooking(bookingId)
          expect({ extra, status: res.status, body: res.body }).toEqual({
            extra,
            status: 409,
            body: refused('not_active'),
          })
        }
      })
    })

    describe('turned off', () => {
      it('409 SELF_CHECK_IN_OFF with the toggle off or the mode off, whatever the code, and writes nothing', async () => {
        const { bookingId } = await booking()
        const unknown = randomBytes(32).toString('base64url')
        await setKiosk(false)
        expect((await scanBooking(bookingId)).body).toEqual(OFF)
        expect((await scan(unknown)).body).toEqual(OFF)
        await onJih((tx) => setCheckInMode(tx, 'off'))
        expect((await scanBooking(bookingId)).body).toEqual(OFF)
        await expectNothingWritten(bookingId)
      })

      it('keeps the tablet paired: it works again once self check-in is on', async () => {
        const { bookingId } = await booking()
        await setKiosk(false)
        await scanBooking(bookingId).then((res) => {
          expect(res.status).toBe(409)
        })
        await setKiosk(true)
        expect((await scanBooking(bookingId)).body.outcome).toBe('checked_in')
      })
    })

    describe('the code', () => {
      it('404 for an unknown code and another centre’s (XC-3), which stays as it was', async () => {
        const unknown = await scan(randomBytes(32).toString('base64url'))
        expect({ status: unknown.status, code: unknown.body.code }).toEqual({ status: 404, code: 'NOT_FOUND' })
        const foreignId = await severBookingId(db)
        const foreign = await inCentre(db, SEVER, (tx) =>
          tx.booking.findUniqueOrThrow({ where: { id: foreignId }, select: { qrToken: true } }),
        )
        const res = await scan(foreign.qrToken)
        expect({ status: res.status, code: res.body.code }).toEqual({ status: 404, code: 'NOT_FOUND' })
        const after = await inCentre(db, SEVER, (tx) =>
          tx.booking.findUniqueOrThrow({ where: { id: foreignId }, select: { status: true, version: true } }),
        )
        expect(after).toEqual({ status: 'confirmed_unpaid', version: 0 })
      })

      it('400 for a code of the wrong shape, no code, and anything else in the body', async () => {
        for (const qr of ['short', 'x'.repeat(44), `${'x'.repeat(42)}!`, 7]) {
          const res = await scan(qr)
          expect({ qr, status: res.status, code: res.body.code }).toEqual({
            qr,
            status: 400,
            code: 'VALIDATION_FAILED',
          })
        }
        const send = (body: object) => request(app.getHttpServer()).post(URL).set({ 'X-Kiosk-Token': token }).send(body)
        expect((await send({})).status).toBe(400)
        const qr = 'x'.repeat(43)
        for (const property of ['firstName', 'bookingId', 'kioskId', 'status']) {
          const res = await send({ qr, [property]: 'x' })
          expect({ status: res.status, details: res.body.details }).toEqual({
            status: 400,
            details: [`property ${property} should not exist`],
          })
        }
      })
    })

    describe('sibling courts', () => {
      it('checks in the scanned court and every sibling at the same start, in one action', async () => {
        const { bookingIds } = await onJih((tx) => paidOrder(tx, [3, 4], AT_11))
        const [scanned, sibling] = bookingIds as [string, string]
        const res = await scanBooking(sibling)
        expect(res.status).toBe(200)
        expect(res.body.resourceNames).toEqual(['Kurt 4', 'Kurt 3'])
        for (const id of [scanned, sibling]) {
          expect(await stored(id)).toEqual(expect.objectContaining({ status: 'checked_in', version: 1 }))
          expect(await attendanceOf(id)).toHaveLength(1)
          expect(await checkInEvents(id)).toHaveLength(1)
        }
        const again = await scanBooking(scanned)
        expect(again.body).toEqual(
          expect.objectContaining({ outcome: 'already_checked_in', resourceNames: ['Kurt 3', 'Kurt 4'] }),
        )
      })

      it('leaves a sibling that has a reason, and answers only the courts it checked in', async () => {
        const { bookingIds } = await onJih((tx) => paidOrder(tx, [3, 4], AT_11, [4]))
        const [scanned, unpaid] = bookingIds as [string, string]
        const res = await scanBooking(scanned)
        expect(res.status).toBe(200)
        expect(res.body.resourceNames).toEqual(['Kurt 3'])
        expect(await stored(scanned)).toEqual(expect.objectContaining({ status: 'checked_in' }))
        expect(await stored(unpaid)).toEqual(expect.objectContaining({ status: 'confirmed_unpaid', version: 0 }))
        expect(await attendanceOf(unpaid)).toEqual([])
      })

      it('sends a scanned court with a reason to the desk, its reason-free sibling untouched', async () => {
        const { bookingIds } = await onJih((tx) => paidOrder(tx, [3, 4], AT_11, [3]))
        const [unpaid, free] = bookingIds as [string, string]
        expect((await scanBooking(unpaid)).body).toEqual(NEEDS_DESK)
        await expectNothingWritten(free)
      })

      it('leaves a court of the order at another start, and one that no longer takes place', async () => {
        const later = await onJih(async (tx) => {
          const order = await paidOrder(tx, [3, 4, 5], AT_11)
          const [, moved, gone] = order.bookingIds as [string, string, string]
          await tx.booking.update({
            where: { id: moved },
            data: { startsAt: jihAt(TODAY, '12:00'), endsAt: jihAt(TODAY, '13:00') },
          })
          await tx.booking.update({ where: { id: gone }, data: { status: 'cancelled' } })
          return order.bookingIds as [string, string, string]
        })
        const [scanned, moved, gone] = later
        const res = await scanBooking(scanned)
        expect(res.body.resourceNames).toEqual(['Kurt 3'])
        expect(await attendanceOf(moved)).toEqual([])
        expect(await attendanceOf(gone)).toEqual([])
        expect(await stored(moved)).toEqual(expect.objectContaining({ status: 'confirmed_paid' }))
      })
    })

    describe('a lost race', () => {
      it('re-reads in a new transaction: the writes of the lost attempt are gone', async () => {
        const { bookingId } = await booking()
        const service = app.get(CheckInService, { strict: false })
        const real = service.checkInCore.bind(service)
        const core = jest.spyOn(service, 'checkInCore').mockImplementationOnce(async (...args) => {
          await real(...args)
          throw bookingChanged(1)
        })
        const res = await scanBooking(bookingId)
        expect({ status: res.status, outcome: res.body.outcome }).toEqual({ status: 200, outcome: 'checked_in' })
        expect(core).toHaveBeenCalledTimes(2)
        expect(await stored(bookingId)).toEqual(expect.objectContaining({ status: 'checked_in', version: 1 }))
        expect(await attendanceOf(bookingId)).toHaveLength(1)
        expect(await checkInEvents(bookingId)).toHaveLength(1)
      })

      it('gives up after three attempts on a booking that keeps changing: 409 BOOKING_CHANGED, nothing written', async () => {
        const { bookingId, profileId } = await booking()
        // A live attendance the status does not explain: every attempt hits the unique index.
        await onJih(async (tx) => {
          const person = await tx.person.findFirstOrThrow({ where: { customerProfileId: profileId } })
          await tx.attendance.create({
            data: {
              centreId: JIH,
              bookingId,
              personId: person.id,
              day: new Date(`${TODAY}T00:00:00.000Z`),
              method: 'desk_manual',
              checkedInAt: new Date(NOW),
            },
          })
        })
        const core = jest.spyOn(app.get(CheckInService, { strict: false }), 'checkInCore')
        const res = await scanBooking(bookingId)
        expect({ status: res.status, code: res.body.code, details: res.body.details }).toEqual({
          status: 409,
          code: 'BOOKING_CHANGED',
          details: ['0'],
        })
        expect(core).toHaveBeenCalledTimes(3)
        expect(await stored(bookingId)).toEqual(expect.objectContaining({ status: 'confirmed_paid', version: 0 }))
      })
    })

    describe('lastUsedAt', () => {
      it('is written at most once a minute, by a refused scan too', async () => {
        expect(await lastUsedAt()).toBeNull()
        await scan('x'.repeat(43)).expect(404)
        const first = await lastUsedAt()
        expect(first).toEqual(new Date(NOW))
        const { bookingId } = await booking()
        freezeDate(new Date(new Date(NOW).getTime() + 59_999).toISOString())
        await scanBooking(bookingId).then((res) => {
          expect(res.status).toBe(200)
        })
        expect(await lastUsedAt()).toEqual(first)
        const later = new Date(new Date(NOW).getTime() + 60_000)
        freezeDate(later.toISOString())
        await scanBooking(bookingId).then((res) => {
          expect(res.status).toBe(200)
        })
        expect(await lastUsedAt()).toEqual(later)
      })

      it('is not written by a request that does not pass the guard, or by the wrong shape of a token', async () => {
        await scan('x'.repeat(43), createKioskToken().token).expect(401)
        expect(await lastUsedAt()).toBeNull()
      })
    })

    describe('security (§11.1)', () => {
      it('401 with no header, an unknown, revoked or foreign-centre token', async () => {
        const { bookingId } = await booking()
        const qr = await qrOf(bookingId)
        const send = (headers: Record<string, string>) =>
          request(app.getHttpServer()).post(URL).set(headers).send({ qr })
        const revoked = await newKiosk(JIH, staffId, new Date(NOW))
        const severStaff = await db.staffMember.findFirstOrThrow({ where: { centreId: SEVER } })
        const foreign = await newKiosk(SEVER, severStaff.id)
        try {
          const tries: Record<string, string>[] = [
            {},
            { 'X-Kiosk-Token': '' },
            { 'X-Kiosk-Token': createKioskToken().token },
            { 'X-Kiosk-Token': revoked.token },
            { 'X-Kiosk-Token': foreign.token },
          ]
          for (const headers of tries) {
            const res = await send(headers)
            expect({ status: res.status, body: res.body }).toEqual({ status: 401, body: UNAUTHORIZED })
          }
        } finally {
          await inCentre(db, SEVER, (tx) => tx.checkInKiosk.delete({ where: { id: foreign.id } }))
        }
        await expectNothingWritten(bookingId)
      })

      it('401 for a staff, customer or support JWT alone', async () => {
        const { bookingId } = await booking()
        const qr = await qrOf(bookingId)
        await createSupportGrant(db, 'active')
        try {
          for (const identity of [
            'test-reception',
            'test-centre-admin',
            'test-customer',
            'test-platform-admin',
          ] as const) {
            const res = await request(app.getHttpServer()).post(URL).set(getAuthHeader(identity)).send({ qr })
            expect({ identity, status: res.status, body: res.body }).toEqual({
              identity,
              status: 401,
              body: UNAUTHORIZED,
            })
          }
        } finally {
          await deleteSupportGrants(db)
        }
        await expectNothingWritten(bookingId)
      })

      it('a kiosk token opens no staff route: as a header or as a bearer token, 401', async () => {
        const { bookingId } = await booking()
        const qr = await qrOf(bookingId)
        const routes = [
          [jihUrl(`${CHECK_INS}/${LOOKUP_PATH}`), { qr }],
          [
            jihUrl(`${RECEPTION_BOOKINGS}/${bookingId}/${CHECK_IN_PATH}`),
            { expectedVersion: 0, via: 'qr', siblings: [] },
          ],
        ] as const
        for (const [url, body] of routes)
          for (const headers of [{ 'X-Kiosk-Token': token }, { Authorization: `Bearer ${token}` }]) {
            const res = await request(app.getHttpServer()).post(url).set(headers).send(body)
            expect({ url, status: res.status }).toEqual({ url, status: 401 })
          }
        await expectNothingWritten(bookingId)
      })

      it('answers the suspended centre’s 503', async () => {
        const setJihStatus = async (status: 'active' | 'suspended', suspendedAt: Date | null) => {
          await db.centre.update({ where: { id: JIH }, data: { status, suspendedAt } })
          app.get(CentreResolver).invalidate('jih')
        }
        await setJihStatus('suspended', new Date(NOW))
        try {
          const res = await scan('x'.repeat(43))
          expect({ status: res.status, code: res.body.code }).toEqual({ status: 503, code: 'CENTRE_SUSPENDED' })
        } finally {
          await setJihStatus('active', null)
        }
      })

      it('takes the token by the centre of the address: jih’s token on sever is unknown', async () => {
        const res = await request(app.getHttpServer())
          .post(centreUrl('sever', `/${SELF_CHECK_IN_PATH}`))
          .set({ 'X-Kiosk-Token': token })
          .send({ qr: 'x'.repeat(43) })
        expect({ status: res.status, body: res.body }).toEqual({ status: 401, body: UNAUTHORIZED })
      })
    })
  })
})
