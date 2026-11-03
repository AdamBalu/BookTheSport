import { INestApplication } from '@nestjs/common'
import { randomBytes, randomUUID } from 'node:crypto'
import request from 'supertest'

import { BookingOrigin, BookingStatus, GroupMembershipSource, OutboxStatus } from '../../generated/prisma'
import { CATALOGUE_IDS } from '../../prisma/seed/catalogue.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { PRICING_IDS } from '../../prisma/seed/pricing.seed'
import { StaffRoleEnum } from '../../src/auth/authorization/staff-role.enum'
import { addDays, fromLocalDate } from '../../src/catalogue/availability/local-time'
import { CUSTOMERS_TAG, WALK_IN_PATH } from '../../src/customer/config'
import { CustomerProfileLock } from '../../src/customer/profile-lock'
import {
  BOOKINGS_PATH,
  CARD_PATH,
  CUSTOMER_PARAM,
  DISMISSALS_PATH,
  MERGE_PATH,
  MERGE_PREVIEW_PATH,
} from '../../src/customer-desk/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { accountIdOf, getAuthHeader } from '../utils/auth.utils'
import { jihAt } from '../utils/booking.utils'
import { invalid } from '../utils/catalogue-items.utils'
import { centreUrl, inCentre, OwnerTx } from '../utils/centre.utils'
import { freezeDate } from '../utils/clock.utils'
import { expectForeignCentre404, expectStaffProtected } from '../utils/security.utils'
import { cardBooking, createCardTestApp, deskProfile, JIH } from './card-fixtures'

const AT = '2026-11-04T09:00:00.000Z'
const TODAY = '2026-11-04'
const day = (n: number) => addDays(TODAY, n)
const date = (n: number) => fromLocalDate(day(n))
const G = PRICING_IDS.groups
const SQUASH = CATALOGUE_IDS.activities.squash
const SEVER_CUSTOMER = PEOPLE_IDS.severCustomer
const route = (path: string, id: string) => `/${CUSTOMERS_TAG}/${path.replace(`:${CUSTOMER_PARAM}`, id)}`
const previewUrl = (survivorId: string, duplicateId: string) =>
  centreUrl('jih', `${route(MERGE_PREVIEW_PATH, survivorId)}?duplicateId=${duplicateId}`)
const mergeUrl = (survivorId: string) => centreUrl('jih', route(MERGE_PATH, survivorId))
const conflict = (code: string, message: string, details?: string[]) => ({
  statusCode: 409,
  code,
  message,
  ...(details ? { details } : {}),
})
const MERGED = 'This customer was merged into another profile.'

let phoneSeq = 0
/** A phone no other fixture of the run has. */
const freshPhone = () => `+42060031${String(++phoneSeq).padStart(4, '0')}`

/**
 * Customers T6 (design §2.9, §6.1, §6.3, §7.3, §8.4; CUS-4, ADR-0008): `GET …/merge-preview` and `POST …/merge`. The
 * preview counts what the merge then moves; the merge moves memberships (overlaps resolved by the longer validity),
 * notes, bookings (imported history included), participants, orders, watches and pending e-mails, fills the survivor's
 * missing contacts, carries a block, flattens chains, leaves append-only evidence on the duplicate, never merges an
 * account profile away and writes one audit entry per side.
 */
describe('MergeController', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let receptionStaffId: string
  const onJih = <T>(fn: (tx: OwnerTx) => Promise<T>): Promise<T> => inCentre(db, JIH, fn)

  beforeAll(async () => {
    ;({ app, db } = await createCardTestApp())
    const reception = await accountIdOf(db, 'test-reception')
    receptionStaffId = (await db.staffMember.findFirstOrThrow({ where: { centreId: JIH, userAccountId: reception } }))
      .id
  })

  beforeEach(() => {
    freezeDate(AT)
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  afterAll(async () => {
    await app.close()
  })

  const api = () => request(app.getHttpServer())
  const preview = (survivorId: string, duplicateId: string) =>
    api().get(previewUrl(survivorId, duplicateId)).set(getAuthHeader('test-reception'))
  const merge = (survivorId: string, duplicateId: string) =>
    api().post(mergeUrl(survivorId)).set(getAuthHeader('test-reception')).send({ duplicateId })

  /** Two desk profiles sharing a fresh phone; the survivor is the older. */
  const deskPair = () =>
    onJih(async (tx) => {
      const phoneE164 = freshPhone()
      const survivor = await deskProfile(tx, {
        firstName: 'Tomáš',
        lastName: 'Černý',
        phoneE164,
        createdAt: new Date('2025-01-10T10:00:00.000Z'),
      })
      const duplicate = await deskProfile(tx, {
        firstName: 'Tomas',
        lastName: 'Cerny',
        phoneE164,
        createdAt: new Date('2026-10-01T10:00:00.000Z'),
      })
      return { survivor, duplicate, phoneE164 }
    })

  /** A profile with its own (fresh) account and self person, as a sign-up leaves it. */
  const accountProfile = (tx: OwnerTx, phoneE164: string | null) =>
    tx.userAccount
      .create({
        data: { keycloakSubject: randomUUID(), email: `merge-${randomBytes(4).toString('hex')}@example.cz` },
        select: { id: true, email: true },
      })
      .then(async (account) => {
        const profile = await tx.customerProfile.create({
          data: {
            centreId: JIH,
            userAccountId: account.id,
            emailNormalized: account.email,
            phoneE164,
            language: 'cs',
          },
          select: { id: true },
        })
        await tx.person.create({
          data: { centreId: JIH, customerProfileId: profile.id, firstName: 'Účet', lastName: 'Zákazník' },
        })
        return profile.id
      })

  const selfPerson = (tx: OwnerTx, profileId: string) =>
    tx.person.findFirstOrThrow({ where: { customerProfileId: profileId, relation: 'self' }, select: { id: true } })

  describe(`[GET] ${route(MERGE_PREVIEW_PATH, `:${CUSTOMER_PARAM}`)}`, () => {
    it('has the staff security matrix (customer and platform admin 404, no 2FA 403)', async () => {
      const { survivor, duplicate } = await deskPair()
      await expectStaffProtected(app, 'get', previewUrl(survivor, duplicate), { minRole: StaffRoleEnum.RECEPTION })
    })

    it("answers another centre's survivor or duplicate, and an unknown id, with 404", async () => {
      const { survivor } = await deskPair()
      await expectForeignCentre404(app, 'get', previewUrl(SEVER_CUSTOMER, survivor))
      await expectForeignCentre404(app, 'get', previewUrl(survivor, SEVER_CUSTOMER))
      await expectForeignCentre404(app, 'get', previewUrl(survivor, '00000000-0000-4000-8000-000000000000'))
    })

    it('400 with every message for a missing, malformed or unknown query parameter', async () => {
      const { survivor } = await deskPair()
      const url = centreUrl('jih', route(MERGE_PREVIEW_PATH, survivor))
      const missing = await api().get(url).set(getAuthHeader('test-reception')).expect(400)
      expect(missing.body).toEqual(invalid(['duplicateId must be a UUID']))
      const extra = await api()
        .get(`${url}?duplicateId=nope&survivorId=${survivor}`)
        .set(getAuthHeader('test-reception'))
        .expect(400)
      expect(extra.body).toEqual(invalid(['property survivorId should not exist', 'duplicateId must be a UUID']))
    })

    it('400 MERGE_SAME_PROFILE for one profile on both sides, in any letter case', async () => {
      const { survivor } = await deskPair()
      const res = await preview(survivor, survivor.toUpperCase()).expect(400)
      expect(res.body).toEqual({
        statusCode: 400,
        code: 'MERGE_SAME_PROFILE',
        message: 'A customer cannot be merged into itself.',
      })
    })

    it('shows the refusal for an account on the duplicate side and for two accounts, and allows an account survivor', async () => {
      const { phoneE164, survivor: desk } = await deskPair()
      const { account, other } = await onJih(async (tx) => ({
        account: await accountProfile(tx, phoneE164),
        other: await accountProfile(tx, phoneE164),
      }))
      const refusal = async (s: string, d: string) => {
        const res = await preview(s, d).expect(200)
        return { allowed: res.body.allowed, refusal: res.body.refusal }
      }
      expect(await refusal(desk, account)).toEqual({ allowed: false, refusal: 'account_on_duplicate' })
      expect(await refusal(account, other)).toEqual({ allowed: false, refusal: 'both_signed_in' })
      expect(await refusal(account, desk)).toEqual({ allowed: true, refusal: null })
    })
  })

  describe(`[POST] ${route(MERGE_PATH, `:${CUSTOMER_PARAM}`)}`, () => {
    it('has the staff security matrix (customer and platform admin 404, no 2FA 403)', async () => {
      const { survivor } = await deskPair()
      await expectStaffProtected(app, 'post', mergeUrl(survivor), { minRole: StaffRoleEnum.RECEPTION })
    })

    it("answers another centre's survivor or duplicate with 404 and merges nothing", async () => {
      const { survivor, duplicate } = await deskPair()
      await expectForeignCentre404(app, 'post', mergeUrl(SEVER_CUSTOMER), { duplicateId: duplicate })
      await expectForeignCentre404(app, 'post', mergeUrl(survivor), { duplicateId: SEVER_CUSTOMER })
      const rows = await onJih((tx) =>
        tx.customerProfile.findMany({ where: { id: { in: [survivor, duplicate] } }, select: { mergedIntoId: true } }),
      )
      expect(rows).toEqual([{ mergedIntoId: null }, { mergedIntoId: null }])
    })

    it('400 for an empty body and for any extra property (whitelist)', async () => {
      const { survivor, duplicate } = await deskPair()
      const empty = await api().post(mergeUrl(survivor)).set(getAuthHeader('test-reception')).send({}).expect(400)
      expect(empty.body).toEqual(invalid(['duplicateId must be a UUID']))
      const extra = await api()
        .post(mergeUrl(survivor))
        .set(getAuthHeader('test-reception'))
        .send({ duplicateId: duplicate, survivorId: duplicate, mergedIntoId: survivor })
        .expect(400)
      expect(extra.body).toEqual(
        invalid(['property survivorId should not exist', 'property mergedIntoId should not exist']),
      )
    })

    it("moves the import's refs and past payments, and the preview says so (data migration design §10.4)", async () => {
      const { survivor, duplicate } = await deskPair()
      await onJih(async (tx) => {
        const source = await tx.importSource.create({
          data: { centreId: JIH, system: 'csv', label: `merge ${duplicate}` },
        })
        const grant = await tx.supportGrant.create({ data: { centreId: JIH, reason: 'merge fixture' } })
        const batch = await tx.importBatch.create({
          data: { centreId: JIH, sourceId: source.id, supportGrantId: grant.id, cutoverAt: new Date(AT) },
        })
        await tx.externalRef.create({
          data: {
            centreId: JIH,
            sourceId: source.id,
            lastBatchId: batch.id,
            entityType: 'customer_profile',
            externalId: 'K-77',
            entityId: duplicate,
            checksum: 'a'.repeat(64),
          },
        })
        await tx.importedPayment.create({
          data: {
            centreId: JIH,
            customerProfileId: duplicate,
            importBatchId: batch.id,
            paidAt: new Date(AT),
            amountMinor: 5_000,
            currency: 'CZK',
          },
        })
      })

      const shown = await preview(survivor, duplicate).expect(200)
      expect(shown.body.moves).toMatchObject({ importRefs: 1, importedPayments: 1 })
      const res = await merge(survivor, duplicate).expect(200)
      expect(res.body.moved).toEqual(shown.body.moves)

      const after = await onJih(async (tx) => ({
        refs: await tx.externalRef.findMany({ where: { externalId: 'K-77' }, select: { entityId: true } }),
        payments: await tx.importedPayment.findMany({
          where: { amountMinor: 5_000, customerProfileId: { in: [survivor, duplicate] } },
          select: { customerProfileId: true },
        }),
      }))
      expect(after).toEqual({ refs: [{ entityId: survivor }], payments: [{ customerProfileId: survivor }] })
    })

    it('400 MERGE_SAME_PROFILE, and 409 for an account merged away or two accounts, changing nothing', async () => {
      const { phoneE164, survivor: desk } = await deskPair()
      const { account, other } = await onJih(async (tx) => ({
        account: await accountProfile(tx, phoneE164),
        other: await accountProfile(tx, phoneE164),
      }))
      expect((await merge(desk, desk).expect(400)).body.code).toBe('MERGE_SAME_PROFILE')
      expect((await merge(desk, account).expect(409)).body).toEqual(
        conflict(
          'MERGE_ACCOUNT_ON_DUPLICATE',
          'A customer with an account cannot be merged into one without; merge the other way round.',
        ),
      )
      expect((await merge(account, other).expect(409)).body).toEqual(
        conflict('MERGE_BOTH_SIGNED_IN', 'Two customers with their own accounts cannot be merged.'),
      )
      const rows = await onJih((tx) =>
        tx.customerProfile.findMany({
          where: { id: { in: [desk, account, other] } },
          select: { mergedIntoId: true, userAccountId: true },
        }),
      )
      expect(rows.map((row) => row.mergedIntoId)).toEqual([null, null, null])
    })

    it('previews exactly what it moves: bookings, participants, orders, watches, outbox, memberships, notes', async () => {
      const fx = await onJih(async (tx) => {
        const phoneE164 = freshPhone()
        const survivor = await accountProfile(tx, null)
        const duplicate = await deskProfile(tx, { firstName: 'Tomas', lastName: 'Cerny', phoneE164 })
        await tx.customerProfile.update({ where: { id: duplicate }, data: { emailNormalized: 'tomas@example.cz' } })
        const sPerson = (await selfPerson(tx, survivor)).id
        const dPerson = (await selfPerson(tx, duplicate)).id
        // A two-court order (customer-booking §18): two bookings of one order, each with the duplicate's self person.
        const first = await cardBooking(tx, {
          profileId: duplicate,
          startsAt: jihAt(day(3), '17:00'),
          status: BookingStatus.confirmed_unpaid,
        })
        const policy = await tx.cancellationPolicy.findFirstOrThrow({ where: { archivedAt: null } })
        const second = await tx.booking.create({
          data: {
            centreId: JIH,
            resourceId: CATALOGUE_IDS.resources.squashKurt4,
            activityId: SQUASH,
            orderId: first.orderId,
            bookerProfileId: duplicate,
            cancellationPolicyId: policy.id,
            status: BookingStatus.confirmed_unpaid,
            source: 'online',
            startsAt: jihAt(day(3), '18:00'),
            endsAt: jihAt(day(3), '19:00'),
            qrToken: randomBytes(32).toString('base64url'),
          },
          select: { id: true },
        })
        // The survivor already takes part in the second court: that participation of the duplicate stays.
        await tx.bookingParticipant.createMany({
          data: [
            { centreId: JIH, bookingId: first.bookingId, personId: dPerson },
            { centreId: JIH, bookingId: second.id, personId: dPerson },
            { centreId: JIH, bookingId: second.id, personId: sPerson },
          ],
        })
        // Imported history (ADR-0007): immutable but for the merge's booker re-point.
        const history = await cardBooking(tx, {
          profileId: duplicate,
          startsAt: jihAt(day(-200), '10:00'),
          status: BookingStatus.completed,
          origin: BookingOrigin.imported_history,
        })
        // Watches: the duplicate's D+5 duplicates the survivor's and is soft-deleted; D+6 moves.
        const watch = (customerProfileId: string, n: number) =>
          tx.bookingWatch.create({
            data: { centreId: JIH, customerProfileId, activityId: SQUASH, date: date(n), part: 'all_day' },
            select: { id: true },
          })
        const survivorWatch = await watch(survivor, 5)
        const supersededWatch = await watch(duplicate, 5)
        const movedWatch = await watch(duplicate, 6)
        // Outbox: the pending row follows the bookings, a sent one stays a record of what was sent.
        const outbox = (status: OutboxStatus, key: string) =>
          tx.notificationOutbox.create({
            data: {
              centreId: JIH,
              recipientProfileId: duplicate,
              kind: 'booking_confirmed',
              language: 'cs',
              dedupeKey: `booking_confirmed:${key}`,
              status,
              sentAt: status === OutboxStatus.sent ? new Date(AT) : null,
              payload: { bookingId: key },
              sendAfter: new Date(AT),
            },
            select: { id: true },
          })
        const pending = await outbox(OutboxStatus.pending, first.bookingId)
        const sent = await outbox(OutboxStatus.sent, history.bookingId)
        // Notes: a live one moves, a deleted one stays.
        const note = (deletedAt: Date | null) =>
          tx.customerNote.create({
            data: {
              centreId: JIH,
              customerProfileId: duplicate,
              authorStaffId: receptionStaffId,
              text: 'Poznámka',
              deletedAt,
            },
            select: { id: true },
          })
        const liveNote = await note(null)
        const deletedNote = await note(new Date('2026-10-01T10:00:00.000Z'))
        // Memberships: one revoked (moves anyway), one in a group the survivor lacks.
        const membership = { centreId: JIH, customerProfileId: duplicate, source: GroupMembershipSource.manual }
        await tx.customerGroupMembership.createMany({
          data: [
            { ...membership, groupId: G.vsLiga, validFrom: date(-100) },
            { ...membership, groupId: G.clenove, validFrom: date(-300), revokedAt: new Date('2026-06-01T10:00:00Z') },
          ],
        })
        // Evidence that stays on the duplicate.
        await tx.consentRecord.create({
          data: {
            centreId: JIH,
            customerProfileId: duplicate,
            kind: 'marketing',
            granted: true,
            source: 'desk',
            givenAt: new Date('2026-10-01T10:00:00Z'),
          },
        })
        await tx.personalDataAccess.create({ data: { centreId: JIH, customerProfileId: duplicate, kind: 'card_view' } })
        return {
          survivor,
          duplicate,
          phoneE164,
          sPerson,
          dPerson,
          bookings: [first.bookingId, second.id, history.bookingId],
          orders: [first.orderId, history.orderId],
          survivorWatch: survivorWatch.id,
          supersededWatch: supersededWatch.id,
          movedWatch: movedWatch.id,
          pending: pending.id,
          sent: sent.id,
          liveNote: liveNote.id,
          deletedNote: deletedNote.id,
        }
      })

      const shown = await preview(fx.survivor, fx.duplicate).expect(200)
      expect(shown.headers['cache-control']).toBe('no-store')
      const moves = {
        memberships: 2,
        notes: 1,
        bookings: 3,
        orders: 2,
        watches: 1,
        attendance: 0,
        creditMinor: 0,
        passes: 0,
        productMemberships: 0,
        vouchers: 0,
        codeRedemptions: 0,
        importRefs: 0,
        importedPayments: 0,
      }
      expect(shown.body).toEqual({
        survivor: {
          id: fx.survivor,
          customerNumber: expect.any(String),
          firstName: 'Účet',
          lastName: 'Zákazník',
          phoneE164: null,
          email: expect.stringMatching(/^merge-/),
          hasAccount: true,
          createdAt: expect.any(String),
          bookingCount: 0,
        },
        duplicate: {
          id: fx.duplicate,
          customerNumber: expect.any(String),
          firstName: 'Tomas',
          lastName: 'Cerny',
          phoneE164: fx.phoneE164,
          email: 'tomas@example.cz',
          hasAccount: false,
          createdAt: expect.any(String),
          bookingCount: 3,
        },
        allowed: true,
        refusal: null,
        moves,
        revokedMemberships: 0,
        fills: ['phone'],
        carriesBlock: false,
      })

      const res = await merge(fx.survivor, fx.duplicate).expect(200)
      expect(res.headers['cache-control']).toBe('no-store')
      expect(res.body).toEqual({ survivorId: fx.survivor, moved: moves })

      const actor = await accountIdOf(db, 'test-reception')
      const watchIds = [fx.survivorWatch, fx.supersededWatch, fx.movedWatch]
      const WATCH_SELECT = { id: true, customerProfileId: true, deletedAt: true } as const
      const NOTE_SELECT = { id: true, customerProfileId: true } as const
      const after = await onJih(async (tx) => ({
        duplicate: await tx.customerProfile.findUniqueOrThrow({
          where: { id: fx.duplicate },
          select: { mergedIntoId: true, mergedAt: true, updatedBy: true, phoneE164: true },
        }),
        survivor: await tx.customerProfile.findUniqueOrThrow({
          where: { id: fx.survivor },
          select: { phoneE164: true, phoneRaw: true, emailNormalized: true },
        }),
        bookings: await tx.booking.findMany({
          where: { id: { in: fx.bookings } },
          select: { bookerProfileId: true, version: true, updatedBy: true },
        }),
        participants: await tx.bookingParticipant.findMany({
          where: { bookingId: { in: fx.bookings } },
          select: { bookingId: true, personId: true },
          orderBy: [{ bookingId: 'asc' }, { personId: 'asc' }],
        }),
        orders: await tx.order.findMany({ where: { id: { in: fx.orders } }, select: { customerProfileId: true } }),
        // The soft-delete filter adds `deletedAt: null` first, so the deleted rows are read on their own.
        watches: [
          ...(await tx.bookingWatch.findMany({ where: { id: { in: watchIds } }, select: WATCH_SELECT })),
          ...(await tx.bookingWatch.findMany({
            where: { id: { in: watchIds }, deletedAt: { not: null } },
            select: WATCH_SELECT,
          })),
        ],
        outbox: await tx.notificationOutbox.findMany({
          where: { id: { in: [fx.pending, fx.sent] } },
          select: { id: true, recipientProfileId: true },
        }),
        notes: [
          ...(await tx.customerNote.findMany({ where: { id: fx.liveNote }, select: NOTE_SELECT })),
          ...(await tx.customerNote.findMany({
            where: { id: fx.deletedNote, deletedAt: { not: null } },
            select: NOTE_SELECT,
          })),
        ],
        memberships: await tx.customerGroupMembership.count({ where: { customerProfileId: fx.survivor } }),
        consents: await tx.consentRecord.count({ where: { customerProfileId: fx.duplicate } }),
        views: await tx.personalDataAccess.count({ where: { customerProfileId: fx.duplicate } }),
        persons: await tx.person.count({ where: { customerProfileId: fx.duplicate } }),
      }))
      expect(after.duplicate).toEqual({
        mergedIntoId: fx.survivor,
        mergedAt: new Date(AT),
        updatedBy: actor,
        phoneE164: fx.phoneE164,
      })
      // The survivor's e-mail is its account's; only the missing phone is filled.
      expect(after.survivor).toEqual({
        phoneE164: fx.phoneE164,
        phoneRaw: null,
        emailNormalized: expect.stringMatching(/^merge-/),
      })
      expect(after.bookings).toEqual(
        fx.bookings.map(() => ({ bookerProfileId: fx.survivor, version: 0, updatedBy: actor })),
      )
      const [first, second] = fx.bookings as [string, string]
      expect(after.participants).toEqual(
        [
          { bookingId: first, personId: fx.sPerson },
          { bookingId: second, personId: fx.dPerson },
          { bookingId: second, personId: fx.sPerson },
        ].sort((a, b) =>
          a.bookingId === b.bookingId ? (a.personId < b.personId ? -1 : 1) : a.bookingId < b.bookingId ? -1 : 1,
        ),
      )
      expect(after.orders).toEqual([{ customerProfileId: fx.survivor }, { customerProfileId: fx.survivor }])
      expect(
        new Map(after.watches.map((w) => [w.id, { profile: w.customerProfileId, deleted: w.deletedAt !== null }])),
      ).toEqual(
        new Map([
          [fx.survivorWatch, { profile: fx.survivor, deleted: false }],
          [fx.supersededWatch, { profile: fx.duplicate, deleted: true }],
          [fx.movedWatch, { profile: fx.survivor, deleted: false }],
        ]),
      )
      expect(new Map(after.outbox.map((row) => [row.id, row.recipientProfileId]))).toEqual(
        new Map([
          [fx.pending, fx.survivor],
          [fx.sent, fx.duplicate],
        ]),
      )
      expect(new Map(after.notes.map((note) => [note.id, note.customerProfileId]))).toEqual(
        new Map([
          [fx.liveNote, fx.survivor],
          [fx.deletedNote, fx.duplicate],
        ]),
      )
      expect(after.memberships).toBe(2)
      expect({ consents: after.consents, views: after.views, persons: after.persons }).toEqual({
        consents: 1,
        views: 1,
        persons: 1,
      })

      // One audit entry per side: ids, counts, field names and booleans only.
      const audit = await onJih((tx) =>
        tx.auditLogEntry.findMany({
          where: { entityType: 'CustomerProfile', entityId: { in: [fx.survivor, fx.duplicate] } },
          select: { entityId: true, actorAccountId: true, oldValues: true, newValues: true },
          orderBy: { id: 'asc' },
        }),
      )
      expect(audit).toEqual([
        {
          entityId: fx.survivor,
          actorAccountId: actor,
          oldValues: {
            mergedProfileId: null,
            moved: null,
            revokedMembershipIds: null,
            cutMembershipIds: null,
            filledFields: null,
            blockCarried: null,
          },
          newValues: {
            mergedProfileId: fx.duplicate,
            moved: moves,
            revokedMembershipIds: [],
            cutMembershipIds: [],
            filledFields: ['phone'],
            blockCarried: false,
          },
        },
        {
          entityId: fx.duplicate,
          actorAccountId: actor,
          oldValues: { mergedIntoId: null },
          newValues: { mergedIntoId: fx.survivor },
        },
      ])
    })

    it('resolves overlapping memberships: the longer validity survives, a tie keeps the survivor’s', async () => {
      const { survivor, duplicate } = await deskPair()
      const ids = await onJih(async (tx) => {
        const row = (customerProfileId: string, groupId: string, from: number, until: number | null) =>
          tx.customerGroupMembership.create({
            data: {
              centreId: JIH,
              customerProfileId,
              groupId,
              source: GroupMembershipSource.desk_verified,
              validFrom: date(from),
              validUntil: until === null ? null : date(until),
            },
            select: { id: true },
          })
        return {
          // Studenti: the duplicate's lasts longer, so the survivor's keeps only the days before it starts.
          sStudenti: (await row(survivor, G.studenti, -30, 30)).id,
          dStudenti: (await row(duplicate, G.studenti, -10, 100)).id,
          // Seniori: the survivor's is permanent, so the duplicate's goes.
          sSeniori: (await row(survivor, G.seniori, -30, null)).id,
          dSeniori: (await row(duplicate, G.seniori, 0, 365)).id,
          // Členové: both permanent, a tie: the survivor's stays.
          sClenove: (await row(survivor, G.clenove, -400, null)).id,
          dClenove: (await row(duplicate, G.clenove, -5, null)).id,
          // VS liga: no overlap (the survivor's ended before), both stay live.
          sVsLiga: (await row(survivor, G.vsLiga, -400, -200)).id,
          dVsLiga: (await row(duplicate, G.vsLiga, -100, null)).id,
        }
      })
      const shown = await preview(survivor, duplicate).expect(200)
      expect({ revoked: shown.body.revokedMemberships, moves: shown.body.moves.memberships }).toEqual({
        revoked: 2,
        moves: 4,
      })
      const res = await merge(survivor, duplicate).expect(200)
      expect(res.body.moved.memberships).toBe(4)
      const rows = await onJih((tx) =>
        tx.customerGroupMembership.findMany({
          where: { id: { in: Object.values(ids) } },
          select: { id: true, customerProfileId: true, revokedAt: true },
        }),
      )
      const state = new Map(
        rows.map((row) => [
          row.id,
          { onSurvivor: row.customerProfileId === survivor, revoked: row.revokedAt !== null },
        ]),
      )
      const live = { onSurvivor: true, revoked: false }
      const gone = { onSurvivor: true, revoked: true }
      expect(Object.fromEntries(Object.entries(ids).map(([name, id]) => [name, state.get(id)]))).toEqual({
        sStudenti: live,
        dStudenti: live,
        sSeniori: live,
        dSeniori: gone,
        sClenove: live,
        dClenove: gone,
        sVsLiga: live,
        dVsLiga: live,
      })
      const audit = await onJih((tx) =>
        tx.auditLogEntry.findFirstOrThrow({
          where: { entityType: 'CustomerProfile', entityId: survivor },
          select: { newValues: true },
        }),
      )
      expect((audit.newValues as { revokedMembershipIds: number[] }).revokedMembershipIds).toEqual(
        [ids.dSeniori, ids.dClenove].sort((a, b) => a - b),
      )
      expect((audit.newValues as { cutMembershipIds: number[] }).cutMembershipIds).toEqual([ids.sStudenti])
      const cut = await onJih((tx) =>
        tx.customerGroupMembership.findUniqueOrThrow({ where: { id: ids.sStudenti }, select: { validUntil: true } }),
      )
      expect(cut.validUntil?.getTime()).toBe(date(-11).getTime())
    })

    it('a paid period that loses keeps the days before its winner starts: every day stays at the group’s price', async () => {
      const { survivor, duplicate } = await deskPair()
      const date = (days: number) => new Date(Date.UTC(2026, 9, 26 + days))
      const row = (customerProfileId: string, from: number, until: number) =>
        onJih((tx) =>
          tx.customerGroupMembership.create({
            data: {
              centreId: JIH,
              customerProfileId,
              groupId: G.seniori,
              source: GroupMembershipSource.desk_verified,
              validFrom: date(from),
              validUntil: date(until),
            },
            select: { id: true },
          }),
        )
      const paid = await row(duplicate, -30, 10)
      const later = await row(survivor, 0, 100)
      await merge(survivor, duplicate).expect(200)
      const rows = await onJih((tx) =>
        tx.customerGroupMembership.findMany({
          where: { id: { in: [paid.id, later.id] } },
          orderBy: { validFrom: 'asc' },
          select: { id: true, customerProfileId: true, revokedAt: true, validFrom: true, validUntil: true },
        }),
      )
      expect(rows).toEqual([
        { id: paid.id, customerProfileId: survivor, revokedAt: null, validFrom: date(-30), validUntil: date(-1) },
        { id: later.id, customerProfileId: survivor, revokedAt: null, validFrom: date(0), validUntil: date(100) },
      ])
    })

    it('fills the missing e-mail, carries a block, and flattens profiles merged into the duplicate', async () => {
      const { survivor, duplicate, phoneE164 } = await deskPair()
      const earlier = await onJih((tx) => deskProfile(tx, { firstName: 'Tomáš', lastName: 'Černý', phoneE164 }))
      await onJih((tx) =>
        tx.customerProfile.update({
          where: { id: duplicate },
          data: {
            emailNormalized: 'cerny.tomas@example.cz',
            blockedAt: new Date('2026-10-20T08:15:00.000Z'),
            blockReason: 'Neplatí dluhy.',
            blockedByStaffId: receptionStaffId,
          },
        }),
      )
      await merge(duplicate, earlier).expect(200)
      const shown = await preview(survivor, duplicate).expect(200)
      expect({ fills: shown.body.fills, carriesBlock: shown.body.carriesBlock }).toEqual({
        fills: ['email'],
        carriesBlock: true,
      })
      await merge(survivor, duplicate).expect(200)
      const rows = await onJih((tx) =>
        tx.customerProfile.findMany({
          where: { id: { in: [survivor, duplicate, earlier] } },
          select: {
            id: true,
            mergedIntoId: true,
            emailNormalized: true,
            blockedAt: true,
            blockReason: true,
            blockedByStaffId: true,
          },
        }),
      )
      expect(new Map(rows.map(({ id, ...row }) => [id, row]))).toEqual(
        new Map([
          [
            survivor,
            {
              mergedIntoId: null,
              emailNormalized: 'cerny.tomas@example.cz',
              blockedAt: new Date('2026-10-20T08:15:00.000Z'),
              blockReason: 'Neplatí dluhy.',
              blockedByStaffId: receptionStaffId,
            },
          ],
          [
            duplicate,
            {
              mergedIntoId: survivor,
              emailNormalized: 'cerny.tomas@example.cz',
              blockedAt: new Date('2026-10-20T08:15:00.000Z'),
              blockReason: 'Neplatí dluhy.',
              blockedByStaffId: receptionStaffId,
            },
          ],
          [
            earlier,
            {
              mergedIntoId: survivor,
              emailNormalized: null,
              blockedAt: null,
              blockReason: null,
              blockedByStaffId: null,
            },
          ],
        ]),
      )
    })

    it('keeps the later of the two imported last visits on the survivor (review of a4d6416a M2)', async () => {
      const visits = async (survivorVisit: Date | null, duplicateVisit: Date | null) => {
        const { survivor, duplicate } = await deskPair()
        await onJih(async (tx) => {
          await tx.customerProfile.update({ where: { id: survivor }, data: { importedLastVisitAt: survivorVisit } })
          await tx.customerProfile.update({ where: { id: duplicate }, data: { importedLastVisitAt: duplicateVisit } })
        })
        await merge(survivor, duplicate).expect(200)
        const row = await onJih((tx) =>
          tx.customerProfile.findUniqueOrThrow({ where: { id: survivor }, select: { importedLastVisitAt: true } }),
        )
        return row.importedLastVisitAt
      }
      const earlier = new Date('2026-03-01T09:00:00.000Z')
      const later = new Date('2026-09-01T09:00:00.000Z')

      expect(await visits(null, later)).toEqual(later)
      expect(await visits(earlier, later)).toEqual(later)
      expect(await visits(later, earlier)).toEqual(later)
      expect(await visits(earlier, null)).toEqual(earlier)
      expect(await visits(null, null)).toBeNull()
    })

    it("frees the duplicate's e-mail when the survivor has its own: a new walk-in may take it", async () => {
      const { survivor, duplicate } = await deskPair()
      await onJih(async (tx) => {
        await tx.customerProfile.update({ where: { id: survivor }, data: { emailNormalized: 'tomas.own@example.cz' } })
        await tx.customerProfile.update({ where: { id: duplicate }, data: { emailNormalized: 'tomas.old@example.cz' } })
      })
      const walkIn = (email: string) =>
        api()
          .post(centreUrl('jih', `/${CUSTOMERS_TAG}/${WALK_IN_PATH}`))
          .set(getAuthHeader('test-reception'))
          .send({ firstName: 'Tomáš', lastName: 'Nový', phone: freshPhone(), email })
      expect((await walkIn('tomas.old@example.cz').expect(409)).body.code).toBe('EMAIL_TAKEN')
      const shown = await preview(survivor, duplicate).expect(200)
      expect(shown.body.fills).toEqual([])
      await merge(survivor, duplicate).expect(200)
      await walkIn('tomas.old@example.cz').expect(201)
    })

    it('writes the survivor’s language on the pending e-mails it moves; a sent row and the survivor’s toggle stay', async () => {
      const { survivor, duplicate } = await deskPair()
      const row = (status: OutboxStatus, key: string) =>
        onJih((tx) =>
          tx.notificationOutbox.create({
            data: {
              centreId: JIH,
              recipientProfileId: duplicate,
              kind: 'booking_reminder',
              language: 'cs',
              dedupeKey: `booking_reminder:${key}`,
              status,
              sentAt: status === OutboxStatus.sent ? new Date(AT) : null,
              payload: { orderId: key },
              sendAfter: new Date(AT),
            },
            select: { id: true },
          }),
        )
      const pending = await row(OutboxStatus.pending, randomUUID())
      const sent = await row(OutboxStatus.sent, randomUUID())
      await onJih(async (tx) => {
        await tx.customerProfile.update({ where: { id: survivor }, data: { language: 'en' } })
        await tx.customerProfile.update({ where: { id: duplicate }, data: { reminderEmails: false } })
      })
      await merge(survivor, duplicate).expect(200)
      const after = await onJih(async (tx) => ({
        pending: await tx.notificationOutbox.findUniqueOrThrow({
          where: { id: pending.id },
          select: { recipientProfileId: true, language: true, status: true },
        }),
        sent: await tx.notificationOutbox.findUniqueOrThrow({
          where: { id: sent.id },
          select: { recipientProfileId: true, language: true, status: true },
        }),
        survivor: await tx.customerProfile.findUniqueOrThrow({
          where: { id: survivor },
          select: { reminderEmails: true, language: true },
        }),
      }))
      expect(after).toEqual({
        pending: { recipientProfileId: survivor, language: 'en', status: OutboxStatus.pending },
        sent: { recipientProfileId: duplicate, language: 'cs', status: OutboxStatus.sent },
        survivor: { reminderEmails: true, language: 'en' },
      })
    })

    it('re-points live attendance to the survivor: a row the survivor already has and an undone row stay', async () => {
      const { survivor, duplicate } = await deskPair()
      const fx = await onJih(async (tx) => {
        const sPerson = (await selfPerson(tx, survivor)).id
        const dPerson = (await selfPerson(tx, duplicate)).id
        const when = (hour: string) => ({ startsAt: jihAt(day(-1), hour), status: BookingStatus.checked_in })
        const bookingOf = async (hour: string) =>
          (await cardBooking(tx, { profileId: duplicate, ...when(hour) })).bookingId
        const row = (bookingId: string, personId: string, deletedAt: Date | null = null) =>
          tx.attendance.create({
            data: {
              centreId: JIH,
              bookingId,
              personId,
              day: new Date(`${day(-1)}T00:00:00.000Z`),
              method: 'desk_manual',
              checkedInAt: jihAt(day(-1), '18:00'),
              deletedAt,
            },
            select: { id: true },
          })
        const [moved, kept, undone, own] = await Promise.all(['17:00', '18:00', '19:00', '20:00'].map(bookingOf))
        return {
          sPerson,
          dPerson,
          moved: (await row(moved ?? '', dPerson)).id,
          kept: (await row(kept ?? '', dPerson)).id,
          keptSurvivor: (await row(kept ?? '', sPerson)).id,
          undone: (await row(undone ?? '', dPerson, new Date(AT))).id,
          own: (await row(own ?? '', sPerson)).id,
        }
      })
      const counted = (body: { moves?: unknown; moved?: unknown }) => body.moves ?? body.moved
      expect(counted((await preview(survivor, duplicate).expect(200)).body)).toMatchObject({ attendance: 1 })
      expect(counted((await merge(survivor, duplicate).expect(200)).body)).toMatchObject({ attendance: 1 })
      const rows = await onJih(
        (tx) => tx.$queryRaw<{ id: string; person_id: string }[]>`SELECT id, person_id FROM checkin_attendance`,
      )
      const personOf = new Map(rows.map((row) => [row.id, row.person_id]))
      expect({
        moved: personOf.get(fx.moved),
        kept: personOf.get(fx.kept),
        keptSurvivor: personOf.get(fx.keptSurvivor),
        undone: personOf.get(fx.undone),
        own: personOf.get(fx.own),
      }).toEqual({
        moved: fx.sPerson,
        kept: fx.dPerson,
        keptSurvivor: fx.sPerson,
        undone: fx.dPerson,
        own: fx.sPerson,
      })
    })

    it("counts the duplicate's strikes and fee debt on the survivor's card", async () => {
      const { survivor, duplicate } = await deskPair()
      await onJih(async (tx) => {
        for (const n of [-8, -20])
          await cardBooking(tx, {
            profileId: duplicate,
            startsAt: jihAt(day(n), '18:00'),
            status: BookingStatus.cancelled,
            fee: { kind: 'cancellation_fee', amountMinor: 15_000, dueMinor: 15_000, at: jihAt(day(n), '08:00') },
          })
      })
      const card = (id: string) =>
        api()
          .get(centreUrl('jih', route(CARD_PATH, id)))
          .set(getAuthHeader('test-reception'))
          .expect(200)
      const before = (await card(survivor)).body
      expect({ strikes: before.limit.strikes, limited: before.limit.limited, owed: before.debt.owedMinor }).toEqual({
        strikes: 0,
        limited: false,
        owed: 0,
      })
      await merge(survivor, duplicate).expect(200)
      const after = (await card(survivor)).body
      expect({
        strikes: after.limit.strikes,
        limited: after.limit.limited,
        owed: after.debt.owedMinor,
        historyCount: after.bookings.historyCount,
      }).toEqual({ strikes: 2, limited: true, owed: 30_000, historyCount: 2 })
    })

    it('answers CUSTOMER_MERGED with the survivor for the merged profile on the card, history, preview, merge and dismissals', async () => {
      const { survivor, duplicate, phoneE164 } = await deskPair()
      const third = await onJih((tx) => deskProfile(tx, { firstName: 'Tomáš', lastName: 'Černý', phoneE164 }))
      await merge(survivor, duplicate).expect(200)
      const merged = conflict('CUSTOMER_MERGED', MERGED, [survivor])
      const reception = getAuthHeader('test-reception')
      const card = await api()
        .get(centreUrl('jih', route(CARD_PATH, duplicate)))
        .set(reception)
        .expect(409)
      expect(card.body).toEqual(merged)
      const history = await api()
        .get(centreUrl('jih', `${route(BOOKINGS_PATH, duplicate)}?scope=past`))
        .set(reception)
        .expect(409)
      expect(history.body).toEqual(merged)
      expect((await preview(survivor, duplicate).expect(409)).body).toEqual(merged)
      expect((await preview(duplicate, third).expect(409)).body).toEqual(merged)
      expect((await merge(survivor, duplicate).expect(409)).body).toEqual(merged)
      expect((await merge(duplicate, third).expect(409)).body).toEqual(merged)
      const dismissal = await api()
        .post(centreUrl('jih', `/${CUSTOMERS_TAG}/${DISMISSALS_PATH}`))
        .set(reception)
        .send({ profileIds: [duplicate, third] })
        .expect(409)
      expect(dismissal.body).toEqual(merged)
    })

    it('locks both profiles exclusively before it reads them (the lock order itself: test/pg/customer-merge-concurrency)', async () => {
      const { survivor, duplicate } = await deskPair()
      const lock = app.get(CustomerProfileLock)
      const exclusive = jest.spyOn(lock, 'exclusive')
      const share = jest.spyOn(lock, 'share')
      try {
        await merge(survivor.toUpperCase(), duplicate).expect(200)
        expect(exclusive.mock.calls.map(([, ids]) => ids)).toEqual([[survivor, duplicate]])
        expect(share).not.toHaveBeenCalled()
      } finally {
        exclusive.mockRestore()
        share.mockRestore()
      }
    })

    it('deletes the dismissals naming the duplicate', async () => {
      const { survivor, duplicate, phoneE164 } = await deskPair()
      const third = await onJih((tx) => deskProfile(tx, { firstName: 'Tomáš', lastName: 'Černý', phoneE164 }))
      await api()
        .post(centreUrl('jih', `/${CUSTOMERS_TAG}/${DISMISSALS_PATH}`))
        .set(getAuthHeader('test-reception'))
        .send({ profileIds: [third, duplicate] })
        .expect(204)
      await merge(survivor, duplicate).expect(200)
      const left = await onJih((tx) =>
        tx.customerDuplicateDismissal.count({
          where: { OR: [{ profileAId: duplicate }, { profileBId: duplicate }] },
        }),
      )
      expect(left).toBe(0)
    })
  })
})
