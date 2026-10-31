import { INestApplication } from '@nestjs/common'
import { randomBytes } from 'node:crypto'
import request from 'supertest'

import { GroupMembershipSource } from '../../generated/prisma'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { TestUsername } from '../../prisma/seed/identities.seed'
import { PRICING_IDS } from '../../prisma/seed/pricing.seed'
import { StaffRoleEnum } from '../../src/auth/authorization/staff-role.enum'
import { LOOKUP_PATH, MOVE_PATH, MOVE_PREVIEW_PATH } from '../../src/booking/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { cardBooking, CardBookingInput, createCardTestApp, deskProfile, JIH } from '../customer-desk/card-fixtures'
import { getAuthHeader } from '../utils/auth.utils'
import { jihAt } from '../utils/booking.utils'
import { inCentre, OwnerTx } from '../utils/centre.utils'
import { freezeDate } from '../utils/clock.utils'
import { postFixtureLedger } from '../utils/ledger.utils'
import { court, ownerOrder, UNKNOWN_BOOKING } from '../utils/my-bookings.utils'
import { expectForeignCentre404, expectStaffProtected } from '../utils/security.utils'
import { createSupportGrant, deleteSupportGrants } from '../utils/support.utils'
import { CHECK_INS, membership, setCheckInMode } from './check-in-fixtures'
import {
  cancelActiveBookings,
  EVA,
  jihUrl,
  NOW,
  RECEPTION_BOOKINGS,
  seedEvaDebt,
  severBookingId,
  viewsOf,
} from './reception-fixtures'

const G = PRICING_IDS.groups
const LOOKUP = jihUrl(`${CHECK_INS}/${LOOKUP_PATH}`)
/** The clock's date (Tuesday 10 November 2026, 10:00 at jih). */
const TODAY = '2026-11-10'
const AT_11 = jihAt(TODAY, '11:00')
const QR_SHAPE = 'x'.repeat(43)
const GROUP_REASON = {
  amountMinor: null,
  payLater: null,
  membershipId: expect.any(Number) as number,
  providerName: null,
  cards: null,
}

/** A 400 of the validation pipe: its code and exact messages. */
const invalid = (details: string[]) => ({ status: 400, code: 'VALIDATION_FAILED', details })

/**
 * Check-in design §2.2, §2.3, §5.2 (CHK-2, STU-1, XC-3, XC-16): the desk's lookup by code or id, the booking as it is
 * now, what needs the desk, the sibling courts and the personal-data log.
 */
describe('CheckInController', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient

  const onJih = <T>(fn: (tx: OwnerTx) => Promise<T>) => inCentre(db, JIH, fn)
  const post = (body: object, identity: TestUsername = 'test-reception') =>
    request(app.getHttpServer()).post(LOOKUP).set(getAuthHeader(identity)).send(body)
  const view = async (bookingId: string, identity?: TestUsername) => {
    const res = await post({ bookingId }, identity)
    expect({ status: res.status, body: res.status === 200 ? null : res.body }).toEqual({ status: 200, body: null })
    return res.body as Record<string, unknown>
  }
  /** A fresh desk profile with a paid booking at 11:00, so nothing but what the test adds needs the desk. */
  const paidBooking = (extra: Partial<CardBookingInput> = {}) =>
    onJih(async (tx) => {
      const profileId = await deskProfile(tx, { firstName: 'Karel', lastName: 'Novotný', phoneE164: null })
      const booking = await cardBooking(tx, {
        profileId,
        startsAt: AT_11,
        status: 'confirmed_paid',
        paid: true,
        ...extra,
      })
      return { profileId, ...booking }
    })
  const qrOf = async (bookingId: string) =>
    (await onJih((tx) => tx.booking.findUniqueOrThrow({ where: { id: bookingId }, select: { qrToken: true } }))).qrToken

  beforeAll(async () => {
    ;({ app, db } = await createCardTestApp())
  })

  beforeEach(() => {
    freezeDate(NOW)
  })

  afterEach(async () => {
    jest.useRealTimers()
    await cancelActiveBookings(db)
    await onJih((tx) => setCheckInMode(tx, 'when_needed'))
  })

  afterAll(async () => {
    await app.close()
  })

  describe(`[POST] ${CHECK_INS}/${LOOKUP_PATH}`, () => {
    it('has the staff security matrix, and no foreign staff or support gets through', async () => {
      await expectStaffProtected(app, 'post', LOOKUP, { minRole: StaffRoleEnum.RECEPTION })
      const { bookingId } = await paidBooking()
      const sever = await post({ bookingId }, 'test-sever-reception')
      expect({ status: sever.status, code: sever.body.code }).toEqual({ status: 404, code: 'NOT_FOUND' })
      try {
        await createSupportGrant(db, 'active')
        const support = await post({ bookingId }, 'test-platform-admin')
        expect({ status: support.status, code: support.body.code }).toEqual({ status: 404, code: 'NOT_FOUND' })
      } finally {
        await deleteSupportGrants(db)
      }
    })

    it('answers the whole view of a booking picked at the desk, no-store', async () => {
      const { bookingId } = await onJih((tx) =>
        cardBooking(tx, { profileId: EVA, startsAt: AT_11, status: 'confirmed_unpaid', payLater: true }),
      )
      await onJih(async (tx) => {
        const self = await tx.person.findFirstOrThrow({ where: { customerProfileId: EVA, relation: 'self' } })
        await tx.bookingParticipant.create({ data: { centreId: JIH, bookingId, personId: self.id } })
      })
      const res = await post({ bookingId })
      expect(res.status).toBe(200)
      expect(res.headers['cache-control']).toBe('no-store')
      expect(res.body).toEqual({
        bookingId,
        passUse: null,
        version: 0,
        status: 'confirmed_unpaid',
        via: 'manual',
        mode: 'when_needed',
        customer: { id: EVA, name: expect.stringContaining('Svobodov'), hasAccount: false },
        booking: {
          activityName: 'Squash',
          resourceName: 'Kurt 4',
          date: TODAY,
          startMinute: 660,
          endMinute: 720,
          minutes: 60,
          startsAt: AT_11.toISOString(),
          endsAt: jihAt(TODAY, '12:00').toISOString(),
        },
        participants: [{ firstName: expect.any(String), lastName: expect.stringContaining('Svobodov') }],
        needsCheckIn: true,
        state: { allowed: true, reason: null, opensAt: null },
        reasons: [
          {
            kind: 'unpaid',
            amountMinor: 30_000,
            payLater: true,
            groupId: null,
            groupName: null,
            date: null,
            membershipId: null,
            providerName: null,
            cards: null,
          },
        ],
        confirmations: [
          { kind: 'document_valid', groupId: G.studenti, groupName: 'Studenti', validUntil: '2026-12-31' },
        ],
        checkedIn: null,
        undo: { allowed: false, reason: 'not_checked_in' },
        siblings: [],
        benefitCards: [],
        serverNow: NOW,
      })
    })

    it('finds a booking by its code, echoes the way in, and never answers the code', async () => {
      const { bookingId, profileId } = await paidBooking()
      const res = await post({ qr: await qrOf(bookingId) })
      expect(res.status).toBe(200)
      expect(res.body).toMatchObject({ bookingId, via: 'qr', customer: { id: profileId, name: 'Karel Novotný' } })
      expect(JSON.stringify(res.body)).not.toContain(await qrOf(bookingId))
    })

    it('validates the body: exactly one of qr and bookingId, the code shape, no other field', async () => {
      const { bookingId } = await paidBooking()
      const asError = (res: request.Response) => ({
        status: res.status,
        code: res.body.code,
        details: res.body.details,
      })
      expect(asError(await post({}))).toEqual(
        invalid([
          'qr must match /^[A-Za-z0-9_-]{43}$/ regular expression',
          'qr must be a string',
          'bookingId must be a UUID',
        ]),
      )
      expect(asError(await post({ qr: QR_SHAPE, bookingId }))).toEqual(invalid(['bookingId must be sent without qr.']))
      expect(asError(await post({ qr: 'short' }))).toEqual(
        invalid(['qr must match /^[A-Za-z0-9_-]{43}$/ regular expression']),
      )
      expect(asError(await post({ qr: `${QR_SHAPE}x` }))).toEqual(
        invalid(['qr must match /^[A-Za-z0-9_-]{43}$/ regular expression']),
      )
      expect(asError(await post({ bookingId: 'nope' }))).toEqual(invalid(['bookingId must be a UUID']))
      expect(asError(await post({ bookingId, status: 'checked_in', force: true }))).toEqual(
        invalid(['property status should not exist', 'property force should not exist']),
      )
    })

    it('answers 404 for an unknown or foreign code or id, in the same way (XC-3)', async () => {
      const severId = await severBookingId(db)
      const severQr = (
        await inCentre(db, CENTRE_IDS.sever, (tx) =>
          tx.booking.findUniqueOrThrow({ where: { id: severId }, select: { qrToken: true } }),
        )
      ).qrToken
      await expectForeignCentre404(app, 'post', LOOKUP, { bookingId: severId })
      await expectForeignCentre404(app, 'post', LOOKUP, { qr: severQr })
      await expectForeignCentre404(app, 'post', LOOKUP, { bookingId: UNKNOWN_BOOKING })
      await expectForeignCentre404(app, 'post', LOOKUP, { qr: randomBytes(32).toString('base64url') })
      const { bookingId } = await paidBooking()
      await onJih((tx) => tx.booking.update({ where: { id: bookingId }, data: { deletedAt: new Date(NOW) } }))
      await expectForeignCentre404(app, 'post', LOOKUP, { bookingId })
    })

    it('answers 409 CHECK_IN_OFF under the off mode, and everyone needs a check-in under everyone', async () => {
      const { bookingId } = await paidBooking()
      expect(await view(bookingId)).toMatchObject({ mode: 'when_needed', needsCheckIn: false, reasons: [] })
      await onJih((tx) => setCheckInMode(tx, 'everyone'))
      expect(await view(bookingId)).toMatchObject({ mode: 'everyone', needsCheckIn: true, reasons: [] })
      await onJih((tx) => setCheckInMode(tx, 'off'))
      const off = await post({ bookingId })
      expect({ status: off.status, body: off.body }).toEqual({
        status: 409,
        body: { statusCode: 409, code: 'CHECK_IN_OFF', message: 'Check-in is switched off at this centre.' },
      })
    })

    describe('reasons and confirmations', () => {
      const reasonsOf = async (bookingId: string) => {
        const { reasons, confirmations } = await view(bookingId)
        return { reasons, confirmations }
      }
      const withMembership = async (input: Omit<Parameters<typeof membership>[1], 'profileId'>) => {
        const { bookingId, profileId } = await paidBooking()
        await onJih((tx) => membership(tx, { profileId, ...input }))
        return reasonsOf(bookingId)
      }
      const STUDENTI = { groupId: G.studenti, groupName: 'Studenti' }
      const NOTHING = { reasons: [], confirmations: [] }
      const studenti = { groupId: G.studenti, source: GroupMembershipSource.desk_verified, validFrom: '2025-01-01' }

      it('a paid booking of a customer without a document needs nothing', async () => {
        expect(await reasonsOf((await paidBooking()).bookingId)).toEqual(NOTHING)
      })

      it('document_valid for a verified or imported membership', async () => {
        expect(await withMembership({ ...studenti, validUntil: '2026-12-31' })).toEqual({
          reasons: [],
          confirmations: [{ kind: 'document_valid', ...STUDENTI, validUntil: '2026-12-31' }],
        })
        await cancelActiveBookings(db)
        expect(await withMembership({ ...studenti, source: GroupMembershipSource.imported, validUntil: null })).toEqual(
          { reasons: [], confirmations: [{ kind: 'document_valid', ...STUDENTI, validUntil: null }] },
        )
      })

      it('document_expired 1 day ago and 365 days ago, not 366; a revoked one never', async () => {
        const expired = (date: string) => ({
          reasons: [{ kind: 'document_expired', ...GROUP_REASON, ...STUDENTI, date }],
          confirmations: [],
        })
        expect(await withMembership({ ...studenti, validUntil: '2026-11-09' })).toEqual(expired('2026-11-09'))
        await cancelActiveBookings(db)
        expect(await withMembership({ ...studenti, validUntil: '2025-11-10' })).toEqual(expired('2025-11-10'))
        await cancelActiveBookings(db)
        expect(await withMembership({ ...studenti, validUntil: '2025-11-09' })).toEqual(NOTHING)
        await cancelActiveBookings(db)
        expect(
          await withMembership({ ...studenti, validUntil: '2026-11-09', revokedAt: new Date('2026-11-09T12:00:00Z') }),
        ).toEqual(NOTHING)
      })

      it('an expired row names its membership, and revoking that one clears the reason', async () => {
        const { bookingId, profileId } = await paidBooking()
        const { id } = await onJih((tx) => membership(tx, { profileId, ...studenti, validUntil: '2026-11-09' }))
        expect((await reasonsOf(bookingId)).reasons).toMatchObject([{ kind: 'document_expired', membershipId: id }])
        await request(app.getHttpServer())
          .post(jihUrl(`/customers/${profileId}/group-memberships/${id.toString()}/revoke`))
          .set(getAuthHeader('test-reception'))
          .expect(200)
        expect(await reasonsOf(bookingId)).toEqual(NOTHING)
      })

      it('a revoked valid membership confirms nothing', async () => {
        expect(
          await withMembership({ ...studenti, validUntil: '2026-12-31', revokedAt: new Date('2026-11-09T12:00:00Z') }),
        ).toEqual(NOTHING)
      })

      it('document_unverified for a customer_claimed fixture row', async () => {
        expect(
          await withMembership({
            ...studenti,
            source: GroupMembershipSource.customer_claimed,
            validUntil: '2026-12-31',
          }),
        ).toEqual({
          reasons: [{ kind: 'document_unverified', ...GROUP_REASON, ...STUDENTI, date: '2026-12-31' }],
          confirmations: [],
        })
      })

      it('ignores a desk group without document validity, an archived group and a membership of another date', async () => {
        expect(await withMembership({ ...studenti, groupId: G.seniori, validUntil: null })).toEqual(NOTHING)
        await cancelActiveBookings(db)
        expect(await withMembership({ ...studenti, groupId: G.clenove, validUntil: '2026-11-09' })).toEqual(NOTHING)
        await cancelActiveBookings(db)
        expect(await withMembership({ ...studenti, validFrom: '2026-11-11', validUntil: '2027-06-30' })).toEqual(
          NOTHING,
        )
        await cancelActiveBookings(db)
        await onJih((tx) => tx.customerGroup.update({ where: { id: G.studenti }, data: { archivedAt: new Date(NOW) } }))
        try {
          expect(await withMembership({ ...studenti, validUntil: '2026-12-31' })).toEqual(NOTHING)
        } finally {
          await onJih((tx) => tx.customerGroup.update({ where: { id: G.studenti }, data: { archivedAt: null } }))
        }
      })

      it('reads the membership on the date of the booking, not today', async () => {
        const { bookingId, profileId } = await paidBooking({ startsAt: jihAt('2027-01-15', '11:00') })
        await onJih((tx) => membership(tx, { profileId, ...studenti, validUntil: '2026-12-31' }))
        expect(await reasonsOf(bookingId)).toEqual({
          reasons: [{ kind: 'document_expired', ...GROUP_REASON, ...STUDENTI, date: '2026-12-31' }],
          confirmations: [],
        })
      })

      it('unpaid per booking of a two-court order: a settled court owes nothing, its sibling its own line', async () => {
        const { bookingIds } = await onJih(async (tx) => {
          const profileId = await deskProfile(tx, { firstName: 'Iva', lastName: 'Malá', phoneE164: null })
          return ownerOrder(tx, {
            profileId,
            courts: [3, 4],
            startsAt: AT_11,
            endsAt: jihAt(TODAY, '12:00'),
            lineMinor: 20_000,
          })
        })
        const [paid, unpaid] = bookingIds as [string, string]
        await onJih(async (tx) => {
          await tx.bookingEvent.create({
            data: {
              centreId: JIH,
              bookingId: paid,
              kind: 'status_changed',
              toStatus: 'confirmed_paid',
              actorKind: 'system',
            },
          })
          await postFixtureLedger(tx, bookingIds)
        })
        expect((await reasonsOf(paid)).reasons).toEqual([])
        expect((await reasonsOf(unpaid)).reasons).toEqual([
          {
            kind: 'unpaid',
            amountMinor: 20_000,
            payLater: true,
            groupId: null,
            groupName: null,
            date: null,
            membershipId: null,
            providerName: null,
            cards: null,
          },
        ])
      })

      it('debt is what is owed elsewhere; the charge of the booking itself, past due, is not in it', async () => {
        await seedEvaDebt(db)
        const { bookingId } = await onJih((tx) =>
          cardBooking(tx, { profileId: EVA, startsAt: jihAt(TODAY, '08:00'), status: 'confirmed_unpaid' }),
        )
        expect((await reasonsOf(bookingId)).reasons).toEqual([
          {
            kind: 'unpaid',
            amountMinor: 30_000,
            payLater: false,
            groupId: null,
            groupName: null,
            date: null,
            membershipId: null,
            providerName: null,
            cards: null,
          },
          {
            kind: 'debt',
            amountMinor: 15_000,
            payLater: null,
            groupId: null,
            groupName: null,
            date: null,
            membershipId: null,
            providerName: null,
            cards: null,
          },
        ])
      })

      it('a booking that no longer takes place owes no court price and needs nothing', async () => {
        const { bookingId } = await onJih((tx) =>
          cardBooking(tx, { profileId: EVA, startsAt: AT_11, status: 'cancelled' }),
        )
        expect(await view(bookingId)).toMatchObject({
          status: 'cancelled',
          state: { allowed: false, reason: 'not_active', opensAt: null },
          reasons: [],
          confirmations: [],
          needsCheckIn: false,
        })
        await onJih((tx) => setCheckInMode(tx, 'everyone'))
        expect((await view(bookingId)).needsCheckIn).toBe(false)
      })
    })

    describe('state, checked in and undo', () => {
      it('is too early more than 60 minutes before the start, with when it opens', async () => {
        const { bookingId } = await paidBooking({ startsAt: jihAt(TODAY, '11:01') })
        expect((await view(bookingId)).state).toEqual({
          allowed: false,
          reason: 'too_early',
          opensAt: jihAt(TODAY, '10:01').toISOString(),
        })
        await cancelActiveBookings(db)
        const atTheHour = await paidBooking()
        expect((await view(atTheHour.bookingId)).state).toEqual({ allowed: true, reason: null, opensAt: null })
      })

      it('shows who checked in, how and when, and a live attendance only', async () => {
        const { bookingId, profileId } = await paidBooking({ status: 'checked_in' })
        const at = jihAt(TODAY, '09:58')
        const { staffId, personId } = await onJih(async (tx) => {
          const staff = await tx.staffMember.findFirstOrThrow({
            where: { userAccount: { email: { startsWith: 'test-reception@' } } },
          })
          const person = await tx.person.findFirstOrThrow({ where: { customerProfileId: profileId } })
          return { staffId: staff.id, personId: person.id }
        })
        const row = await onJih((tx) =>
          tx.attendance.create({
            data: {
              centreId: JIH,
              personId,
              bookingId,
              staffId,
              day: new Date(`${TODAY}T00:00:00.000Z`),
              method: 'desk_scan',
              checkedInAt: at,
            },
          }),
        )
        expect(await view(bookingId)).toMatchObject({
          status: 'checked_in',
          state: { allowed: false, reason: 'already_checked_in', opensAt: null },
          checkedIn: { at: at.toISOString(), method: 'desk_scan', byName: expect.any(String) },
          undo: { allowed: true, reason: null },
        })
        await onJih((tx) => tx.attendance.update({ where: { id: row.id }, data: { deletedAt: new Date(NOW) } }))
        expect((await view(bookingId)).checkedIn).toBeNull()
      })

      it('the undo closes with the local day of the booking', async () => {
        const { bookingId } = await paidBooking({ status: 'checked_in', startsAt: jihAt('2026-11-09', '19:00') })
        expect((await view(bookingId)).undo).toEqual({ allowed: false, reason: 'day_over' })
      })
    })

    describe('siblings', () => {
      const twoCourts = (startsAt: Date) =>
        onJih(async (tx) => {
          const profileId = await deskProfile(tx, { firstName: 'Iva', lastName: 'Malá', phoneE164: null })
          return ownerOrder(tx, { profileId, courts: [3, 4], startsAt, endsAt: jihAt(TODAY, '12:00'), lineMinor: 1 })
        })

      it('lists the order courts at the same start with their version and whether each is allowed', async () => {
        const { bookingIds } = await twoCourts(AT_11)
        const [kurt3, kurt4] = bookingIds as [string, string]
        expect((await view(kurt3)).siblings).toEqual([
          { bookingId: kurt4, version: 0, resourceName: 'Kurt 4', status: 'confirmed_unpaid', allowed: true },
        ])
        await onJih((tx) => tx.booking.update({ where: { id: kurt4 }, data: { status: 'checked_in', version: 1 } }))
        expect((await view(kurt3)).siblings).toEqual([
          { bookingId: kurt4, version: 1, resourceName: 'Kurt 4', status: 'checked_in', allowed: false },
        ])
        await onJih((tx) => tx.booking.update({ where: { id: kurt4 }, data: { status: 'cancelled' } }))
        expect((await view(kurt3)).siblings).toEqual([])
      })

      it('offers no court of the order at another time (Review Focus 1)', async () => {
        const { bookingIds } = await twoCourts(AT_11)
        const [kurt3, kurt4] = bookingIds as [string, string]
        await onJih((tx) =>
          tx.booking.update({
            where: { id: kurt4 },
            data: { startsAt: jihAt(TODAY, '12:00'), endsAt: jihAt(TODAY, '13:00') },
          }),
        )
        expect((await view(kurt3)).siblings).toEqual([])
        expect((await view(kurt4)).siblings).toEqual([])
      })
    })

    it('a booking moved after its code was issued looks up by the same code as it is now (Review Focus 1)', async () => {
      const { bookingId } = await onJih(async (tx) => {
        const profileId = await deskProfile(tx, { firstName: 'Iva', lastName: 'Malá', phoneE164: null })
        return cardBooking(tx, { profileId, startsAt: AT_11, status: 'confirmed_unpaid', priceMinor: 12_345 })
      })
      const qr = await qrOf(bookingId)
      const before = (await post({ qr })).body as { reasons: { amountMinor: number }[] }
      expect(before.reasons[0]?.amountMinor).toBe(12_345)
      const moveUrl = (route: string) => jihUrl(`${RECEPTION_BOOKINGS}/${bookingId}/${route}`)
      const target = { resourceId: court(5), startsAt: jihAt(TODAY, '14:00').toISOString() }
      const server = app.getHttpServer()
      const preview = await request(server)
        .post(moveUrl(MOVE_PREVIEW_PATH))
        .set(getAuthHeader('test-reception'))
        .send(target)
        .expect(200)
      await request(server)
        .post(moveUrl(MOVE_PATH))
        .set(getAuthHeader('test-reception'))
        .send({ ...target, expectedFingerprint: preview.body.fingerprint, expectedVersion: 0 })
        .expect(200)
      const lines = await onJih((tx) =>
        tx.orderLine.findMany({
          where: { bookingId, kind: { in: ['court_time', 'surcharge', 'add_on', 'reversal'] } },
          select: { amountMinor: true },
        }),
      )
      const total = lines.reduce((sum, line) => sum + line.amountMinor, 0)
      expect(total).not.toBe(12_345)
      const after = await post({ qr })
      expect(after.status).toBe(200)
      expect(after.body).toMatchObject({
        bookingId,
        version: 1,
        booking: { resourceName: 'Kurt 5', startMinute: 840, endMinute: 900, startsAt: target.startsAt },
        reasons: [{ kind: 'unpaid', amountMinor: total }],
      })
    })

    it('logs one booking_view per coalescing window, per actor, and logs another after it', async () => {
      const { bookingId, profileId } = await paidBooking()
      const views = () =>
        onJih((tx) => tx.personalDataAccess.count({ where: { customerProfileId: profileId, kind: 'booking_view' } }))
      await view(bookingId)
      expect(await views()).toBe(1)
      await view(bookingId)
      await post({ qr: await qrOf(bookingId) }).expect(200)
      expect(await views()).toBe(1)
      await view(bookingId, 'test-centre-admin')
      expect(await views()).toBe(2)
      freezeDate('2026-11-10T09:06:00.000Z')
      await view(bookingId)
      expect(await views()).toBe(3)
    })

    it('writes no view for a refused lookup', async () => {
      const before = await viewsOf(db, 'booking_view')
      await post({ bookingId: UNKNOWN_BOOKING }).expect(404)
      await onJih((tx) => setCheckInMode(tx, 'off'))
      const { bookingId } = await onJih((tx) =>
        cardBooking(tx, { profileId: EVA, startsAt: AT_11, status: 'confirmed_paid', paid: true }),
      )
      await post({ bookingId }).expect(409)
      expect(await viewsOf(db, 'booking_view')).toBe(before)
    })
  })
})
