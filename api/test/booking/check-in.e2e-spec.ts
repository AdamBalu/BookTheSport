import { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { TestUsername } from '../../prisma/seed/identities.seed'
import { StaffRoleEnum } from '../../src/auth/authorization/staff-role.enum'
import { CHECK_IN_PATH, SUMMARY_PATH, UNDO_PATH } from '../../src/booking/config'
import { CustomerProfileLock } from '../../src/customer/profile-lock'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { cardBooking, CardBookingInput, createCardTestApp, deskProfile, JIH } from '../customer-desk/card-fixtures'
import { accountIdOf, getAuthHeader } from '../utils/auth.utils'
import { jihAt } from '../utils/booking.utils'
import { inCentre, OwnerTx } from '../utils/centre.utils'
import { freezeDate } from '../utils/clock.utils'
import { ownerOrder, UNKNOWN_BOOKING } from '../utils/my-bookings.utils'
import { expectForeignCentre404, expectStaffProtected } from '../utils/security.utils'
import { createSupportGrant, deleteSupportGrants } from '../utils/support.utils'
import { participate, setCheckInMode } from './check-in-fixtures'
import { cancelActiveBookings, jihUrl, NOW, RECEPTION_BOOKINGS, severBookingId } from './reception-fixtures'

/** The clock's date (Tuesday 10 November 2026, 10:00 at jih). */
const TODAY = '2026-11-10'
const AT_11 = jihAt(TODAY, '11:00')

const checkInUrl = (id: string) => jihUrl(`${RECEPTION_BOOKINGS}/${id}/${CHECK_IN_PATH}`)
const undoUrl = (id: string) => jihUrl(`${RECEPTION_BOOKINGS}/${id}/${CHECK_IN_PATH}/${UNDO_PATH}`)

const conflict = (code: string, message: string, details: string[]) => ({ statusCode: 409, code, message, details })
const changed = (version: number) =>
  conflict('BOOKING_CHANGED', 'The booking has changed since it was shown.', [String(version)])
const refused = (...details: string[]) =>
  conflict('CHECK_IN_NOT_ALLOWED', 'This booking cannot be checked in now.', details)
const CHECK_IN_OFF = { statusCode: 409, code: 'CHECK_IN_OFF', message: 'Check-in is switched off at this centre.' }

/**
 * Check-in design §2.3, §2.6, §5.3 (CHK-2, CHK-3, BKG-10, XC-25): the desk's check-in and its undo, with what each
 * writes, and the calendar's previews of them.
 */
describe('CheckInController', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let receptionAccount: string
  let receptionStaff: string

  const onJih = <T>(fn: (tx: OwnerTx) => Promise<T>) => inCentre(db, JIH, fn)
  const checkIn = (id: string, body: object, identity: TestUsername = 'test-reception') =>
    request(app.getHttpServer()).post(checkInUrl(id)).set(getAuthHeader(identity)).send(body)
  const undo = (id: string, body: object, identity: TestUsername = 'test-reception') =>
    request(app.getHttpServer()).post(undoUrl(id)).set(getAuthHeader(identity)).send(body)
  const manual = (expectedVersion = 0) => ({ expectedVersion, via: 'manual', siblings: [] })
  /** A fresh desk profile (no debt, no groups) with a booking at 11:00 and its self person as the participant. */
  const booking = (extra: Partial<CardBookingInput> = {}) =>
    onJih(async (tx) => {
      const profileId = await deskProfile(tx, { firstName: 'Karel', lastName: 'Novotný', phoneE164: null })
      const made = await cardBooking(tx, { profileId, startsAt: AT_11, status: 'confirmed_unpaid', ...extra })
      await participate(tx, made.bookingId, profileId)
      return { profileId, ...made }
    })
  const paid = () => booking({ status: 'confirmed_paid', paid: true })
  /** Two courts of one order at 11:00, each with the self person. */
  const twoCourts = () =>
    onJih(async (tx) => {
      const profileId = await deskProfile(tx, { firstName: 'Iva', lastName: 'Malá', phoneE164: null })
      const order = await ownerOrder(tx, {
        profileId,
        courts: [3, 4],
        startsAt: AT_11,
        endsAt: jihAt(TODAY, '12:00'),
        lineMinor: 1,
      })
      for (const id of order.bookingIds) await participate(tx, id, profileId)
      return { profileId, ids: order.bookingIds as [string, string] }
    })
  const stored = (id: string) =>
    onJih((tx) =>
      tx.booking.findUniqueOrThrow({
        where: { id },
        select: { status: true, version: true, updatedBy: true },
      }),
    )
  /** Live and undone alike: `findMany` of the extension hides the undone ones. */
  const attendance = (bookingId: string) =>
    onJih(
      (tx) =>
        tx.$queryRaw<{ day: Date; method: string; staff_id: string | null; deleted_at: Date | null }[]>`
        SELECT day, method, staff_id, deleted_at FROM checkin_attendance
        WHERE booking_id = ${bookingId}::uuid ORDER BY id`,
    )
  const statusEvents = (bookingId: string) =>
    onJih((tx) =>
      tx.bookingEvent.findMany({
        where: { bookingId, OR: [{ toStatus: 'checked_in' }, { fromStatus: 'checked_in' }] },
        select: { fromStatus: true, toStatus: true, actorKind: true, actorAccountId: true, details: true },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      }),
    )
  const panel = async (id: string) =>
    (
      await request(app.getHttpServer())
        .get(jihUrl(`${RECEPTION_BOOKINGS}/${id}`))
        .set(getAuthHeader('test-reception'))
        .expect(200)
    ).body

  beforeAll(async () => {
    ;({ app, db } = await createCardTestApp())
    receptionAccount = await accountIdOf(db, 'test-reception')
    receptionStaff = (
      await db.staffMember.findFirstOrThrow({ where: { centreId: JIH, userAccountId: receptionAccount } })
    ).id
  })

  beforeEach(() => {
    freezeDate(NOW)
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

  describe(`[POST] ${RECEPTION_BOOKINGS}/:bookingId/${CHECK_IN_PATH}`, () => {
    it('has the staff security matrix, and no foreign staff, support or foreign id gets through (XC-3)', async () => {
      const { bookingId } = await booking()
      await expectStaffProtected(app, 'post', checkInUrl(bookingId), { minRole: StaffRoleEnum.RECEPTION })
      const sever = await checkIn(bookingId, manual(), 'test-sever-reception')
      expect({ status: sever.status, code: sever.body.code }).toEqual({ status: 404, code: 'NOT_FOUND' })
      try {
        await createSupportGrant(db, 'active')
        const support = await checkIn(bookingId, manual(), 'test-platform-admin')
        expect({ status: support.status, code: support.body.code }).toEqual({ status: 404, code: 'NOT_FOUND' })
      } finally {
        await deleteSupportGrants(db)
      }
      const severId = await severBookingId(db)
      await expectForeignCentre404(app, 'post', checkInUrl(severId), manual())
      await expectForeignCentre404(app, 'post', checkInUrl(UNKNOWN_BOOKING), manual())
      await expectForeignCentre404(app, 'post', checkInUrl(bookingId), {
        ...manual(),
        siblings: [{ bookingId: severId, expectedVersion: 0 }],
      })
      expect((await stored(bookingId)).status).toBe('confirmed_unpaid')
    })

    it('validates the body and rejects every forged field', async () => {
      const { bookingId } = await booking()
      const asError = (res: request.Response) => ({ status: res.status, details: res.body.details as string[] })
      const invalid = (details: string[]) => ({ status: 400, details })
      expect(asError(await checkIn(bookingId, {}))).toEqual(
        invalid([
          'via must be one of the following values: qr, manual',
          'siblings must not repeat a booking',
          'siblings must contain no more than 7 elements',
          'siblings must be an array',
          'expectedVersion must not be less than 0',
          'expectedVersion must be an integer number',
        ]),
      )
      const forged = { status: 'checked_in', method: 'desk_scan', staffId: 'x', kioskId: 'x', day: 'x' }
      expect(
        asError(await checkIn(bookingId, { ...manual(), ...forged, checkedInAt: 'x', bookingIds: [], force: true })),
      ).toEqual(
        invalid(
          ['status', 'method', 'staffId', 'kioskId', 'day', 'checkedInAt', 'bookingIds', 'force'].map(
            (name) => `property ${name} should not exist`,
          ),
        ),
      )
      const sibling = { bookingId: UNKNOWN_BOOKING, expectedVersion: 0 }
      const upper = { ...sibling, bookingId: UNKNOWN_BOOKING.toUpperCase() }
      expect(asError(await checkIn(bookingId, { ...manual(), siblings: [sibling, upper] }))).toEqual(
        invalid(['siblings must not repeat a booking']),
      )
      const many = Array.from({ length: 8 }, (_, i) => ({
        bookingId: `00000000-0000-4000-8000-00000000000${String(i)}`,
        expectedVersion: 0,
      }))
      expect(asError(await checkIn(bookingId, { ...manual(), siblings: many }))).toEqual(
        invalid(['siblings must contain no more than 7 elements']),
      )
      expect(asError(await checkIn(bookingId, { ...manual(), siblings: [{ bookingId: 'x' }] }))).toEqual(
        invalid([
          'siblings.0.bookingId must be a UUID',
          'siblings.0.expectedVersion must not be less than 0',
          'siblings.0.expectedVersion must be an integer number',
        ]),
      )
      const self = await checkIn(bookingId, { ...manual(), siblings: [{ bookingId, expectedVersion: 0 }] })
      expect({ status: self.status, code: self.body.code }).toEqual({ status: 400, code: 'VALIDATION_FAILED' })
      const notUuid = await checkIn('pay-later', manual())
      expect({ status: notUuid.status, code: notUuid.body.code }).toEqual({ status: 400, code: 'VALIDATION_FAILED' })
      expect(await stored(bookingId)).toEqual({ status: 'confirmed_unpaid', version: 0, updatedBy: null })
    })

    it('checks in despite what needs the desk: the status, one attendance, the event, no e-mail, no-store', async () => {
      const { bookingId } = await booking({ payLater: true })
      const res = await checkIn(bookingId, manual())

      expect(res.status).toBe(200)
      expect(res.headers['cache-control']).toBe('no-store')
      expect(res.body).toMatchObject({
        bookingId,
        version: 1,
        status: 'checked_in',
        via: 'manual',
        mode: 'when_needed',
        customer: { name: 'Karel Novotný' },
        state: { allowed: false, reason: 'already_checked_in', opensAt: null },
        reasons: [{ kind: 'unpaid', amountMinor: 30_000, payLater: true }],
        checkedIn: { at: NOW, method: 'desk_manual', byName: expect.any(String) },
        undo: { allowed: true, reason: null },
        siblings: [],
      })
      expect(await stored(bookingId)).toEqual({ status: 'checked_in', version: 1, updatedBy: receptionAccount })
      expect(await attendance(bookingId)).toEqual([
        {
          day: new Date(`${TODAY}T00:00:00.000Z`),
          method: 'desk_manual',
          staff_id: receptionStaff,
          deleted_at: null,
        },
      ])
      expect(await statusEvents(bookingId)).toEqual([
        {
          fromStatus: 'confirmed_unpaid',
          toStatus: 'checked_in',
          actorKind: 'staff',
          actorAccountId: receptionAccount,
          details: { method: 'desk_manual', reasons: ['unpaid'] },
        },
      ])
      const outbox = await onJih((tx) => tx.notificationOutbox.count({ where: { dedupeKey: { contains: bookingId } } }))
      expect(outbox).toBe(0)
    })

    it('records a scanned code as desk_scan and echoes the way in; the code is in no row', async () => {
      const { bookingId } = await paid()
      const res = await checkIn(bookingId, { ...manual(), via: 'qr' })
      expect(res.status).toBe(200)
      expect(res.body).toMatchObject({ via: 'qr', reasons: [], checkedIn: { method: 'desk_scan' } })
      expect((await attendance(bookingId))[0]?.method).toBe('desk_scan')
      const [event] = await statusEvents(bookingId)
      expect(event?.details).toEqual({ method: 'desk_scan', reasons: [] })
      const { qrToken } = await onJih((tx) =>
        tx.booking.findUniqueOrThrow({ where: { id: bookingId }, select: { qrToken: true } }),
      )
      expect(JSON.stringify(res.body)).not.toContain(qrToken)
    })

    it('writes one attendance per participant', async () => {
      const { bookingId } = await booking()
      await onJih(async (tx) => {
        const { bookerProfileId } = await tx.booking.findUniqueOrThrow({
          where: { id: bookingId },
          select: { bookerProfileId: true },
        })
        const child = await tx.person.create({
          data: {
            centreId: JIH,
            customerProfileId: bookerProfileId,
            firstName: 'Ema',
            lastName: 'Novotná',
            relation: 'child',
          },
        })
        await tx.bookingParticipant.create({ data: { centreId: JIH, bookingId, personId: child.id } })
      })
      expect((await checkIn(bookingId, manual())).status).toBe(200)
      expect(await attendance(bookingId)).toHaveLength(2)
    })

    it.each([
      ['23:30 local, the same date in UTC', '2026-11-10', '23:30', '2026-11-10'],
      ['00:30 local, the previous date in UTC', '2026-11-11', '00:30', '2026-11-11'],
    ])('counts the centre-local day: %s', async (_name, date, time, day) => {
      const startsAt = jihAt(date, time)
      freezeDate(startsAt.toISOString())
      const { bookingId } = await booking({ startsAt })
      expect((await checkIn(bookingId, manual())).status).toBe(200)
      expect((await attendance(bookingId))[0]?.day).toEqual(new Date(`${day}T00:00:00.000Z`))
    })

    describe('the rules (§2.3)', () => {
      it('answers 409 CHECK_IN_OFF under the off mode', async () => {
        const { bookingId } = await booking()
        await onJih((tx) => setCheckInMode(tx, 'off'))
        const res = await checkIn(bookingId, manual())
        expect({ status: res.status, body: res.body }).toEqual({ status: 409, body: CHECK_IN_OFF })
      })

      it('opens 60 minutes before the start, names when, and has no upper bound', async () => {
        const { bookingId } = await booking()
        const opensAt = new Date(AT_11.getTime() - 60 * 60_000)
        freezeDate(new Date(opensAt.getTime() - 60_000).toISOString())
        const early = await checkIn(bookingId, manual())
        expect({ status: early.status, body: early.body }).toEqual({
          status: 409,
          body: refused('too_early', opensAt.toISOString()),
        })
        expect(await attendance(bookingId)).toEqual([])

        freezeDate(opensAt.toISOString())
        expect((await checkIn(bookingId, manual())).status).toBe(200)

        const late = await booking({ startsAt: jihAt('2026-11-09', '08:00') })
        freezeDate(NOW)
        expect((await checkIn(late.bookingId, manual())).status).toBe(200)
      })

      it.each([
        ['a hold', { status: 'held', holdExpiresAt: new Date('2026-11-10T09:10:00.000Z') }, 'not_active'],
        ['a cancelled booking', { status: 'cancelled' }, 'not_active'],
        ['a no-show', { status: 'no_show' }, 'not_active'],
        ['imported history', { status: 'confirmed_paid', origin: 'imported_history' }, 'not_active'],
        ['a completed booking', { status: 'completed' }, 'completed'],
        ['a checked-in booking', { status: 'checked_in' }, 'already_checked_in'],
      ] as const)('refuses %s', async (_name, extra, reason) => {
        const { bookingId } = await booking(extra)
        const res = await checkIn(bookingId, manual())
        expect({ status: res.status, body: res.body }).toEqual({ status: 409, body: refused(reason) })
        expect(await attendance(bookingId)).toEqual([])
      })

      it('answers 409 BOOKING_CHANGED with the current version for a stale one, even on a second tap', async () => {
        const { bookingId } = await booking()
        expect((await checkIn(bookingId, manual())).status).toBe(200)
        const again = await checkIn(bookingId, manual())
        expect({ status: again.status, body: again.body }).toEqual({ status: 409, body: changed(1) })
        expect(await attendance(bookingId)).toHaveLength(1)
      })

      it('answers 409 BOOKING_CHANGED for a live attendance the status does not show (the unique backstop)', async () => {
        const { bookingId, profileId } = await booking()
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
        const res = await checkIn(bookingId, manual())
        expect({ status: res.status, body: res.body }).toEqual({ status: 409, body: changed(0) })
        expect(await stored(bookingId)).toEqual({ status: 'confirmed_unpaid', version: 0, updatedBy: null })
      })
    })

    describe('the profile lock (§2.3)', () => {
      it('takes the shared lock on the booker for a check-in, never for an undo', async () => {
        const { bookingId, profileId } = await booking()
        const share = jest.spyOn(app.get(CustomerProfileLock), 'share')
        expect((await checkIn(bookingId, manual())).status).toBe(200)
        expect(share.mock.calls.map(([, id]) => id)).toEqual([profileId])
        share.mockClear()
        expect((await undo(bookingId, { expectedVersion: 1 })).status).toBe(200)
        expect(share).not.toHaveBeenCalled()
      })

      it('answers 409 CUSTOMER_MERGED when the booker was merged away, writing nothing', async () => {
        const { bookingId, profileId } = await booking()
        const survivor = await onJih((tx) => deskProfile(tx, { firstName: 'S', lastName: 'S', phoneE164: null }))
        await onJih((tx) =>
          tx.customerProfile.update({
            where: { id: profileId },
            data: { mergedIntoId: survivor, mergedAt: new Date(NOW) },
          }),
        )
        const res = await checkIn(bookingId, manual())
        expect({ status: res.status, code: res.body.code, details: res.body.details }).toEqual({
          status: 409,
          code: 'CUSTOMER_MERGED',
          details: [survivor],
        })
        expect(await attendance(bookingId)).toEqual([])
      })
    })

    describe('the sibling courts (§2.3, P6)', () => {
      const sibling = (bookingId: string, expectedVersion = 0) => ({ bookingId, expectedVersion })

      it('checks in the ticked courts in one action, each with its version, attendance and event', async () => {
        const { ids } = await twoCourts()
        const res = await checkIn(ids[0], { ...manual(), siblings: [sibling(ids[1])] })
        expect(res.status).toBe(200)
        expect(res.body).toMatchObject({
          bookingId: ids[0],
          status: 'checked_in',
          siblings: [{ bookingId: ids[1], version: 1, status: 'checked_in', allowed: false }],
        })
        for (const id of ids) {
          expect((await stored(id)).status).toBe('checked_in')
          expect(await attendance(id)).toHaveLength(1)
          expect(await statusEvents(id)).toHaveLength(1)
        }
      })

      it('leaves an unticked court alone', async () => {
        const { ids } = await twoCourts()
        expect((await checkIn(ids[0], manual())).status).toBe(200)
        expect((await stored(ids[1])).status).toBe('confirmed_unpaid')
      })

      it('a stale sibling is 409 with its version, and nothing is written', async () => {
        const { ids } = await twoCourts()
        await onJih((tx) => tx.booking.update({ where: { id: ids[1] }, data: { version: 4 } }))
        const res = await checkIn(ids[0], { ...manual(), siblings: [sibling(ids[1])] })
        expect({ status: res.status, body: res.body }).toEqual({ status: 409, body: changed(4) })
        expect(await stored(ids[0])).toEqual({ status: 'confirmed_unpaid', version: 0, updatedBy: null })
        expect(await attendance(ids[0])).toEqual([])
      })

      it('a sibling no longer allowed is 409 with its reason, and nothing is written', async () => {
        const { ids } = await twoCourts()
        await onJih((tx) => tx.booking.update({ where: { id: ids[1] }, data: { status: 'no_show' } }))
        const res = await checkIn(ids[0], { ...manual(), siblings: [sibling(ids[1])] })
        expect({ status: res.status, body: res.body }).toEqual({ status: 409, body: refused('not_active') })
        expect((await stored(ids[0])).status).toBe('confirmed_unpaid')
      })

      it('answers 404 for a court of another order or at another start', async () => {
        const { ids } = await twoCourts()
        const other = await onJih(async (tx) => {
          const profileId = await deskProfile(tx, { firstName: 'Iva', lastName: 'Malá', phoneE164: null })
          return ownerOrder(tx, {
            profileId,
            courts: [2],
            startsAt: AT_11,
            endsAt: jihAt(TODAY, '12:00'),
            lineMinor: 1,
          })
        })
        const foreign = await checkIn(ids[0], { ...manual(), siblings: [sibling(other.bookingIds[0] ?? '')] })
        expect({ status: foreign.status, code: foreign.body.code }).toEqual({ status: 404, code: 'NOT_FOUND' })
        await onJih((tx) =>
          tx.booking.update({
            where: { id: ids[1] },
            data: { startsAt: jihAt(TODAY, '12:00'), endsAt: jihAt(TODAY, '13:00') },
          }),
        )
        const moved = await checkIn(ids[0], { ...manual(), siblings: [sibling(ids[1])] })
        expect({ status: moved.status, code: moved.body.code }).toEqual({ status: 404, code: 'NOT_FOUND' })
        expect((await stored(ids[0])).status).toBe('confirmed_unpaid')
      })
    })
  })

  describe(`[POST] ${RECEPTION_BOOKINGS}/:bookingId/${CHECK_IN_PATH}/${UNDO_PATH}`, () => {
    const notAllowed = (reason: string, message: string) => conflict('CHECK_IN_UNDO_NOT_ALLOWED', message, [reason])
    const NOT_CHECKED_IN = notAllowed('not_checked_in', 'This booking is not checked in.')

    it('has the staff security matrix, and no foreign staff, support or foreign id gets through (XC-3)', async () => {
      const { bookingId } = await booking()
      await expectStaffProtected(app, 'post', undoUrl(bookingId), { minRole: StaffRoleEnum.RECEPTION })
      const sever = await undo(bookingId, { expectedVersion: 0 }, 'test-sever-reception')
      expect({ status: sever.status, code: sever.body.code }).toEqual({ status: 404, code: 'NOT_FOUND' })
      try {
        await createSupportGrant(db, 'active')
        const support = await undo(bookingId, { expectedVersion: 0 }, 'test-platform-admin')
        expect({ status: support.status, code: support.body.code }).toEqual({ status: 404, code: 'NOT_FOUND' })
      } finally {
        await deleteSupportGrants(db)
      }
      await expectForeignCentre404(app, 'post', undoUrl(await severBookingId(db)), { expectedVersion: 0 })
      await expectForeignCentre404(app, 'post', undoUrl(UNKNOWN_BOOKING), { expectedVersion: 0 })
    })

    it('validates the body', async () => {
      const { bookingId } = await booking()
      const empty = await undo(bookingId, {})
      expect({ status: empty.status, details: empty.body.details }).toEqual({
        status: 400,
        details: ['expectedVersion must not be less than 0', 'expectedVersion must be an integer number'],
      })
      const forged = await undo(bookingId, { expectedVersion: 0, status: 'confirmed_paid' })
      expect({ status: forged.status, details: forged.body.details }).toEqual({
        status: 400,
        details: ['property status should not exist'],
      })
    })

    it.each([
      ['confirmed_unpaid', () => booking()],
      ['confirmed_paid', () => paid()],
    ] as const)('restores %s, soft-deletes the attendance and writes the event', async (status, make) => {
      const { bookingId } = await make()
      expect((await checkIn(bookingId, manual())).status).toBe(200)
      const res = await undo(bookingId, { expectedVersion: 1 })

      expect(res.status).toBe(200)
      expect(res.headers['cache-control']).toBe('no-store')
      expect(res.body).toMatchObject({
        bookingId,
        version: 2,
        status,
        state: { allowed: true, reason: null, opensAt: null },
        checkedIn: null,
        undo: { allowed: false, reason: 'not_checked_in' },
      })
      expect(await stored(bookingId)).toEqual({ status, version: 2, updatedBy: receptionAccount })
      expect(await attendance(bookingId)).toEqual([expect.objectContaining({ deleted_at: new Date(NOW) })])
      const events = await statusEvents(bookingId)
      expect(events[1]).toEqual({
        fromStatus: 'checked_in',
        toStatus: status,
        actorKind: 'staff',
        actorAccountId: receptionAccount,
        details: { reason: 'check_in_undone' },
      })
    })

    it('keeps who undid it on the attendance, whoever checked in', async () => {
      const { bookingId } = await booking()
      expect((await checkIn(bookingId, manual(), 'test-centre-admin')).status).toBe(200)
      expect((await undo(bookingId, { expectedVersion: 1 })).status).toBe(200)
      const [row] = await onJih(
        (tx) =>
          tx.$queryRaw<{ updated_by: string }[]>`
          SELECT updated_by FROM checkin_attendance WHERE booking_id = ${bookingId}::uuid`,
      )
      expect(row?.updated_by).toBe(receptionAccount)
    })

    it('lets a re-check-in write a fresh row beside the undone one', async () => {
      const { bookingId } = await booking()
      expect((await checkIn(bookingId, manual())).status).toBe(200)
      expect((await undo(bookingId, { expectedVersion: 1 })).status).toBe(200)
      const again = await checkIn(bookingId, manual(2))
      expect(again.status).toBe(200)
      expect(again.body).toMatchObject({ version: 3, status: 'checked_in', checkedIn: { method: 'desk_manual' } })
      const rows = await attendance(bookingId)
      expect(rows.map((row) => row.deleted_at !== null)).toEqual([true, false])
    })

    it('is allowed until the end of the centre-local day and refused after it', async () => {
      const { bookingId } = await booking()
      expect((await checkIn(bookingId, manual())).status).toBe(200)
      // Midnight at jih is 23:00 UTC.
      freezeDate('2026-11-10T23:00:00.000Z')
      const next = await undo(bookingId, { expectedVersion: 1 })
      expect({ status: next.status, body: next.body }).toEqual({
        status: 409,
        body: notAllowed('day_over', 'A check-in can be undone only on the day of the booking.'),
      })
      expect((await attendance(bookingId))[0]?.deleted_at).toBeNull()
      freezeDate('2026-11-10T22:59:59.000Z')
      expect((await undo(bookingId, { expectedVersion: 1 })).status).toBe(200)
    })

    it('refuses a booking that is not checked in, and one checked in by no event', async () => {
      const { bookingId } = await booking()
      const res = await undo(bookingId, { expectedVersion: 0 })
      expect({ status: res.status, body: res.body }).toEqual({ status: 409, body: NOT_CHECKED_IN })
      const imported = await booking({ status: 'checked_in', startsAt: jihAt(TODAY, '13:00') })
      const noEvent = await undo(imported.bookingId, { expectedVersion: 0 })
      expect({ status: noEvent.status, body: noEvent.body }).toEqual({ status: 409, body: NOT_CHECKED_IN })
    })

    it('answers 409 BOOKING_CHANGED for a stale version and CHECK_IN_OFF under the off mode', async () => {
      const { bookingId } = await booking()
      expect((await checkIn(bookingId, manual())).status).toBe(200)
      const stale = await undo(bookingId, { expectedVersion: 0 })
      expect({ status: stale.status, body: stale.body }).toEqual({ status: 409, body: changed(1) })
      await onJih((tx) => setCheckInMode(tx, 'off'))
      const off = await undo(bookingId, { expectedVersion: 1 })
      expect({ status: off.status, body: off.body }).toEqual({ status: 409, body: CHECK_IN_OFF })
    })
  })

  describe('the calendar previews (§4.2)', () => {
    const hover = async (id: string) =>
      (
        await request(app.getHttpServer())
          .get(jihUrl(`${RECEPTION_BOOKINGS}/${id}/${SUMMARY_PATH}`))
          .set(getAuthHeader('test-reception'))
          .expect(200)
      ).body

    it('the panel and the hover card preview the check-in and the undo at each state', async () => {
      const { bookingId } = await booking()
      const actions = async () => {
        const { checkIn: action, undoCheckIn } = (await panel(bookingId)).actions
        return { action, undoCheckIn, hover: (await hover(bookingId)).checkIn }
      }
      expect(await actions()).toEqual({
        action: { allowed: true, reason: null },
        undoCheckIn: { allowed: false },
        hover: { allowed: true },
      })
      expect((await checkIn(bookingId, manual())).status).toBe(200)
      expect(await actions()).toEqual({
        action: { allowed: false, reason: 'already_checked_in' },
        undoCheckIn: { allowed: true },
        hover: { allowed: false },
      })
      expect((await undo(bookingId, { expectedVersion: 1 })).status).toBe(200)
      await onJih((tx) => setCheckInMode(tx, 'off'))
      expect(await actions()).toEqual({
        action: { allowed: false, reason: 'off' },
        undoCheckIn: { allowed: false },
        hover: { allowed: false },
      })
    })

    it('the panel says a booking is too early', async () => {
      const { bookingId } = await booking({ startsAt: jihAt(TODAY, '12:00') })
      const body = await panel(bookingId)
      expect(body.actions.checkIn).toEqual({ allowed: false, reason: 'too_early' })
    })

    it('the history names the method of a check-in and the reason of an undo, and nothing else of them', async () => {
      const { bookingId } = await booking()
      expect((await checkIn(bookingId, { ...manual(), via: 'qr' })).status).toBe(200)
      expect((await undo(bookingId, { expectedVersion: 1 })).status).toBe(200)
      const { history } = await panel(bookingId)
      expect(history.slice(0, 2).map((entry: { details: unknown }) => entry.details)).toEqual([
        { reason: 'check_in_undone' },
        { method: 'desk_scan' },
      ])
    })
  })
})
