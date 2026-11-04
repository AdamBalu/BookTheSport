import { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { BookingStatus, GroupMembershipSource } from '../../generated/prisma'
import { TEST_IDENTITIES, TestUsername } from '../../prisma/seed/identities.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { PRICING_IDS } from '../../prisma/seed/pricing.seed'
import { CARD_VIEW_COALESCE_MS } from '../../src/audit/personal-data-access.service'
import { StaffRoleEnum } from '../../src/auth/authorization/staff-role.enum'
import { addDays, fromLocalDate } from '../../src/catalogue/availability/local-time'
import { CUSTOMERS_TAG } from '../../src/customer/config'
import { CARD_PATH, CUSTOMER_PARAM } from '../../src/customer-desk/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { accountIdOf, getAuthHeader } from '../utils/auth.utils'
import { jihAt } from '../utils/booking.utils'
import { centreUrl, inCentre } from '../utils/centre.utils'
import { freezeDate } from '../utils/clock.utils'
import { expectForeignCentre404, expectStaffProtected } from '../utils/security.utils'
import { createSupportGrant, deleteSupportGrants } from '../utils/support.utils'
import { cardBooking, createCardTestApp, deskProfile, JIH } from './card-fixtures'

const AT = '2026-11-04T09:00:00.000Z'
const TODAY = '2026-11-04'
const day = (n: number) => addDays(TODAY, n)
const later = (ms: number) => new Date(new Date(AT).getTime() + ms).toISOString()
const EVA = PEOPLE_IDS.evaSvobodova
const EVA_PHONE = '+420605987654'
const G = PRICING_IDS.groups
const NOTES = 51
const cardOf = (id: string) => `/${CUSTOMERS_TAG}/${CARD_PATH.replace(`:${CUSTOMER_PARAM}`, id)}`
const jih = (id: string) => centreUrl('jih', cardOf(id))

/**
 * Customers T3 (design §2.3, §4, §8.2; CUS-2, CUS-5, XC-16): `GET /customers/:customerId/card` composes the profile,
 * the memberships, the grantable groups, booking's reader, the duplicates and the notes for reception and the centre
 * admin, answers 409 for a merged profile and 404 for another centre's, never caches, and logs the view once per staff
 * member and customer per 5 minutes.
 */
describe('CustomerCardController', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  type FixtureId =
    | 'today'
    | 'soon'
    | 'later'
    | 'lateCancel'
    | 'lateCancelOrder'
    | 'dupA'
    | 'dupB'
    | 'dupC'
    | 'dupD'
    | 'merged'
    | 'dismissed'
    | 'newestNote'
    | 'blocked'
  const ids = {} as Record<FixtureId, string>
  let staff: Record<'reception' | 'invited', string>

  beforeAll(async () => {
    ;({ app, db } = await createCardTestApp())
    const staffOf = async (username: TestUsername) =>
      (
        await db.staffMember.findFirstOrThrow({
          where: { centreId: JIH, userAccount: { keycloakSubject: TEST_IDENTITIES[username].subject } },
        })
      ).id
    staff = { reception: await staffOf('test-reception'), invited: await staffOf('test-invited-reception') }
    await inCentre(db, JIH, async (tx) => {
      await tx.customerProfile.update({
        where: { id: EVA },
        data: { createdAt: new Date('2025-03-14T10:00:00.000Z'), emailNormalized: 'eva.svobodova@example.cz' },
      })
      // Členové granted at the desk; a revoked and an expired membership are not shown.
      const membership = { centreId: JIH, customerProfileId: EVA }
      await tx.customerGroupMembership.createMany({
        data: [
          {
            ...membership,
            groupId: G.clenove,
            source: GroupMembershipSource.manual,
            validFrom: fromLocalDate('2026-11-01'),
            grantedByStaffId: staff.reception,
          },
          {
            ...membership,
            groupId: G.seniori,
            source: GroupMembershipSource.desk_verified,
            validFrom: fromLocalDate('2026-01-01'),
            revokedAt: new Date('2026-10-01T10:00:00.000Z'),
          },
          {
            ...membership,
            groupId: G.vsLiga,
            source: GroupMembershipSource.manual,
            validFrom: fromLocalDate('2026-01-01'),
            validUntil: fromLocalDate('2026-10-31'),
          },
        ],
      })
      ids.today = (
        await cardBooking(tx, {
          profileId: EVA,
          startsAt: jihAt(TODAY, '18:00'),
          status: BookingStatus.confirmed_unpaid,
          payLater: true,
        })
      ).bookingId
      ids.soon = (
        await cardBooking(tx, {
          profileId: EVA,
          startsAt: jihAt(day(2), '17:00'),
          status: BookingStatus.confirmed_paid,
          paid: true,
        })
      ).bookingId
      ids.later = (
        await cardBooking(tx, {
          profileId: EVA,
          startsAt: jihAt(day(5), '19:00'),
          status: BookingStatus.confirmed_unpaid,
        })
      ).bookingId
      const lateCancel = await cardBooking(tx, {
        profileId: EVA,
        startsAt: jihAt(day(-8), '18:00'),
        status: BookingStatus.cancelled,
        fee: { kind: 'cancellation_fee', amountMinor: 15_000, dueMinor: 15_000, at: jihAt(day(-8), '08:00') },
      })
      ids.lateCancel = lateCancel.bookingId
      ids.lateCancelOrder = lateCancel.orderId
      await cardBooking(tx, {
        profileId: EVA,
        startsAt: jihAt(day(-30), '18:00'),
        status: BookingStatus.no_show,
        paid: true,
        fee: { kind: 'no_show_fee', amountMinor: 30_000, dueMinor: null, at: jihAt(day(-30), '19:00') },
      })

      // Possible duplicates: the same phone. A merged and a dismissed one are not; at most the three oldest.
      const dup = (lastName: string, createdAt: string) =>
        deskProfile(tx, { firstName: 'Eva', lastName, phoneE164: EVA_PHONE, createdAt: new Date(createdAt) })
      ids.dupA = await dup('Svobodová', '2025-01-01T10:00:00.000Z')
      ids.dupB = await dup('Svobodova', '2025-02-01T10:00:00.000Z')
      ids.dupC = await dup('Svobodová-Malá', '2025-04-01T10:00:00.000Z')
      ids.dupD = await dup('Svobodová', '2025-05-01T10:00:00.000Z')
      ids.merged = await dup('Svobodová', '2024-01-01T10:00:00.000Z')
      ids.dismissed = await dup('Svobodová', '2024-06-01T10:00:00.000Z')
      await tx.customerProfile.update({
        where: { id: ids.merged },
        data: { mergedIntoId: EVA, mergedAt: new Date('2025-06-01T10:00:00.000Z') },
      })
      const [profileAId, profileBId] = [EVA, ids.dismissed].sort() as [string, string]
      await tx.customerDuplicateDismissal.create({
        data: { centreId: JIH, profileAId, profileBId, dismissedByStaffId: staff.reception },
      })
      await cardBooking(tx, {
        profileId: ids.dupA,
        startsAt: jihAt(day(-50), '18:00'),
        status: BookingStatus.completed,
      })

      // Notes: 51 by reception, the newest by a colleague who never activated their account, one deleted.
      const base = new Date(AT).getTime() - 3_600_000
      await tx.customerNote.createMany({
        data: Array.from({ length: NOTES }, (_, i) => ({
          centreId: JIH,
          customerProfileId: EVA,
          authorStaffId: staff.reception,
          text: `Poznámka ${String(i)}`,
          createdAt: new Date(base - i * 60_000),
        })),
      })
      const note = { centreId: JIH, customerProfileId: EVA, authorStaffId: staff.invited }
      ids.newestNote = (
        await tx.customerNote.create({
          data: { ...note, text: 'Preferuje kurt 6', createdAt: new Date(base + 60_000) },
        })
      ).id
      await tx.customerNote.create({
        data: { ...note, text: 'Smazaná', createdAt: new Date(base + 120_000), deletedAt: new Date(base + 180_000) },
      })

      // Petr: blocked by the colleague who never activated their account.
      ids.blocked = await deskProfile(tx, { firstName: 'Petr', lastName: 'Dvořák', phoneE164: null })
      await tx.customerProfile.update({
        where: { id: ids.blocked },
        data: {
          blockedAt: new Date('2026-10-20T10:00:00.000Z'),
          blockReason: 'Neplatí dluhy.',
          blockedByStaffId: staff.invited,
        },
      })
    })
  })

  beforeEach(() => {
    freezeDate(AT)
  })

  afterEach(async () => {
    jest.useRealTimers()
    await db.personalDataAccess.deleteMany({ where: { centreId: JIH } })
  })

  afterAll(async () => {
    await app.close()
  })

  const api = () => request(app.getHttpServer())
  const get = (id: string, username: TestUsername = 'test-reception') => api().get(jih(id)).set(getAuthHeader(username))

  const squash = (date: string, startMinute: number) => ({
    date,
    startMinute,
    endMinute: startMinute + 60,
    minutes: 60,
    activityName: 'Squash',
    resourceName: 'Kurt 4',
  })
  const side = (id: string, lastName: string, createdAt: string, bookingCount = 0) => ({
    id,
    customerNumber: expect.any(String),
    firstName: 'Eva',
    lastName,
    phoneE164: EVA_PHONE,
    email: null,
    hasAccount: false,
    createdAt,
    bookingCount,
  })
  const validity = (kind: string) => ({ kind, untilDate: null, untilMmdd: null, months: null })
  const studenti = (revocable: boolean) => ({
    id: expect.any(Number),
    groupId: G.studenti,
    groupName: 'Studenti',
    joinRule: 'desk_verified',
    source: 'desk_verified',
    validFrom: '2026-09-01',
    validUntil: '2026-12-31',
    grantedByName: null,
    grantedAt: expect.any(String),
    revocable,
    revokedAt: null,
  })
  const clenove = (revocable: boolean) => ({
    id: expect.any(Number),
    groupId: G.clenove,
    groupName: 'Členové',
    joinRule: 'manual',
    source: 'manual',
    validFrom: '2026-11-01',
    validUntil: null,
    grantedByName: 'Test Reception',
    grantedAt: expect.any(String),
    revocable,
    revokedAt: null,
  })
  const notes = (receptionDeletable: boolean, colleagueDeletable: boolean) => {
    const base = new Date(AT).getTime() - 3_600_000
    return [
      {
        id: ids.newestNote,
        text: 'Preferuje kurt 6',
        authorName: null,
        createdAt: new Date(base + 60_000).toISOString(),
        deletable: colleagueDeletable,
      },
      ...Array.from({ length: 49 }, (_, i) => ({
        id: expect.any(String),
        text: `Poznámka ${String(i)}`,
        authorName: 'Test Reception',
        createdAt: new Date(base - i * 60_000).toISOString(),
        deletable: receptionDeletable,
      })),
    ]
  }
  const evaCard = {
    anonymisedAt: null,
    id: EVA,
    customerNumber: expect.any(String),
    customerSince: '2025-03-14',
    importedAt: null,
    firstName: 'Eva',
    lastName: 'Svobodová',
    phoneE164: EVA_PHONE,
    email: 'eva.svobodova@example.cz',
    language: 'cs',
    hasAccount: false,
    trustedPayLater: false,
    blocked: null,
    limit: {
      enabled: true,
      count: 2,
      periodDays: 90,
      depositMinor: 100_000,
      strikes: 2,
      lateCancels: 1,
      noShows: 1,
      limited: true,
      liftedAt: null,
    },
    topUpRule: null,
    noteCount: NOTES + 1,
  }
  const expectedCard = (role: StaffRoleEnum) => {
    const admin = role === StaffRoleEnum.CENTRE_ADMIN
    return {
      ...evaCard,
      groups: [studenti(true), clenove(admin)],
      grantableGroups: [
        { groupId: G.studenti, name: 'Studenti', joinRule: 'desk_verified', validity: validity('document') },
        ...(admin
          ? [
              { groupId: G.clenove, name: 'Členové', joinRule: 'manual', validity: validity('permanent') },
              {
                groupId: G.vsLiga,
                name: 'VŠ liga',
                joinRule: 'manual',
                validity: { ...validity('until_date'), untilDate: '2027-06-30' },
              },
            ]
          : []),
        { groupId: G.seniori, name: 'Senioři 65+', joinRule: 'desk_verified', validity: validity('permanent') },
      ],
      debt: {
        owedMinor: 15_000,
        items: [
          {
            orderId: ids.lateCancelOrder,
            bookingId: ids.lateCancel,
            kind: 'cancellation_fee',
            amountMinor: 15_000,
            outstandingMinor: 15_000,
            dueAt: jihAt(day(-8), '08:00').toISOString(),
            booking: {
              date: day(-8),
              startMinute: 18 * 60,
              activityName: 'Squash',
              resourceName: 'Kurt 4',
              payLater: false,
            },
            feeRateBp: 5000,
            label: null,
          },
        ],
      },
      bookings: {
        upcoming: [
          {
            id: ids.today,
            ...squash(TODAY, 18 * 60),
            status: 'confirmed_unpaid',
            payment: { state: 'unpaid', payLater: true, outstandingMinor: 30_000 },
            feeMinor: null,
          },
          {
            id: ids.soon,
            ...squash(day(2), 17 * 60),
            status: 'confirmed_paid',
            payment: { state: 'paid', payLater: false, outstandingMinor: 0 },
            feeMinor: null,
          },
          {
            id: ids.later,
            ...squash(day(5), 19 * 60),
            status: 'confirmed_unpaid',
            payment: { state: 'unpaid', payLater: false, outstandingMinor: 30_000 },
            feeMinor: null,
          },
        ],
        historyCount: 5,
      },
      duplicates: [
        side(ids.dupA, 'Svobodová', '2025-01-01T10:00:00.000Z', 1),
        side(ids.dupB, 'Svobodova', '2025-02-01T10:00:00.000Z'),
        side(ids.dupC, 'Svobodová-Malá', '2025-04-01T10:00:00.000Z'),
      ],
      notes: notes(true, admin),
      viewer: { support: false, role },
    }
  }

  describe(`[GET] ${cardOf(`:${CUSTOMER_PARAM}`)}`, () => {
    it('has the staff security matrix (customer and platform admin 404, no 2FA 403)', async () => {
      await expectStaffProtected(app, 'get', jih(EVA), { minRole: StaffRoleEnum.RECEPTION })
    })

    it('answers jih reception on another centre like a route that does not exist', async () => {
      const res = await api()
        .get(centreUrl('sever', cardOf(EVA)))
        .set(getAuthHeader('test-reception'))
      expect({ status: res.status, code: res.body.code }).toEqual({ status: 404, code: 'NOT_FOUND' })
    })

    it("answers another centre's customer, and an unknown id, with 404", async () => {
      await expectForeignCentre404(app, 'get', jih(PEOPLE_IDS.severCustomer))
      await expectForeignCentre404(app, 'get', jih('00000000-0000-4000-8000-000000000000'))
    })

    it('refuses an id that is not a uuid', async () => {
      const res = await get('eva')
      expect(res.status).toBe(400)
    })

    it("shows Eva's card to reception: groups, debt, limit, bookings, duplicates and notes", async () => {
      const res = await get(EVA)
      expect(res.status).toBe(200)
      expect(res.headers['cache-control']).toBe('no-store')
      expect(res.body).toEqual(expectedCard(StaffRoleEnum.RECEPTION))
    })

    it('lets the centre admin grant and revoke manual groups and delete every note', async () => {
      const res = await get(EVA, 'test-centre-admin')
      expect(res.status).toBe(200)
      expect(res.body).toEqual(expectedCard(StaffRoleEnum.CENTRE_ADMIN))
    })

    it('answers a merged profile with 409 CUSTOMER_MERGED and the survivor, without logging a view', async () => {
      const res = await get(ids.merged)
      expect({ status: res.status, body: res.body }).toEqual({
        status: 409,
        body: {
          statusCode: 409,
          code: 'CUSTOMER_MERGED',
          message: 'This customer was merged into another profile.',
          details: [EVA],
        },
      })
      expect(res.headers['cache-control']).toBe('no-store')
      expect(await db.personalDataAccess.count({ where: { centreId: JIH } })).toBe(0)
    })

    describe('importedAt (data migration design §10.3, G-M5)', () => {
      const IMPORTED_AT = '2026-10-01T08:00:00.000Z'
      const plantRefs = async (centreId: string, entityId: string) => {
        const grantId = await createSupportGrant(db, 'active', { centreId })
        await inCentre(db, centreId, async (tx) => {
          const source = await tx.importSource.create({ data: { centreId, system: 'csv', label: `card-${entityId}` } })
          const batch = await tx.importBatch.create({
            data: { centreId, sourceId: source.id, supportGrantId: grantId, cutoverAt: new Date(IMPORTED_AT) },
          })
          const ref = {
            centreId,
            sourceId: source.id,
            lastBatchId: batch.id,
            entityType: 'customer_profile',
            entityId,
            checksum: 'x',
          } as const
          await tx.externalRef.create({
            data: { ...ref, externalId: 'later', createdAt: new Date('2026-10-20T08:00:00.000Z') },
          })
          await tx.externalRef.create({ data: { ...ref, externalId: 'first', createdAt: new Date(IMPORTED_AT) } })
        })
      }
      const removeRefs = async (centreId: string) => {
        await inCentre(db, centreId, async (tx) => {
          await tx.externalRef.deleteMany({ where: { centreId } })
          await tx.importBatch.deleteMany({ where: { centreId } })
          await tx.importSource.deleteMany({ where: { centreId } })
        })
        await deleteSupportGrants(db)
      }

      it('is the earliest ref of the profile, for reception and the admin, and null once the refs are gone', async () => {
        await plantRefs(JIH, EVA)
        try {
          expect((await get(EVA)).body.importedAt).toBe(IMPORTED_AT)
          expect((await get(EVA, 'test-centre-admin')).body.importedAt).toBe(IMPORTED_AT)
        } finally {
          await removeRefs(JIH)
        }
        expect((await get(EVA)).body.importedAt).toBeNull()
      })

      it("another profile's ref says nothing about this one, and another centre's imported customer stays 404", async () => {
        await plantRefs(JIH, PEOPLE_IDS.jihCustomer)
        try {
          expect((await get(EVA)).body.importedAt).toBeNull()
          await expectForeignCentre404(app, 'get', jih(PEOPLE_IDS.severCustomer))
        } finally {
          await removeRefs(JIH)
        }
      })
    })

    it('shows the block with its reason, and no name for a staff member who never activated', async () => {
      const res = await get(ids.blocked)
      expect(res.status).toBe(200)
      expect(res.body.blocked).toEqual({ since: '2026-10-20T10:00:00.000Z', reason: 'Neplatí dluhy.', byName: null })
      expect(res.body.duplicates).toEqual([])
      expect(res.body.groups).toEqual([])
    })
  })

  describe('personal-data view (XC-16, CUS-5)', () => {
    const views = () =>
      db.personalDataAccess.findMany({
        where: { centreId: JIH },
        select: { kind: true, actorAccountId: true, customerProfileId: true, supportGrantId: true, createdAt: true },
        orderBy: { id: 'asc' },
      })

    it('logs one card_view per staff member and customer per 5 minutes', async () => {
      const reception = await accountIdOf(db, 'test-reception')
      const admin = await accountIdOf(db, 'test-centre-admin')
      await get(EVA).expect(200)
      await get(EVA).expect(200)
      freezeDate(later(CARD_VIEW_COALESCE_MS - 1))
      await get(EVA).expect(200)
      await get(EVA, 'test-centre-admin').expect(200)
      const view = (actorAccountId: string, createdAt: string) => ({
        kind: 'card_view',
        actorAccountId,
        customerProfileId: EVA,
        supportGrantId: null,
        createdAt: new Date(createdAt),
      })
      expect(await views()).toEqual([view(reception, AT), view(admin, later(CARD_VIEW_COALESCE_MS - 1))])
      freezeDate(later(CARD_VIEW_COALESCE_MS + 1))
      await get(EVA).expect(200)
      expect(await views()).toEqual([
        view(reception, AT),
        view(admin, later(CARD_VIEW_COALESCE_MS - 1)),
        view(reception, later(CARD_VIEW_COALESCE_MS + 1)),
      ])
    })

    it('logs nothing for a refused or a foreign read', async () => {
      await api().get(jih(EVA)).set(getAuthHeader('test-customer')).expect(404)
      await get(PEOPLE_IDS.severCustomer).expect(404)
      expect(await views()).toEqual([])
    })
  })
})
