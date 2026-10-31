import { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { CATALOGUE_IDS } from '../../prisma/seed/catalogue.seed'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { TestUsername } from '../../prisma/seed/identities.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { StaffRoleEnum } from '../../src/auth/authorization/staff-role.enum'
import { BENEFIT_REPORT_PATH } from '../../src/benefit-cards/config'
import { BookingCompletionService } from '../../src/booking/completion/booking-completion.service'
import {
  ARRIVALS_PATH,
  CANCEL_PATH,
  CHECK_IN_PATH,
  DAY_PATH,
  LOOKUP_PATH,
  MOVE_PATH,
  MOVE_PREVIEW_PATH,
  MY_BOOKINGS_PATH,
  RECEPTION_CALENDAR_PATH,
  RECEPTION_PATH,
  SUMMARY_PATH,
  UNDO_PATH,
  UNRESOLVED_CARDS_PATH,
} from '../../src/booking/config'
import { CUSTOMERS_TAG } from '../../src/customer/config'
import { CUSTOMER_PARAM, MERGE_PATH } from '../../src/customer-desk/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { SETTLEMENT, Settlement } from '../../src/sales/settlement/settlement.port'
import { TenantDb } from '../../src/tenancy/tenant-db.service'
import { cardBooking, CardBookingInput, createCardTestApp, deskProfile, JIH } from '../customer-desk/card-fixtures'
import { accountIdOf, getAuthHeader } from '../utils/auth.utils'
import { jihAt } from '../utils/booking.utils'
import { invalid, RECORD_NOT_FOUND } from '../utils/catalogue-items.utils'
import { inCentre, OwnerTx } from '../utils/centre.utils'
import { freezeDate } from '../utils/clock.utils'
import { ownerOrder } from '../utils/my-bookings.utils'
import { expectStaffProtected } from '../utils/security.utils'
import { CHECK_INS, participate, setCheckInMode } from './check-in-fixtures'
import {
  cancelActiveBookings,
  jihUrl,
  NOW,
  RECEPTION_BOOKINGS,
  seedEvaDebt,
  severBookingId,
} from './reception-fixtures'

/** The clock's date (Tuesday 10 November 2026, 10:00 at jih). */
const TODAY = '2026-11-10'
const AT_11 = jihAt(TODAY, '11:00')
const SQUASH = CATALOGUE_IDS.activities.squash
const KURT_4 = CATALOGUE_IDS.resources.squashKurt4
const HOUR_MS = 3_600_000
const DAY_MS = 24 * HOUR_MS

const conflict = (code: string, message: string, details?: string[]) => ({
  statusCode: 409,
  code,
  message,
  ...(details ? { details } : {}),
})
const unconfirmed = (bookingId: string) =>
  conflict('BENEFIT_CARDS_UNCONFIRMED', 'The benefit cards of this booking need confirming.', [bookingId])
const NOT_APPLICABLE = conflict('BENEFIT_NOT_APPLICABLE', 'This benefit card cannot be used on this booking.')
const NOT_COVERED = conflict('BENEFIT_NOT_COVERED', 'This benefit card does not cover this activity.')
const tooMany = (max: number) =>
  conflict('BENEFIT_CARDS_TOO_MANY', 'This booking needs fewer benefit cards.', [String(max)])

const OPTIONS_60 = [
  { cards: 0, coveredMinutes: 0, coveredMinor: 0, remainderMinor: 30_000 },
  { cards: 1, coveredMinutes: 30, coveredMinor: 15_000, remainderMinor: 15_000 },
  { cards: 2, coveredMinutes: 60, coveredMinor: 30_000, remainderMinor: 0 },
]

/**
 * Benefit-cards design §2.5, §2.6, §5.4, §5.5, §11 T4 (BEN-3, BEN-4, CAL-7, CHK-0, XC-8): the desk reads the cards through
 * the check-in view, confirms them in the check-in, gets them back on its undo, and keeps seeing what nobody resolved.
 */
describe('Benefit cards at the desk', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let multiSport: string
  let studentska: string
  let severMultiSport: string
  let receptionAccount: string
  let receptionStaff: string

  const onJih = <T>(fn: (tx: OwnerTx) => Promise<T>): Promise<T> => inCentre(db, JIH, fn)
  const post = (url: string, body: object, identity: TestUsername = 'test-reception') =>
    request(app.getHttpServer()).post(jihUrl(url)).set(getAuthHeader(identity)).send(body)
  const get = (url: string, identity: TestUsername = 'test-reception') =>
    request(app.getHttpServer()).get(jihUrl(url)).set(getAuthHeader(identity))
  const lookup = (bookingId: string) => post(`${CHECK_INS}/${LOOKUP_PATH}`, { bookingId })
  const checkInOf = (id: string) => `${RECEPTION_BOOKINGS}/${id}/${CHECK_IN_PATH}`
  const checkIn = (id: string, body: object) => post(checkInOf(id), body)
  const undo = (id: string, expectedVersion: number) => post(`${checkInOf(id)}/${UNDO_PATH}`, { expectedVersion })
  const entry = (bookingId: string, cardsUsed: number, providerId = multiSport) => ({
    bookingId,
    providerId,
    cardsUsed,
  })
  const withCards = (entries: object[], extra: object = {}) => ({
    expectedVersion: 0,
    via: 'manual',
    siblings: [],
    benefitCards: entries,
    ...extra,
  })
  const unresolved = () => get(`${CHECK_INS}/${UNRESOLVED_CARDS_PATH}`)

  const setProvider = (enabled: boolean) =>
    onJih((tx) => tx.benefitProvider.update({ where: { id: multiSport }, data: { enabled } }))
  const setCoverage = (minutesPerCard: number | null) =>
    onJih(async (tx) => {
      await tx.benefitCoverage.deleteMany({ where: { providerId: multiSport, activityId: SQUASH } })
      if (minutesPerCard !== null)
        await tx.benefitCoverage.create({
          data: { centreId: JIH, providerId: multiSport, activityId: SQUASH, minutesPerCard },
        })
    })
  const declare = (tx: OwnerTx, bookingId: string, cardsDeclared: number, minutesPerCard = 30) =>
    tx.benefitCardUse.create({
      data: { centreId: JIH, bookingId, providerId: multiSport, cardsDeclared, minutesPerCard },
    })
  /** A fresh desk profile with a booking (Kurt 4, 60 min, 300 Kč at 11:00) and, when `cards` is set, its pending use. */
  const booking = (cards: number | null, extra: Partial<CardBookingInput> = {}) =>
    onJih(async (tx) => {
      const profileId = await deskProfile(tx, { firstName: 'Radek', lastName: 'Beneš', phoneE164: null })
      const made = await cardBooking(tx, {
        profileId,
        startsAt: AT_11,
        status: 'confirmed_unpaid',
        payLater: true,
        ...extra,
      })
      await participate(tx, made.bookingId, profileId)
      if (cards !== null) await declare(tx, made.bookingId, cards)
      return { profileId, ...made }
    })
  /** Two courts of one order at 11:00, 300 Kč an hour each, with `cards` declared per court (null: no use). */
  const twoCourts = (cards: readonly [number | null, number | null]) =>
    onJih(async (tx) => {
      const profileId = await deskProfile(tx, { firstName: 'Iva', lastName: 'Malá', phoneE164: null })
      const order = await ownerOrder(tx, {
        profileId,
        courts: [3, 4],
        startsAt: AT_11,
        endsAt: jihAt(TODAY, '12:00'),
        lineMinor: 30_000,
      })
      for (const [i, id] of order.bookingIds.entries()) {
        await participate(tx, id, profileId)
        const declared = cards[i] ?? null
        if (declared !== null) await declare(tx, id, declared)
      }
      return { profileId, ids: order.bookingIds as [string, string] }
    })
  const useOf = (bookingId: string) =>
    onJih((tx) =>
      tx.benefitCardUse.findFirst({
        where: { bookingId },
        select: {
          providerId: true,
          cardsDeclared: true,
          minutesPerCard: true,
          cardsUsed: true,
          coveredMinutes: true,
          coveredMinor: true,
          confirmedAt: true,
          confirmedByStaffId: true,
          updatedBy: true,
        },
      }),
    )
  const confirmedUse = (cardsDeclared: number, cardsUsed: number, coveredMinutes: number, coveredMinor: number) => ({
    providerId: multiSport,
    cardsDeclared,
    minutesPerCard: 30,
    cardsUsed,
    coveredMinutes,
    coveredMinor,
    confirmedAt: new Date(NOW),
    confirmedByStaffId: receptionStaff,
    updatedBy: receptionAccount,
  })
  const statusOf = (id: string) =>
    onJih((tx) => tx.booking.findUniqueOrThrow({ where: { id }, select: { status: true } }))
  const checkInEvents = (bookingId: string) =>
    onJih(async (tx) =>
      (
        await tx.bookingEvent.findMany({
          where: { bookingId, OR: [{ toStatus: 'checked_in' }, { fromStatus: 'checked_in' }] },
          select: { details: true },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        })
      ).map((event) => event.details),
    )
  const dayBlock = async (bookingId: string) => {
    const res = await get(
      `/${RECEPTION_PATH}/${RECEPTION_CALENDAR_PATH}/${DAY_PATH}?activityId=${SQUASH}&date=${TODAY}`,
    ).expect(200)
    const block = (res.body.bookings as { id: string }[]).find((candidate) => candidate.id === bookingId)
    return block as { attention: string | null; benefitMark: string | null; payment: object } | undefined
  }
  const panel = async (id: string) => (await get(`${RECEPTION_BOOKINGS}/${id}`).expect(200)).body
  const hover = async (id: string) => (await get(`${RECEPTION_BOOKINGS}/${id}/${SUMMARY_PATH}`).expect(200)).body

  beforeAll(async () => {
    ;({ app, db } = await createCardTestApp())
    receptionAccount = await accountIdOf(db, 'test-reception')
    receptionStaff = (
      await db.staffMember.findFirstOrThrow({ where: { centreId: JIH, userAccountId: receptionAccount } })
    ).id
    multiSport = (
      await onJih((tx) => tx.benefitProvider.findFirstOrThrow({ where: { centreId: JIH, name: 'MultiSport' } }))
    ).id
    studentska = (
      await onJih((tx) =>
        tx.benefitProvider.create({
          data: { centreId: JIH, name: 'Studentská potvrzení', mark: 'SP', enabled: true },
        }),
      )
    ).id
    severMultiSport = (
      await inCentre(db, CENTRE_IDS.sever, (tx) =>
        tx.benefitProvider.findFirstOrThrow({ where: { centreId: CENTRE_IDS.sever, name: 'MultiSport' } }),
      )
    ).id
  })

  beforeEach(async () => {
    freezeDate(NOW)
    await setProvider(true)
    await setCoverage(30)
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

  describe(`[POST] ${CHECK_INS}/${LOOKUP_PATH}`, () => {
    it('reads verify_benefit instead of unpaid, at the remainder of the declared cards, with the options table', async () => {
      const { bookingId } = await booking(1)
      const res = await lookup(bookingId).expect(200)
      expect(res.body.needsCheckIn).toBe(true)
      expect(res.body.reasons).toEqual([
        {
          kind: 'verify_benefit',
          amountMinor: 15_000,
          payLater: null,
          groupId: null,
          groupName: null,
          date: null,
          membershipId: null,
          providerName: 'MultiSport',
          cards: 1,
        },
      ])
      expect(res.body.benefitCards).toEqual([
        {
          bookingId,
          resourceName: 'Kurt 4',
          provider: { id: multiSport, name: 'MultiSport' },
          cardsDeclared: 1,
          cardsUsed: null,
          outstandingMinor: 30_000,
          offers: [
            {
              providerId: multiSport,
              providerName: 'MultiSport',
              minutesPerCard: 30,
              maxCards: 2,
              options: OPTIONS_60,
            },
          ],
        },
      ])
    })

    it('keeps the debt of the booker beside the cards, first the cards', async () => {
      await seedEvaDebt(db)
      const { bookingId } = await onJih(async (tx) => {
        const made = await cardBooking(tx, {
          profileId: PEOPLE_IDS.evaSvobodova,
          startsAt: AT_11,
          status: 'confirmed_unpaid',
        })
        await declare(tx, made.bookingId, 2)
        return made
      })
      const res = await lookup(bookingId).expect(200)
      expect((res.body.reasons as { kind: string; amountMinor: number }[]).slice(0, 2)).toMatchObject([
        { kind: 'verify_benefit', amountMinor: 0 },
        { kind: 'debt', amountMinor: 15_000 },
      ])
      expect((res.body.reasons as { kind: string }[]).map((reason) => reason.kind)).not.toContain('unpaid')
    })

    it('offers "Přidat kartu" only with something to cover, nothing settled, a scheme on offer and the court open', async () => {
      const { bookingId } = await booking(null)
      const offered = await lookup(bookingId).expect(200)
      expect(offered.body.reasons.map((reason: { kind: string }) => reason.kind)).toEqual(['unpaid'])
      expect(offered.body.benefitCards).toEqual([
        {
          bookingId,
          resourceName: 'Kurt 4',
          provider: null,
          cardsDeclared: 0,
          cardsUsed: null,
          outstandingMinor: 30_000,
          offers: [
            {
              providerId: multiSport,
              providerName: 'MultiSport',
              minutesPerCard: 30,
              maxCards: 2,
              options: OPTIONS_60,
            },
          ],
        },
      ])
      await cancelActiveBookings(db)

      const paid = await booking(null, { status: 'confirmed_paid', paid: true })
      expect((await lookup(paid.bookingId).expect(200)).body.benefitCards).toEqual([])
      await cancelActiveBookings(db)

      const later = await booking(null, { startsAt: jihAt(TODAY, '18:00') })
      expect((await lookup(later.bookingId).expect(200)).body.benefitCards).toEqual([])
      await cancelActiveBookings(db)

      await setCoverage(null)
      const noOffer = await booking(null)
      expect((await lookup(noOffer.bookingId).expect(200)).body.benefitCards).toEqual([])
    })

    it('Review Focus 1: a provider turned off and its coverage cleared: the snapshot still answers the desk', async () => {
      const { bookingId } = await booking(2)
      await setProvider(false)
      await setCoverage(null)
      const view = await lookup(bookingId).expect(200)
      expect(view.body.benefitCards[0].offers[0]).toEqual({
        providerId: multiSport,
        providerName: 'MultiSport',
        minutesPerCard: 30,
        maxCards: 2,
        options: OPTIONS_60,
      })
      const res = await checkIn(bookingId, withCards([entry(bookingId, 2)])).expect(200)
      expect(res.body.status).toBe('checked_in')
      expect(await useOf(bookingId)).toEqual(confirmedUse(2, 2, 60, 30_000))

      await cancelActiveBookings(db)
      const fresh = await booking(null)
      const added = await checkIn(fresh.bookingId, withCards([entry(fresh.bookingId, 1)]))
      expect({ status: added.status, body: added.body }).toEqual({ status: 409, body: NOT_COVERED })
      expect(await useOf(fresh.bookingId)).toBeNull()
    })
  })

  describe(`[POST] ${RECEPTION_BOOKINGS}/:bookingId/${CHECK_IN_PATH}`, () => {
    it.each([
      { label: 'at the declared cards', declared: 2, used: 2, minutes: 60, covered: 30_000 },
      { label: 'below them', declared: 2, used: 1, minutes: 30, covered: 15_000 },
      { label: 'above them', declared: 1, used: 2, minutes: 60, covered: 30_000 },
      { label: 'none', declared: 2, used: 0, minutes: 0, covered: 0 },
    ])('confirms in the check-in, $label', async ({ declared, used, minutes, covered }) => {
      const { bookingId } = await booking(declared)
      const res = await checkIn(bookingId, withCards([entry(bookingId, used)])).expect(200)
      expect(res.body.status).toBe('checked_in')
      const left = 30_000 - covered
      expect(res.body.reasons).toEqual(
        left === 0
          ? []
          : [
              {
                kind: 'unpaid',
                amountMinor: left,
                payLater: true,
                groupId: null,
                groupName: null,
                date: null,
                membershipId: null,
                providerName: null,
                cards: null,
              },
            ],
      )
      expect(res.body.benefitCards[0]).toMatchObject({
        cardsDeclared: declared,
        cardsUsed: used,
        outstandingMinor: left,
      })
      expect(await useOf(bookingId)).toEqual(confirmedUse(declared, used, minutes, covered))
      expect(await checkInEvents(bookingId)).toEqual([
        {
          method: 'desk_manual',
          reasons: ['verify_benefit'],
          benefit: { providerId: multiSport, cardsDeclared: declared, cardsUsed: used, coveredMinor: covered },
        },
      ])
    })

    it('tells the settlement once, with the covered amount', async () => {
      const hook = jest.spyOn(app.get<Settlement>(SETTLEMENT), 'benefitCardsConfirmed')
      const { bookingId, orderId } = await booking(2)
      await checkIn(bookingId, withCards([entry(bookingId, 1)])).expect(200)
      expect(hook).toHaveBeenCalledTimes(1)
      expect(hook).toHaveBeenCalledWith(expect.anything(), {
        orderId,
        bookingId,
        providerId: multiSport,
        coveredMinor: 15_000,
      })
    })

    it('refuses an unconfirmed use without an entry, naming the booking; nothing is written', async () => {
      const { bookingId } = await booking(2)
      for (const body of [withCards([]), { expectedVersion: 0, via: 'manual', siblings: [] }]) {
        const res = await checkIn(bookingId, body)
        expect({ status: res.status, body: res.body }).toEqual({ status: 409, body: unconfirmed(bookingId) })
      }
      expect(await statusOf(bookingId)).toEqual({ status: 'confirmed_unpaid' })
      expect((await useOf(bookingId))?.cardsUsed).toBeNull()
    })

    it('refuses another provider than the use has, and more cards than the court time needs', async () => {
      const { bookingId } = await booking(2)
      const other = await checkIn(bookingId, withCards([entry(bookingId, 1, studentska)]))
      expect({ status: other.status, body: other.body }).toEqual({ status: 409, body: NOT_APPLICABLE })
      const many = await checkIn(bookingId, withCards([entry(bookingId, 3)]))
      expect({ status: many.status, body: many.body }).toEqual({ status: 409, body: tooMany(2) })
      expect(await statusOf(bookingId)).toEqual({ status: 'confirmed_unpaid' })
    })

    it('covers play pro rata, a surcharge with it, and never an add-on', async () => {
      const { bookingId } = await booking(2)
      await onJih(async (tx) => {
        const { orderId } = await tx.booking.findUniqueOrThrow({ where: { id: bookingId }, select: { orderId: true } })
        const line = { centreId: JIH, orderId, bookingId, quantity: 1, vatRateBp: 2100 }
        await tx.orderLine.create({
          data: { ...line, kind: 'add_on', label: 'Raketa', unitPriceMinor: 5000, amountMinor: 5000 },
        })
        await tx.orderLine.create({
          data: { ...line, kind: 'surcharge', label: 'Světla', unitPriceMinor: 3000, amountMinor: 3000 },
        })
      })
      const view = await lookup(bookingId).expect(200)
      expect(view.body.reasons[0]).toMatchObject({ kind: 'verify_benefit', amountMinor: 5000 })
      expect(view.body.benefitCards[0].offers[0].options).toEqual([
        { cards: 0, coveredMinutes: 0, coveredMinor: 0, remainderMinor: 38_000 },
        { cards: 1, coveredMinutes: 30, coveredMinor: 16_500, remainderMinor: 21_500 },
        { cards: 2, coveredMinutes: 60, coveredMinor: 33_000, remainderMinor: 5000 },
      ])
    })

    describe('a card first shown at the desk', () => {
      it('creates the use with no cards declared; 0 cards leave no row', async () => {
        const none = await booking(null)
        await checkIn(none.bookingId, withCards([entry(none.bookingId, 0)])).expect(200)
        expect(await useOf(none.bookingId)).toBeNull()
        expect(await checkInEvents(none.bookingId)).toEqual([{ method: 'desk_manual', reasons: ['unpaid'] }])
        await cancelActiveBookings(db)

        const { bookingId } = await booking(null)
        const res = await checkIn(bookingId, withCards([entry(bookingId, 1)])).expect(200)
        expect(res.body.reasons).toMatchObject([{ kind: 'unpaid', amountMinor: 15_000 }])
        expect(await useOf(bookingId)).toEqual(confirmedUse(0, 1, 30, 15_000))
        expect(await checkInEvents(bookingId)).toEqual([
          {
            method: 'desk_manual',
            reasons: ['unpaid'],
            benefit: { providerId: multiSport, cardsDeclared: 0, cardsUsed: 1, coveredMinor: 15_000 },
          },
        ])
      })

      it('is refused on a booking with anything settled, for a scheme not on offer, and beyond the court time', async () => {
        const paid = await booking(null, { status: 'confirmed_paid', paid: true })
        const settled = await checkIn(paid.bookingId, withCards([entry(paid.bookingId, 1)]))
        expect({ status: settled.status, body: settled.body }).toEqual({ status: 409, body: NOT_APPLICABLE })
        await cancelActiveBookings(db)

        const { bookingId } = await booking(null)
        const notOffered = await checkIn(bookingId, withCards([entry(bookingId, 1, studentska)]))
        expect({ status: notOffered.status, body: notOffered.body }).toEqual({ status: 409, body: NOT_COVERED })
        const many = await checkIn(bookingId, withCards([entry(bookingId, 3)]))
        expect({ status: many.status, body: many.body }).toEqual({ status: 409, body: tooMany(2) })
        expect(await useOf(bookingId)).toBeNull()
      })
    })

    describe('siblings', () => {
      it('each booking keeps its own count and remainder; the view lists both, in display order', async () => {
        const { ids } = await twoCourts([2, 2])
        const view = await lookup(ids[0]).expect(200)
        expect(view.body.benefitCards.map((c: { bookingId: string }) => c.bookingId)).toEqual(ids)
        const res = await checkIn(
          ids[0],
          withCards([entry(ids[0], 2), entry(ids[1], 1)], { siblings: [{ bookingId: ids[1], expectedVersion: 0 }] }),
        ).expect(200)
        expect(res.body.reasons).toEqual([])
        expect(await useOf(ids[0])).toEqual(confirmedUse(2, 2, 60, 30_000))
        expect(await useOf(ids[1])).toEqual(confirmedUse(2, 1, 30, 15_000))
      })

      it('a stale sibling rolls everything back: no use confirmed, no status changed', async () => {
        const { ids } = await twoCourts([2, 2])
        const res = await checkIn(
          ids[0],
          withCards([entry(ids[0], 2), entry(ids[1], 2)], { siblings: [{ bookingId: ids[1], expectedVersion: 7 }] }),
        )
        expect({ status: res.status, code: res.body.code }).toEqual({ status: 409, code: 'BOOKING_CHANGED' })
        for (const id of ids) {
          expect(await statusOf(id)).toEqual({ status: 'confirmed_unpaid' })
          expect((await useOf(id))?.cardsUsed).toBeNull()
        }
      })

      it('a ticked sibling with cards and no entry is refused by its id; an unticked one keeps its pending use', async () => {
        const { ids } = await twoCourts([2, 2])
        const missing = await checkIn(
          ids[0],
          withCards([entry(ids[0], 2)], { siblings: [{ bookingId: ids[1], expectedVersion: 0 }] }),
        )
        expect({ status: missing.status, body: missing.body }).toEqual({ status: 409, body: unconfirmed(ids[1]) })
        await checkIn(ids[0], withCards([entry(ids[0], 2)])).expect(200)
        expect((await useOf(ids[1]))?.cardsUsed).toBeNull()
        expect(await statusOf(ids[1])).toEqual({ status: 'confirmed_unpaid' })
      })

      it('a sibling with no cards: its unpaid figure comes with the entry, and a card can be added', async () => {
        const { ids } = await twoCourts([2, null])
        const view = await lookup(ids[0]).expect(200)
        expect(view.body.benefitCards[1]).toMatchObject({
          bookingId: ids[1],
          provider: null,
          cardsDeclared: 0,
          outstandingMinor: 30_000,
        })
        await checkIn(
          ids[0],
          withCards([entry(ids[0], 2), entry(ids[1], 1)], { siblings: [{ bookingId: ids[1], expectedVersion: 0 }] }),
        ).expect(200)
        expect(await useOf(ids[1])).toEqual(confirmedUse(0, 1, 30, 15_000))
      })
    })

    it('a late check-in beyond 48 hours confirms as any other', async () => {
      const startsAt = new Date(new Date(NOW).getTime() - 72 * HOUR_MS)
      const { bookingId } = await booking(2, { startsAt })
      const res = await checkIn(bookingId, withCards([entry(bookingId, 1)])).expect(200)
      expect(res.body.status).toBe('checked_in')
      expect(await useOf(bookingId)).toEqual(confirmedUse(2, 1, 30, 15_000))
    })

    describe('security (§11.1)', () => {
      it('keeps the staff matrix with cards in the body', async () => {
        const { bookingId } = await booking(2)
        await expectStaffProtected(app, 'post', jihUrl(checkInOf(bookingId)), { minRole: StaffRoleEnum.RECEPTION })
      })

      it('rejects every forged field, a bad count, a repeated booking and too many entries (XC-8)', async () => {
        const { bookingId } = await booking(2)
        for (const forged of ['coveredMinor', 'coveredMinutes', 'staffId', 'confirmedAt', 'remainderMinor']) {
          const res = await checkIn(bookingId, withCards([{ ...entry(bookingId, 1), [forged]: 1 }]))
          expect(res.status).toBe(400)
          expect(res.body.details).toContain(`benefitCards.0.property ${forged} should not exist`)
        }
        for (const cardsUsed of [-1, 481, 1.5, '1']) {
          const res = await checkIn(bookingId, withCards([{ ...entry(bookingId, 1), cardsUsed }]))
          expect({ status: res.status, code: res.body.code }).toEqual({ status: 400, code: 'VALIDATION_FAILED' })
        }
        const twice = await checkIn(bookingId, withCards([entry(bookingId, 1), entry(bookingId.toUpperCase(), 1)]))
        expect(twice.body).toEqual(invalid(['benefitCards must not repeat a booking']))
        const lots = await checkIn(bookingId, withCards(Array.from({ length: 9 }, () => entry(bookingId, 1))))
        expect(lots.status).toBe(400)
        expect(await statusOf(bookingId)).toEqual({ status: 'confirmed_unpaid' })
      })

      it('an entry outside the action is 400; a foreign provider is 404 (XC-3)', async () => {
        const { bookingId } = await booking(2)
        const severId = await severBookingId(db)
        const later = await booking(2, { startsAt: jihAt(TODAY, '18:00') })
        for (const stranger of [severId, later.bookingId]) {
          const res = await checkIn(bookingId, withCards([entry(stranger, 1)]))
          expect({ status: res.status, code: res.body.code }).toEqual({ status: 400, code: 'VALIDATION_FAILED' })
        }
        const foreign = await checkIn(bookingId, withCards([entry(bookingId, 1, severMultiSport)]))
        expect({ status: foreign.status, body: foreign.body }).toEqual({
          status: 404,
          body: RECORD_NOT_FOUND,
        })
        expect(await statusOf(bookingId)).toEqual({ status: 'confirmed_unpaid' })
      })
    })
  })

  describe(`[POST] ${RECEPTION_BOOKINGS}/:bookingId/${CHECK_IN_PATH}/${UNDO_PATH}`, () => {
    it('clears the confirmation in one transaction; the booking needs the desk again and the events hold both', async () => {
      const { bookingId } = await booking(2)
      await checkIn(bookingId, withCards([entry(bookingId, 1)])).expect(200)
      const res = await undo(bookingId, 1).expect(200)

      expect(res.body.status).toBe('confirmed_unpaid')
      expect(res.body.reasons).toMatchObject([{ kind: 'verify_benefit', amountMinor: 0, cards: 2 }])
      expect(res.body.benefitCards[0]).toMatchObject({ cardsDeclared: 2, cardsUsed: null, outstandingMinor: 30_000 })
      expect(await useOf(bookingId)).toEqual({
        providerId: multiSport,
        cardsDeclared: 2,
        minutesPerCard: 30,
        cardsUsed: null,
        coveredMinutes: null,
        coveredMinor: null,
        confirmedAt: null,
        confirmedByStaffId: null,
        updatedBy: receptionAccount,
      })
      expect(await checkInEvents(bookingId)).toEqual([
        {
          method: 'desk_manual',
          reasons: ['verify_benefit'],
          benefit: { providerId: multiSport, cardsDeclared: 2, cardsUsed: 1, coveredMinor: 15_000 },
        },
        { reason: 'check_in_undone', benefit: { providerId: multiSport, cardsUsed: null } },
      ])
      expect((await dayBlock(bookingId))?.attention).toBe('verify_benefit')
    })

    it('hard-deletes a row with no cards declared; the event keeps what happened; a re-check-in can add it again', async () => {
      const { bookingId } = await booking(null)
      await checkIn(bookingId, withCards([entry(bookingId, 2)])).expect(200)
      const res = await undo(bookingId, 1).expect(200)
      expect(res.body.reasons.map((reason: { kind: string }) => reason.kind)).toEqual(['unpaid'])
      expect(await useOf(bookingId)).toBeNull()
      await checkIn(bookingId, withCards([entry(bookingId, 1)], { expectedVersion: 2 })).expect(200)
      expect(await useOf(bookingId)).toEqual(confirmedUse(0, 1, 30, 15_000))
    })

    it('leaves a re-check-in with another count', async () => {
      const { bookingId } = await booking(2)
      await checkIn(bookingId, withCards([entry(bookingId, 1)])).expect(200)
      await undo(bookingId, 1).expect(200)
      const again = await checkIn(bookingId, withCards([entry(bookingId, 2)], { expectedVersion: 2 })).expect(200)
      expect(again.body.reasons).toEqual([])
      expect(await useOf(bookingId)).toEqual(confirmedUse(2, 2, 60, 30_000))
    })
  })

  describe('the readers', () => {
    it('a pending booking: the mark, not the money; the card and panel show what the cards would leave', async () => {
      const { bookingId } = await booking(1)
      expect(await dayBlock(bookingId)).toMatchObject({
        attention: 'verify_benefit',
        benefitMark: 'MS',
        payment: { state: 'unpaid', outstandingMinor: 30_000 },
      })
      const summary = {
        providerName: 'MultiSport',
        cardsDeclared: 1,
        cardsUsed: null,
        coveredMinor: 15_000,
        remainderMinor: 15_000,
      }
      const onPanel = await panel(bookingId)
      expect(onPanel.attention).toBe('verify_benefit')
      expect(onPanel.benefit).toEqual(summary)
      const onHover = await hover(bookingId)
      expect(onHover.benefit).toEqual(summary)
      expect(onHover.payment).toMatchObject({ settledMinor: 0, paidMinor: 0, outstandingMinor: 30_000 })
    })

    it('after check-in: the block is unpaid at the remainder, the mark is gone, the hover keeps paid apart', async () => {
      const { bookingId } = await booking(2)
      await checkIn(bookingId, withCards([entry(bookingId, 1)])).expect(200)
      expect(await dayBlock(bookingId)).toMatchObject({
        attention: 'unpaid',
        benefitMark: null,
        payment: { state: 'partly_paid', outstandingMinor: 15_000 },
      })
      const summary = {
        providerName: 'MultiSport',
        cardsDeclared: 2,
        cardsUsed: 1,
        coveredMinor: 15_000,
        remainderMinor: 15_000,
      }
      const onPanel = await panel(bookingId)
      expect(onPanel.benefit).toEqual(summary)
      expect(onPanel.payment).toEqual({ state: 'partly_paid', settledMinor: 15_000, outstandingMinor: 15_000 })
      const onHover = await hover(bookingId)
      expect(onHover.benefit).toEqual(summary)
      expect(onHover.payment).toEqual({
        state: 'partly_paid',
        totalMinor: 30_000,
        settledMinor: 15_000,
        paidMinor: 0,
        outstandingMinor: 15_000,
        payLater: true,
      })
    })

    it('after check-in fully covered: the block has no mark at all', async () => {
      const { bookingId } = await booking(2)
      await checkIn(bookingId, withCards([entry(bookingId, 2)])).expect(200)
      expect(await dayBlock(bookingId)).toMatchObject({
        attention: null,
        benefitMark: null,
        payment: { state: 'paid', outstandingMinor: 0 },
      })
    })

    it('a closure wins over the attention, and the mark stays so the block is not faded', async () => {
      const { bookingId } = await booking(2)
      const closure = await onJih((tx) =>
        tx.resourceClosure.create({
          data: {
            centreId: JIH,
            resourceId: KURT_4,
            startsAt: AT_11,
            endsAt: jihAt(TODAY, '12:00'),
            reasonKind: 'repair',
            reason: 'Oprava',
          },
        }),
      )
      try {
        expect(await dayBlock(bookingId)).toMatchObject({ attention: 'closure', benefitMark: 'MS' })
      } finally {
        await onJih((tx) => tx.resourceClosure.delete({ where: { id: closure.id } }))
      }
    })

    it('my bookings show the customer the same figures, before and after the desk', async () => {
      const { bookingId } = await onJih(async (tx) => {
        const made = await cardBooking(tx, {
          profileId: PEOPLE_IDS.jihCustomer,
          startsAt: AT_11,
          status: 'confirmed_unpaid',
          payLater: true,
        })
        await declare(tx, made.bookingId, 2)
        return made
      })
      const mine = () => get(`/${MY_BOOKINGS_PATH}/${bookingId}`, 'test-customer').expect(200)
      expect((await mine()).body).toMatchObject({
        status: 'confirmed_unpaid',
        benefit: { cardsDeclared: 2, cardsUsed: null, coveredMinor: 30_000, remainderMinor: 0 },
        payment: { state: 'unpaid', settledMinor: 0, outstandingMinor: 30_000 },
      })
      await checkIn(bookingId, withCards([entry(bookingId, 1)])).expect(200)
      expect((await mine()).body).toMatchObject({
        status: 'checked_in',
        benefit: { cardsDeclared: 2, cardsUsed: 1, coveredMinor: 15_000, remainderMinor: 15_000 },
        payment: { state: 'partly_paid', settledMinor: 15_000, outstandingMinor: 15_000 },
      })
    })

    it('the history resolves the scheme by name: declared, used, undone, added', async () => {
      const { bookingId } = await booking(2)
      await onJih((tx) =>
        tx.bookingEvent.create({
          data: {
            centreId: JIH,
            bookingId,
            kind: 'status_changed',
            toStatus: 'confirmed_unpaid',
            actorKind: 'customer',
            details: { benefit: { providerId: multiSport, cards: 2 } },
          },
        }),
      )
      await checkIn(bookingId, withCards([entry(bookingId, 1)])).expect(200)
      await undo(bookingId, 1).expect(200)
      const { history } = await panel(bookingId)
      const withBenefit = (history as { details: { benefit?: object } }[]).flatMap(({ details }) =>
        details.benefit ? [details.benefit] : [],
      )
      expect(withBenefit).toEqual([
        { providerName: 'MultiSport', cardsUsed: null },
        { providerName: 'MultiSport', cardsDeclared: 2, cardsUsed: 1, coveredMinor: 15_000 },
        { providerName: 'MultiSport', cardsDeclared: 2 },
      ])
    })

    it('arrivals name the waiting cards', async () => {
      const { bookingId } = await booking(2)
      const res = await get(`${CHECK_INS}/${ARRIVALS_PATH}`).expect(200)
      expect(res.body.items).toMatchObject([
        { bookingId, needsCheckIn: true, benefit: { providerName: 'MultiSport', cards: 2 } },
      ])
      await checkIn(bookingId, withCards([entry(bookingId, 2)])).expect(200)
      const after = await get(`${CHECK_INS}/${ARRIVALS_PATH}`).expect(200)
      expect(after.body.items).toMatchObject([{ bookingId, checkedIn: true, benefit: null }])
    })
  })

  describe(`[POST] ${RECEPTION_BOOKINGS}/:bookingId/${MOVE_PATH}`, () => {
    const moved = async (id: string, minutes: number, version = 0) => {
      const target = { resourceId: KURT_4, startsAt: jihAt(TODAY, '14:00').toISOString(), minutes }
      const preview = await post(`${RECEPTION_BOOKINGS}/${id}/${MOVE_PREVIEW_PATH}`, target).expect(200)
      return post(`${RECEPTION_BOOKINGS}/${id}/${MOVE_PATH}`, {
        ...target,
        expectedFingerprint: (preview.body as { fingerprint: string }).fingerprint,
        expectedVersion: version,
      })
    }

    it('a shorter booking clamps the declared cards, says so in the event, and the options follow the new price', async () => {
      const { bookingId } = await booking(3, { minutes: 90, priceMinor: 45_000 })
      const res = await moved(bookingId, 60)
      expect(res.status).toBe(200)
      expect((await useOf(bookingId))?.cardsDeclared).toBe(2)
      expect(res.body.benefit).toMatchObject({ cardsDeclared: 2, cardsUsed: null })
      const details = (res.body.history as { kind: string; details: object }[]).find((h) => h.kind === 'moved')?.details
      expect(details).toMatchObject({
        benefit: { providerName: 'MultiSport', fromCards: 3, toCards: 2, minutes: 60 },
      })
      const view = await lookup(bookingId).expect(200)
      const total = (res.body as { totalMinor: number }).totalMinor
      expect(view.body.benefitCards[0].offers[0].maxCards).toBe(2)
      expect(view.body.benefitCards[0].offers[0].options[0].remainderMinor).toBe(total)
      expect(view.body.benefitCards[0].offers[0].options[2].remainderMinor).toBe(0)
    })

    it('a longer booking keeps the declared cards, so the remainder grows; nothing in the event', async () => {
      const { bookingId } = await booking(2)
      const res = await moved(bookingId, 90)
      expect(res.status).toBe(200)
      expect((await useOf(bookingId))?.cardsDeclared).toBe(2)
      const details = (res.body.history as { kind: string; details: { benefit?: object } }[]).find(
        (h) => h.kind === 'moved',
      )?.details
      expect(details?.benefit).toBeUndefined()
      const view = await lookup(bookingId).expect(200)
      expect(view.body.benefitCards[0].offers[0].maxCards).toBe(3)
      expect(view.body.reasons[0].amountMinor).toBeGreaterThan(0)
    })
  })

  describe(`[GET] ${CHECK_INS}/${UNRESOLVED_CARDS_PATH}`, () => {
    const ended = (daysAgo: number, cards: number | null = 2, extra: Partial<CardBookingInput> = {}) =>
      booking(cards, { startsAt: new Date(new Date(NOW).getTime() - daysAgo * DAY_MS), ...extra })

    it('has the staff security matrix and never caches', async () => {
      await expectStaffProtected(app, 'get', jihUrl(`${CHECK_INS}/${UNRESOLVED_CARDS_PATH}`), {
        minRole: StaffRoleEnum.RECEPTION,
      })
      const res = await unresolved().expect(200)
      expect(res.headers['cache-control']).toContain('no-store')
    })

    it('lists ended bookings with unconfirmed cards from the last 62 days, oldest first, with the cards', async () => {
      const recent = await ended(1)
      const oldest = await ended(61)
      await ended(63)
      await ended(2, null)
      await booking(2, { startsAt: jihAt(TODAY, '18:00') })
      const res = await unresolved().expect(200)
      expect(res.body.items.map((item: { bookingId: string }) => item.bookingId)).toEqual([
        oldest.bookingId,
        recent.bookingId,
      ])
      expect(res.body.items[1]).toMatchObject({
        status: 'confirmed_unpaid',
        customerName: 'Radek Beneš',
        activityName: 'Squash',
        resourceName: 'Kurt 4',
        needsCheckIn: true,
        benefit: { providerName: 'MultiSport', cards: 2 },
      })
    })

    it('stops at the limit, keeping the oldest', async () => {
      const ids: string[] = []
      for (let i = 0; i < 51; i++) ids.push((await ended(1 + i)).bookingId)
      const res = await unresolved().expect(200)
      expect(res.body.items).toHaveLength(50)
      expect(res.body.items[0].bookingId).toBe(ids[50])
    })

    it('resolved by a check-in and by a no-show; Review Focus 2: a cancelled court leaves the list and the report', async () => {
      const checked = await ended(3)
      const noShown = await ended(4)
      const { ids } = await onJih(async (tx) => {
        const profileId = await deskProfile(tx, { firstName: 'Iva', lastName: 'Malá', phoneE164: null })
        const startsAt = new Date(new Date(NOW).getTime() - 5 * DAY_MS)
        const order = await ownerOrder(tx, {
          profileId,
          courts: [1, 2],
          startsAt,
          endsAt: new Date(startsAt.getTime() + HOUR_MS),
          lineMinor: 30_000,
        })
        for (const id of order.bookingIds) await declare(tx, id, 2)
        await tx.booking.update({ where: { id: order.bookingIds[0] }, data: { status: 'cancelled' } })
        return { ids: order.bookingIds as [string, string] }
      })
      await checkIn(checked.bookingId, withCards([entry(checked.bookingId, 2)])).expect(200)
      const preview = await panel(noShown.bookingId)
      await post(`${RECEPTION_BOOKINGS}/${noShown.bookingId}/no-show`, {
        expectedVersion: 0,
        expectedFeeMinor: preview.actions.noShow.feeMinor,
      }).expect(200)
      const res = await unresolved().expect(200)
      expect(res.body.items.map((item: { bookingId: string }) => item.bookingId)).toEqual([ids[1]])

      const report = await get(`/${BENEFIT_REPORT_PATH}?month=2026-11`, 'test-centre-admin').expect(200)
      expect(report.body.unresolved).toBe(1)
      expect(report.body.providers).toMatchObject([{ name: 'MultiSport', visits: 1, cards: 2, noShows: 1 }])
    })
  })

  describe('the completion sweep', () => {
    const asTenant = <T>(fn: (tx: Parameters<Parameters<TenantDb['run']>[1]>[0]) => Promise<T>) =>
      app.get(TenantDb).run(JIH, fn)

    it('leaves a pending booking open, past its end, under when_needed (BEN-4)', async () => {
      const { bookingId } = await booking(2, { startsAt: new Date(new Date(NOW).getTime() - 2 * HOUR_MS) })
      const completion = app.get(BookingCompletionService)
      await asTenant((tx) => completion.completeBatch(tx, new Date(NOW), null, 200))
      expect(await statusOf(bookingId)).toEqual({ status: 'confirmed_unpaid' })
    })

    it('Review Focus 4: check in, undo, the sweep past the end: pending again and on the unresolved list', async () => {
      const { bookingId } = await booking(2)
      await checkIn(bookingId, withCards([entry(bookingId, 2)])).expect(200)
      await undo(bookingId, 1).expect(200)
      const later = new Date(AT_11.getTime() + 2 * HOUR_MS)
      freezeDate(later.toISOString())
      const completion = app.get(BookingCompletionService)
      await asTenant((tx) => completion.completeBatch(tx, later, null, 200))

      expect(await statusOf(bookingId)).toEqual({ status: 'confirmed_unpaid' })
      expect((await useOf(bookingId))?.cardsUsed).toBeNull()
      const res = await unresolved().expect(200)
      expect(res.body.items.map((item: { bookingId: string }) => item.bookingId)).toEqual([bookingId])
    })
  })

  describe('a merge', () => {
    it('Review Focus 3: the use follows the booking to the survivor, and check-in confirms it', async () => {
      const survivor = PEOPLE_IDS.jihCustomer
      const { duplicate, bookingId } = await onJih(async (tx) => {
        const profile = await deskProfile(tx, { firstName: 'Jana', lastName: 'Nováková', phoneE164: null })
        const made = await cardBooking(tx, { profileId: profile, startsAt: AT_11, status: 'confirmed_unpaid' })
        await participate(tx, made.bookingId, profile)
        await declare(tx, made.bookingId, 2)
        return { duplicate: profile, bookingId: made.bookingId }
      })
      await post(`/${CUSTOMERS_TAG}/${MERGE_PATH.replace(`:${CUSTOMER_PARAM}`, survivor)}`, {
        duplicateId: duplicate,
      }).expect(200)

      const mine = await get(`/${MY_BOOKINGS_PATH}/${bookingId}`, 'test-customer').expect(200)
      expect(mine.body.benefit).toMatchObject({ providerName: 'MultiSport', cardsDeclared: 2, cardsUsed: null })
      const moved = await onJih((tx) =>
        tx.benefitCardUse.findFirstOrThrow({
          where: { bookingId },
          select: { booking: { select: { bookerProfileId: true } }, cardsUsed: true },
        }),
      )
      expect(moved).toEqual({ booking: { bookerProfileId: survivor }, cardsUsed: null })
      const view = await lookup(bookingId).expect(200)
      expect(view.body.customer.id).toBe(survivor)
      const version = (view.body as { version: number }).version
      await checkIn(bookingId, withCards([entry(bookingId, 2)], { expectedVersion: version })).expect(200)
      expect(await useOf(bookingId)).toEqual(confirmedUse(2, 2, 60, 30_000))
    })
  })

  it('a cancellation path stays free of the cards: a cancelled pending booking keeps its row, with no confirmation', async () => {
    const { bookingId } = await booking(2, { startsAt: jihAt(TODAY, '18:00') })
    const preview = await panel(bookingId)
    await post(`${RECEPTION_BOOKINGS}/${bookingId}/${CANCEL_PATH}`, {
      expectedVersion: 0,
      expectedFeeMinor: preview.actions.cancel.feeMinor,
    }).expect(200)
    expect((await useOf(bookingId))?.cardsUsed).toBeNull()
    expect((await unresolved().expect(200)).body.items).toEqual([])
  })
})
