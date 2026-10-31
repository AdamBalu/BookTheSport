import { INestApplication } from '@nestjs/common'
import { randomUUID } from 'node:crypto'
import request from 'supertest'

import { ActorKind, BookingEventKind, BookingStatus, DataAccessKind, Prisma } from '../../generated/prisma'
import { CATALOGUE_IDS } from '../../prisma/seed/catalogue.seed'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { AUDIT_CATEGORIES } from '../../src/audit/log/audit-categories'
import { ACTORS_PATH, AUDIT_LOG_TAG, EXPORT_PATH } from '../../src/audit/log/audit-log.controller'
import { AuditActionEnum } from '../../src/audit/log/audit-log.enum'
import { StaffRoleEnum } from '../../src/auth/authorization/staff-role.enum'
import { localPartsOf } from '../../src/catalogue/availability/local-time'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { cardBooking, createCardTestApp, deskProfile, JIH } from '../customer-desk/card-fixtures'
import { accountIdOf, getAuthHeader, platformAdminToken } from '../utils/auth.utils'
import { centreUrl, inCentre, OwnerTx } from '../utils/centre.utils'
import { freezeDate } from '../utils/clock.utils'
import { inventory } from '../utils/route-inventory.utils'
import { expectForeignCentre404, expectStaffProtected } from '../utils/security.utils'
import { createSupportGrant, deleteSupportGrants } from '../utils/support.utils'

const SEVER = CENTRE_IDS.sever
const LOG = centreUrl('jih', `/${AUDIT_LOG_TAG}`)
const ACTORS = `${LOG}/${ACTORS_PATH}`
const EXPORT = `${LOG}/${EXPORT_PATH}`
const NOW = '2026-10-31T10:00:00.000Z'
/** Inside the default window (the last 30 days of jih's calendar). */
const AT = new Date('2026-10-30T09:00:00.000Z')
const BOM = '﻿'
const CSV_HEADER = 'time;actor;action;objectType;objectId;customerNumber;changes'
const KURT_4 = CATALOGUE_IDS.resources.squashKurt4
const HRISTE = CATALOGUE_IDS.resources.hriste

interface Row {
  id: string
  at: string
  category: string
  action: string
  actor: { kind: string; name: string | null }
  object: { type: string; id: string; label: string | null; deleted: boolean; customerId: string | null }
  changes: { field: string; kind: string; from: string | null; to: string | null }[]
  moreChanges: number
}

/**
 * Centre administration T2 (design §2.2, §4, §5.1, §11, §11.1, Review Focus 1–3; ADM-5, XC-16): the one read over the
 * three append-only sources, its filters, its window in centre time, and the file.
 */
describe('AuditLogController', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let admin: string
  let reception: string
  let eva: string
  let petr: string
  /** Each fixture booking on a day of its own: the court's exclusion constraint. */
  let bookingDay = 0

  beforeAll(async () => {
    ;({ app, db } = await createCardTestApp())
    admin = await accountIdOf(db, 'test-centre-admin')
    reception = await accountIdOf(db, 'test-reception')
    ;[eva, petr] = await inCentre(db, JIH, async (tx) => [
      await deskProfile(tx, { firstName: 'Eva', lastName: 'Logová', phoneE164: null }),
      await deskProfile(tx, { firstName: 'Petr', lastName: 'Logový', phoneE164: null }),
    ])
  })

  const wipe = (centreId: string) =>
    inCentre(db, centreId, async (tx) => {
      await tx.auditLogEntry.deleteMany()
      await tx.bookingEvent.deleteMany()
      await tx.personalDataAccess.deleteMany()
    })

  beforeEach(async () => {
    freezeDate(NOW)
    await wipe(JIH)
    await wipe(SEVER)
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  afterAll(async () => {
    await app.close()
  })

  const server = () => app.getHttpServer()
  const asAdmin = () => getAuthHeader('test-centre-admin')

  /** The list's rows, every page size that fits. */
  const list = async (query: Record<string, string | number> = {}): Promise<Row[]> => {
    const res = await request(server()).get(LOG).query(query).set(asAdmin()).expect(200)
    return res.body.data
  }
  const actionsOf = async (query: Record<string, string | number> = {}) => (await list(query)).map((row) => row.action)

  const entry = (
    data: Partial<Prisma.AuditLogEntryUncheckedCreateInput> & { entityType: string },
    centreId: string = JIH,
  ) =>
    inCentre(db, centreId, (tx) =>
      tx.auditLogEntry.create({
        data: {
          centreId,
          entityId: randomUUID(),
          actorKind: ActorKind.staff,
          actorAccountId: admin,
          oldValues: {},
          newValues: {},
          createdAt: AT,
          ...data,
        },
      }),
    )
  const view = (
    customerProfileId: string,
    kind: DataAccessKind,
    extra: Partial<Prisma.PersonalDataAccessUncheckedCreateInput> = {},
  ) =>
    inCentre(db, JIH, (tx) =>
      tx.personalDataAccess.create({
        data: { centreId: JIH, actorAccountId: reception, customerProfileId, kind, createdAt: AT, ...extra },
      }),
    )
  const bookingOf = (profileId: string) =>
    inCentre(db, JIH, async (tx: OwnerTx) => {
      const { bookingId } = await cardBooking(tx, {
        profileId,
        startsAt: new Date(Date.UTC(2026, 11, 1 + bookingDay++, 10)),
        status: BookingStatus.confirmed_unpaid,
      })
      await tx.bookingEvent.deleteMany({ where: { bookingId } })
      return bookingId
    })
  const event = (
    bookingId: string,
    data: Partial<Prisma.BookingEventUncheckedCreateInput> & { kind: BookingEventKind },
  ) =>
    inCentre(db, JIH, (tx) =>
      tx.bookingEvent.create({
        data: {
          centreId: JIH,
          bookingId,
          actorKind: ActorKind.staff,
          actorAccountId: reception,
          createdAt: AT,
          ...data,
        },
      }),
    )

  describe('[GET] /audit-log', () => {
    describe('the sources', () => {
      it('maps an audit entry: the current name, the leaf that changed, the staff actor', async () => {
        const priceList = await inCentre(db, JIH, (tx) =>
          tx.priceList.findFirstOrThrow({ select: { id: true, name: true, activity: { select: { name: true } } } }),
        )
        const created = await entry({
          entityType: 'PriceList',
          entityId: priceList.id,
          oldValues: { rows: [{ priceMinor: 30000 }] },
          newValues: { rows: [{ priceMinor: 35000 }] },
        })
        const res = await request(server()).get(LOG).set(asAdmin()).expect(200)
        expect(res.headers['cache-control']).toContain('no-store')
        expect(res.body).toEqual({
          data: [
            {
              id: `audit:${created.id.toString()}`,
              at: AT.toISOString(),
              category: 'settings',
              action: 'PriceList.changed',
              actor: { kind: 'staff', name: 'Test C.' },
              object: {
                type: 'price_list',
                id: priceList.id,
                label: `${priceList.activity.name} · ${priceList.name}`,
                deleted: false,
                customerId: null,
              },
              changes: [{ field: 'rows.0.priceMinor', kind: 'money', from: '30000', to: '35000' }],
              moreChanges: 0,
            },
          ],
          pageSize: 50,
          pageNumber: 0,
          pageCount: 1,
          total: 1,
        })
      })

      it('reads created, deleted and a contact edit by field names', async () => {
        await entry({ entityType: 'Activity', oldValues: Prisma.DbNull, newValues: { name: 'Nový' } })
        await entry({ entityType: 'CentrePhoto', oldValues: { position: 1 }, newValues: Prisma.DbNull })
        await entry({ entityType: 'CustomerProfile', entityId: eva, newValues: { changedFields: ['phone'] } })
        const rows = await list()
        expect(rows.map((row) => row.action).sort()).toEqual([
          'Activity.created',
          'CentrePhoto.deleted',
          'CustomerProfile.changed',
        ])
        expect(rows.find((row) => row.action === 'CustomerProfile.changed')).toMatchObject({
          category: 'customers',
          object: { type: 'customer', id: eva, label: 'Eva Logová', customerId: eva },
          changes: [{ field: 'changedFields', kind: 'text', from: null, to: 'phone' }],
        })
      })

      it('maps a staff booking event with its customer and amount; a customer or system event is absent', async () => {
        const bookingId = await bookingOf(eva)
        await event(bookingId, {
          kind: BookingEventKind.status_changed,
          toStatus: BookingStatus.no_show,
          details: { feeMinor: 15000, refundMinor: 0, reason: 'Jana volala' },
        })
        await event(bookingId, { kind: BookingEventKind.created, actorKind: ActorKind.customer, actorAccountId: null })
        await event(bookingId, {
          kind: BookingEventKind.status_changed,
          toStatus: BookingStatus.completed,
          actorKind: ActorKind.system,
          actorAccountId: null,
        })
        expect(await list()).toEqual([
          {
            id: expect.stringMatching(/^event:\d+$/),
            at: AT.toISOString(),
            category: 'money',
            action: 'Booking.no_show',
            actor: { kind: 'staff', name: 'Test R.' },
            object: {
              type: 'booking',
              id: bookingId,
              label: 'Eva Logová',
              deleted: false,
              customerId: eva,
              bookingSlot: { date: expect.any(String) as string, activityId: expect.any(String) as string },
            },
            changes: [{ field: 'feeMinor', kind: 'money', from: null, to: '15000' }],
            moreChanges: 0,
          },
        ])
      })

      it.each([
        [{ kind: BookingEventKind.created }, 'Booking.created', 'bookings'],
        [{ kind: BookingEventKind.fee_waived, details: { waivedFeeMinor: 500 } }, 'Booking.fee_waived', 'money'],
        [{ kind: BookingEventKind.limit_lifted }, 'Booking.limit_lifted', 'bookings'],
        [{ kind: BookingEventKind.hold_released }, 'Booking.hold_released', 'bookings'],
        [
          { kind: BookingEventKind.status_changed, toStatus: BookingStatus.cancelled, details: { feeMinor: 0 } },
          'Booking.cancelled',
          'bookings',
        ],
        [
          { kind: BookingEventKind.status_changed, toStatus: BookingStatus.cancelled, details: { refundMinor: 1 } },
          'Booking.cancelled',
          'money',
        ],
        [
          { kind: BookingEventKind.status_changed, toStatus: BookingStatus.checked_in, details: { method: 'qr' } },
          'Booking.checked_in',
          'bookings',
        ],
        [
          {
            kind: BookingEventKind.status_changed,
            toStatus: BookingStatus.confirmed_unpaid,
            details: { reason: 'check_in_undone' },
          },
          'Booking.check_in_undone',
          'bookings',
        ],
        [
          { kind: BookingEventKind.status_changed, toStatus: BookingStatus.confirmed_paid },
          'Booking.status_changed',
          'bookings',
        ],
      ])('reads a booking event %j', async (data, action, category) => {
        await event(await bookingOf(eva), data)
        expect(await list()).toMatchObject([{ action, category }])
      })

      it('reads each move as where it came from and where it went, even after a later move', async () => {
        const bookingId = await bookingOf(eva)
        const firstFrom = '2026-11-20T08:00:00.000Z'
        const secondFrom = '2026-11-20T09:00:00.000Z'
        const { startsAt } = await inCentre(db, JIH, (tx) =>
          tx.booking.findUniqueOrThrow({ where: { id: bookingId }, select: { startsAt: true } }),
        )
        await event(bookingId, {
          kind: BookingEventKind.moved,
          createdAt: new Date(AT.getTime() - 1000),
          details: { fromResourceId: HRISTE, fromStartsAt: firstFrom, fromTotalMinor: 30000, toTotalMinor: 30000 },
        })
        await event(bookingId, {
          kind: BookingEventKind.moved,
          details: { fromResourceId: HRISTE, fromStartsAt: secondFrom, fromTotalMinor: 30000, toTotalMinor: 35000 },
        })
        const [last, first] = await list()
        expect(first?.changes).toEqual([{ field: 'startsAt', kind: 'date', from: firstFrom, to: secondFrom }])
        expect(last?.changes).toEqual([
          { field: 'resource', kind: 'text', from: 'Kurt 5', to: 'Kurt 4' },
          { field: 'startsAt', kind: 'date', from: secondFrom, to: startsAt.toISOString() },
          { field: 'totalMinor', kind: 'money', from: '30000', to: '35000' },
        ])
      })

      it('maps a view: staff, support under the platform, a customer own copy, no changes', async () => {
        await view(eva, DataAccessKind.card_view)
        await view(eva, DataAccessKind.support_view, {
          actorAccountId: await accountIdOf(db, 'test-platform-admin'),
          supportGrantId: randomUUID(),
        })
        await view(eva, DataAccessKind.export, { actorAccountId: null })
        const rows = await list()
        const byAction = new Map(rows.map((row) => [row.action, row]))
        expect(byAction.get('View.card_view')).toEqual({
          id: expect.stringMatching(/^view:\d+$/),
          at: AT.toISOString(),
          category: 'customers',
          action: 'View.card_view',
          actor: { kind: 'staff', name: 'Test R.' },
          object: { type: 'customer', id: eva, label: 'Eva Logová', deleted: false, customerId: eva },
          changes: [],
          moreChanges: 0,
        })
        expect(byAction.get('View.support_view')?.actor).toEqual({ kind: 'platform_admin', name: null })
        expect(byAction.get('View.export')?.actor).toEqual({ kind: 'customer', name: null })
      })

      it("hides a staff list export's per-profile rows behind its summary, and shows them under a customer filter", async () => {
        await view(eva, DataAccessKind.export)
        await entry({ entityType: 'CustomerExport', newValues: { rowCount: 1 } })
        expect(await list()).toMatchObject([
          {
            action: 'CustomerExport.changed',
            category: 'customers',
            object: { type: 'other', label: null, deleted: false },
          },
        ])
        expect(await actionsOf({ customerId: eva })).toEqual(['View.export'])
      })

      it('finds an erasure by its profile', async () => {
        await entry({ entityType: 'CustomerErasure', entityId: eva, newValues: { bookingsKept: 3 } })
        expect(await list({ customerId: eva })).toMatchObject([
          {
            action: 'CustomerErasure.changed',
            category: 'customers',
            object: { type: 'customer', id: eva, customerId: eva },
          },
        ])
      })
    })

    describe('the object', () => {
      it('reads a gone draft as deleted, with no link; an entity with no name of its own is not deleted', async () => {
        const gone = randomUUID()
        await entry({ entityType: 'PriceList', entityId: gone, newValues: Prisma.DbNull })
        const settings = randomUUID()
        await entry({ entityType: 'CentreSettings', entityId: settings, newValues: { lateCancelLimitCount: 3 } })
        const rows = await list()
        expect(rows.map((row) => row.object).sort((a, b) => Number(b.deleted) - Number(a.deleted))).toEqual([
          { type: 'other', id: gone, label: null, deleted: true, customerId: null },
          { type: 'other', id: settings, label: null, deleted: false, customerId: null },
        ])
      })

      it('reads a deleted note as deleted, and still finds it through its customer', async () => {
        const note = randomUUID()
        await entry({
          entityType: 'CustomerNote',
          entityId: note,
          oldValues: { customerProfileId: eva },
          newValues: Prisma.DbNull,
        })
        const [row] = await list({ customerId: eva })
        expect(row?.object).toEqual({ type: 'other', id: note, label: null, deleted: true, customerId: eva })
      })

      it('names a renamed resource by its current name, and a staff member through the membership', async () => {
        const member = await inCentre(db, JIH, (tx) =>
          tx.staffMember.findFirstOrThrow({ where: { userAccountId: reception }, select: { id: true } }),
        )
        await entry({ entityType: 'StaffMember', entityId: member.id, newValues: { canExport: true } })
        await entry({ entityType: 'Resource', entityId: KURT_4, newValues: { name: 'Staré jméno' } })
        const objects = (await list()).map((row) => row.object)
        expect(objects).toEqual(
          expect.arrayContaining([
            { type: 'staff', id: member.id, label: 'Test R.', deleted: false, customerId: null },
            { type: 'other', id: KURT_4, label: 'Kurt 4', deleted: false, customerId: null },
          ]),
        )
      })

      describe('a staff member who has not activated', () => {
        const invited = () => accountIdOf(db, 'test-invited-reception')
        const invitedMember = async () => {
          const userAccountId = await invited()
          return inCentre(db, JIH, (tx) =>
            tx.staffMember.findFirstOrThrow({ where: { userAccountId }, select: { id: true } }),
          )
        }

        it('is there: not deleted, the staff screen opens, and neither name nor e-mail is shown', async () => {
          const { id } = await invitedMember()
          await entry({ entityType: 'StaffMember', entityId: id, newValues: { invitationResent: true } })
          const [row] = await list()
          expect(row?.object).toEqual({ type: 'staff', id, label: null, deleted: false, customerId: null })
        })

        it('reads as gone once the account is erased', async () => {
          const { id } = await invitedMember()
          await entry({ entityType: 'StaffMember', entityId: id, newValues: { invitationResent: true } })
          await db.userAccount.update({ where: { id: await invited() }, data: { erasureRequestedAt: AT } })
          try {
            const [row] = await list()
            expect(row?.object).toEqual({ type: 'other', id, label: null, deleted: true, customerId: null })
          } finally {
            await db.userAccount.update({ where: { id: await invited() }, data: { erasureRequestedAt: null } })
          }
        })
      })

      it("gives a booking's row the day and activity it sits on, in the centre's calendar", async () => {
        const bookingId = await bookingOf(eva)
        await event(bookingId, { kind: BookingEventKind.created })
        const booking = await inCentre(db, JIH, (tx) =>
          tx.booking.findUniqueOrThrow({ where: { id: bookingId }, select: { startsAt: true, activityId: true } }),
        )
        const [row] = await list()
        expect(row?.object).toMatchObject({
          type: 'booking',
          bookingSlot: { date: localPartsOf(booking.startsAt, 'Europe/Prague').date, activityId: booking.activityId },
        })
      })

      it("names a customer export's group by its current name, and adds nothing for the whole list", async () => {
        const group = await inCentre(db, JIH, (tx) =>
          tx.customerGroup.findFirstOrThrow({ select: { id: true, name: true } }),
        )
        const exportEntry = (groupId: string | null, createdAt: Date) =>
          entry({
            entityType: 'CustomerExport',
            entityId: JIH,
            oldValues: Prisma.DbNull,
            newValues: { format: 'csv', groupId, rowCount: 7 },
            createdAt,
          })
        await exportEntry(group.id, new Date(AT.getTime() + 1000))
        await exportEntry(null, AT)
        const [withGroup, whole] = await list()
        expect(withGroup?.changes).toContainEqual({ field: 'group', kind: 'text', from: null, to: group.name })
        expect(whole?.changes.map((change) => change.field).sort()).toEqual(['format', 'rowCount'])
      })

      it("reads an anonymised customer as the profile's fixed label, with the log unchanged", async () => {
        // A local fixture until GDPR's T2: anonymising writes the fixed label as the person's name (GDPR §2.2).
        const anonymised = await inCentre(db, JIH, (tx) =>
          deskProfile(tx, { firstName: 'Anonymizovaný', lastName: 'profil', phoneE164: null }),
        )
        await view(anonymised, DataAccessKind.card_view)
        expect((await list())[0]?.object.label).toBe('Anonymizovaný profil')
      })
    })

    describe('the actor', () => {
      it('keeps a deactivated member by name; a gone account, the platform, the system and an import have none', async () => {
        const bookingId = await bookingOf(eva)
        await inCentre(db, JIH, (tx) =>
          tx.staffMember.update({
            where: { centreId_userAccountId: { centreId: JIH, userAccountId: reception } },
            data: { deactivatedAt: AT },
          }),
        )
        try {
          await event(bookingId, { kind: BookingEventKind.created })
          await entry({ entityType: 'Activity', actorAccountId: null })
          await entry({ entityType: 'Resource', actorKind: ActorKind.platform_admin })
          await entry({ entityType: 'AddOn', actorKind: ActorKind.system, actorAccountId: null })
          await entry({ entityType: 'CustomerGroup', actorKind: ActorKind.import, actorAccountId: null })
          const actors = new Map((await list()).map((row) => [row.action.split('.')[0], row.actor]))
          expect(Object.fromEntries(actors)).toEqual({
            Booking: { kind: 'staff', name: 'Test R.' },
            Activity: { kind: 'staff', name: null },
            Resource: { kind: 'platform_admin', name: null },
            AddOn: { kind: 'system', name: null },
            CustomerGroup: { kind: 'import', name: null },
          })
        } finally {
          await inCentre(db, JIH, (tx) =>
            tx.staffMember.update({
              where: { centreId_userAccountId: { centreId: JIH, userAccountId: reception } },
              data: { deactivatedAt: null },
            }),
          )
        }
      })
    })

    describe('the filters', () => {
      const seedOneOfEach = async () => {
        const bookingId = await bookingOf(eva)
        await entry({ entityType: 'PriceList' })
        await entry({ entityType: 'CustomerProfile', entityId: eva, actorAccountId: reception })
        await event(bookingId, { kind: BookingEventKind.created })
        await event(bookingId, { kind: BookingEventKind.fee_waived, details: { waivedFeeMinor: 500 } })
        await view(petr, DataAccessKind.hover_view)
      }

      it.each([
        ['bookings', ['Booking.created']],
        ['money', ['Booking.fee_waived']],
        ['customers', ['CustomerProfile.changed', 'View.hover_view']],
        ['settings', ['PriceList.changed']],
      ])('category=%s reads only its rows', async (category, expected) => {
        await seedOneOfEach()
        expect((await actionsOf({ category })).sort()).toEqual(expected)
      })

      it('actorAccountId reads across the sources; a member of another centre matches nothing', async () => {
        await seedOneOfEach()
        expect((await actionsOf({ actorAccountId: admin })).sort()).toEqual(['PriceList.changed'])
        expect((await actionsOf({ actorAccountId: reception })).sort()).toEqual([
          'Booking.created',
          'Booking.fee_waived',
          'CustomerProfile.changed',
          'View.hover_view',
        ])
        expect(await actionsOf({ actorAccountId: await accountIdOf(db, 'test-sever-admin') })).toEqual([])
      })

      it('customerId reads every way to a customer: entity, note, membership, dismissal either side, booking, view', async () => {
        await seedOneOfEach()
        await entry({ entityType: 'CustomerNote', newValues: { customerProfileId: eva } })
        await entry({ entityType: 'CustomerGroupMembership', newValues: { customerProfileId: eva } })
        await entry({ entityType: 'CustomerDuplicateDismissal', newValues: { profileAId: eva, profileBId: petr } })
        await entry({ entityType: 'CustomerNote', newValues: { customerProfileId: petr } })
        expect((await actionsOf({ customerId: eva })).sort()).toEqual([
          'Booking.created',
          'Booking.fee_waived',
          'CustomerDuplicateDismissal.changed',
          'CustomerGroupMembership.changed',
          'CustomerNote.changed',
          'CustomerProfile.changed',
        ])
        expect((await actionsOf({ customerId: petr })).sort()).toEqual([
          'CustomerDuplicateDismissal.changed',
          'CustomerNote.changed',
          'View.hover_view',
        ])
      })

      it('combines the filters', async () => {
        await seedOneOfEach()
        expect(await actionsOf({ customerId: eva, category: 'money', actorAccountId: reception })).toEqual([
          'Booking.fee_waived',
        ])
        expect(await actionsOf({ customerId: eva, category: 'money', actorAccountId: admin })).toEqual([])
        expect(await actionsOf({ customerId: eva, category: 'settings' })).toEqual([])
      })

      it('follows a merge from the survivor and from the duplicate, and names the survivor', async () => {
        const [survivor, duplicate] = await inCentre(db, JIH, async (tx) => {
          const kept = await deskProfile(tx, { firstName: 'Jana', lastName: 'Přežila', phoneE164: null })
          const merged = await deskProfile(tx, { firstName: 'Jana', lastName: 'Sloučená', phoneE164: null })
          await tx.customerProfile.update({
            where: { id: merged },
            data: { mergedIntoId: kept, mergedAt: AT },
          })
          return [kept, merged]
        })
        await view(duplicate, DataAccessKind.card_view)
        await entry({ entityType: 'CustomerProfile', entityId: duplicate })
        for (const customerId of [survivor, duplicate]) {
          const rows = await list({ customerId })
          expect(rows).toHaveLength(2)
          for (const row of rows)
            expect(row.object).toEqual({
              type: 'customer',
              id: survivor,
              label: 'Jana Přežila',
              deleted: false,
              customerId: survivor,
            })
        }
      })
    })

    describe('the window', () => {
      const entryAt = (iso: string) => entry({ entityType: 'Activity', createdAt: new Date(iso) })
      const ats = async (query: Record<string, string>) => (await list(query)).map((row) => row.at).sort()

      it("reads whole days of the centre's calendar across midnight (CEST, UTC+2)", async () => {
        await entryAt('2026-10-19T21:59:59.999Z') // 23:59:59 on the 19th, Prague
        await entryAt('2026-10-19T22:00:00.000Z') // 00:00 on the 20th
        await entryAt('2026-10-20T21:59:59.999Z') // 23:59:59 on the 20th
        await entryAt('2026-10-20T22:00:00.000Z') // 00:00 on the 21st
        expect(await ats({ from: '2026-10-20', to: '2026-10-20' })).toEqual([
          '2026-10-19T22:00:00.000Z',
          '2026-10-20T21:59:59.999Z',
        ])
      })

      it('reads the 25-hour day of the autumn DST change whole', async () => {
        await entryAt('2026-10-24T21:59:59.000Z') // 23:59:59 CEST on the 24th
        await entryAt('2026-10-24T22:00:00.000Z') // 00:00 CEST on the 25th
        await entryAt('2026-10-25T22:59:59.000Z') // 23:59:59 CET on the 25th
        await entryAt('2026-10-25T23:00:00.000Z') // 00:00 CET on the 26th
        expect(await ats({ from: '2026-10-25', to: '2026-10-25' })).toEqual([
          '2026-10-24T22:00:00.000Z',
          '2026-10-25T22:59:59.000Z',
        ])
      })

      it('defaults to the last 30 days, its bounds in centre time', async () => {
        await entryAt('2026-10-01T21:59:59.000Z') // the 1st, Prague: the 31st day back
        await entryAt('2026-10-01T22:00:00.000Z') // 00:00 on the 2nd
        await entryAt(NOW)
        expect(await ats({})).toEqual(['2026-10-01T22:00:00.000Z', NOW])
      })

      it('accepts exactly 92 days and a single day, and refuses 93 days and a swapped window', async () => {
        await request(server()).get(LOG).query({ from: '2026-08-01', to: '2026-10-31' }).set(asAdmin()).expect(200)
        await request(server()).get(LOG).query({ from: '2026-10-31', to: '2026-10-31' }).set(asAdmin()).expect(200)
        for (const [query, message] of [
          [{ from: '2026-07-31', to: '2026-10-31' }, 'The window must be at most 92 days.'],
          [{ from: '2020-01-01', to: '2020-12-31' }, 'The window must be at most 92 days.'],
          [{ from: '2026-10-31', to: '2026-10-30' }, 'from must not be after to.'],
          [{ from: '2020-01-01' }, 'The window must be at most 92 days.'],
        ] as const) {
          const res = await request(server()).get(LOG).query(query).set(asAdmin()).expect(400)
          expect(res.body).toEqual({ statusCode: 400, code: 'VALIDATION_FAILED', message })
        }
      })
    })

    describe('the paging', () => {
      it('keeps rows of one instant in one order across a page boundary, each exactly once', async () => {
        const bookingId = await bookingOf(eva)
        for (let i = 0; i < 3; i += 1) {
          await entry({ entityType: 'Activity' })
          await event(bookingId, { kind: BookingEventKind.created })
          await view(eva, DataAccessKind.card_view)
        }
        const page = async (pageNumber: number) => {
          const res = await request(server()).get(LOG).query({ pageSize: 4, pageNumber }).set(asAdmin()).expect(200)
          expect({ total: res.body.total, pageCount: res.body.pageCount, pageSize: res.body.pageSize }).toEqual({
            total: 9,
            pageCount: 3,
            pageSize: 4,
          })
          return (res.body.data as Row[]).map((row) => row.id)
        }
        const ids = [...(await page(0)), ...(await page(1)), ...(await page(2))]
        expect(new Set(ids).size).toBe(9)
        expect(ids.map((id) => id.split(':')[0])).toEqual([
          'audit',
          'audit',
          'audit',
          'event',
          'event',
          'event',
          'view',
          'view',
          'view',
        ])
        const numbers = ids.slice(0, 3).map((id) => Number(id.split(':')[1]))
        expect(numbers).toEqual([...numbers].sort((a, b) => b - a))
      })

      it('caps the page size at 100 and caps a row at 10 changes', async () => {
        const res = await request(server()).get(LOG).query({ pageSize: 101 }).set(asAdmin()).expect(400)
        expect(res.body.details).toEqual(['pageSize must not be greater than 100'])
        await entry({
          entityType: 'CentreSettings',
          newValues: Object.fromEntries(Array.from({ length: 13 }, (_, i) => [`field${String(i)}`, i])),
        })
        const [row] = await list()
        expect(row?.changes).toHaveLength(10)
        expect(row?.moreChanges).toBe(3)
      })
    })
  })

  describe('[GET] /audit-log/actors', () => {
    it('lists the memberships by name, deactivated too, and never someone who never activated', async () => {
      const refund = await accountIdOf(db, 'test-reception-refund')
      await inCentre(db, JIH, (tx) =>
        tx.staffMember.update({
          where: { centreId_userAccountId: { centreId: JIH, userAccountId: reception } },
          data: { deactivatedAt: AT },
        }),
      )
      try {
        const res = await request(server()).get(ACTORS).set(asAdmin()).expect(200)
        const actors = res.body as { accountId: string; name: string | null; deactivated: boolean }[]
        expect(actors).toEqual(
          expect.arrayContaining([
            { accountId: admin, name: 'Test C.', deactivated: false },
            { accountId: reception, name: 'Test Reception', deactivated: true },
            { accountId: refund, name: 'Test ReceptionRefund', deactivated: false },
          ]),
        )
        // "Test R." twice reads in full, so the two can be told apart; "Test C." alone stays short.
        expect(actors.map((actor) => actor.accountId)).not.toContain(await accountIdOf(db, 'test-invited-reception'))
        expect(actors.map((actor) => actor.accountId)).not.toContain(await accountIdOf(db, 'test-sever-admin'))
        const names = actors.map((actor) => actor.name ?? '')
        expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, 'cs')))
      } finally {
        await inCentre(db, JIH, (tx) =>
          tx.staffMember.update({
            where: { centreId_userAccountId: { centreId: JIH, userAccountId: reception } },
            data: { deactivatedAt: null },
          }),
        )
      }
    })
  })

  describe('[POST] /audit-log/export', () => {
    const download = async (body: object = {}) => {
      const res = await request(server())
        .post(EXPORT)
        .set(asAdmin())
        .send(body)
        .buffer(true)
        .parse((response, done) => {
          const chunks: Buffer[] = []
          response.on('data', (chunk: Buffer) => chunks.push(chunk))
          response.on('end', () => {
            done(null, Buffer.concat(chunks).toString('utf8'))
          })
        })
        .expect(200)
      return { text: res.body as string, headers: res.headers }
    }

    it('answers the file, with no customer name, and writes its one entry', async () => {
      const bookingId = await bookingOf(eva)
      await event(bookingId, { kind: BookingEventKind.fee_waived, details: { waivedFeeMinor: 500 } })
      const { customerNumber } = await inCentre(db, JIH, (tx) =>
        tx.customerProfile.findUniqueOrThrow({ where: { id: eva }, select: { customerNumber: true } }),
      )
      const { text, headers } = await download({ from: '2026-10-30', to: '2026-10-30' })
      expect(headers['content-type']).toBe('text/csv; charset=utf-8')
      expect(headers['content-disposition']).toBe('attachment; filename="audit-log-2026-10-30-2026-10-30.csv"')
      expect(headers['cache-control']).toContain('no-store')
      expect(text).toBe(
        `${BOM}${CSV_HEADER}\r\n` +
          `2026-10-30 10:00:00;Test R.;Booking.fee_waived;booking;${bookingId};${customerNumber};waivedFeeMinor:  → 500\r\n`,
      )
      expect(text).not.toContain('Logová')
      const entries = await inCentre(db, JIH, (tx) =>
        tx.auditLogEntry.findMany({ where: { entityType: 'AuditLogExport' } }),
      )
      expect(entries).toEqual([
        expect.objectContaining({
          entityId: JIH,
          actorAccountId: admin,
          actorKind: 'staff',
          oldValues: null,
          newValues: { from: '2026-10-30', to: '2026-10-30', category: null, rowCount: 1 },
        }),
      ])
    })

    it('keeps the filters, and an empty result is the header alone', async () => {
      await entry({ entityType: 'Activity' })
      const { text } = await download({ category: 'money' })
      expect(text).toBe(`${BOM}${CSV_HEADER}\r\n`)
      const logged = await inCentre(db, JIH, (tx) =>
        tx.auditLogEntry.findFirstOrThrow({ where: { entityType: 'AuditLogExport' } }),
      )
      expect(logged.newValues).toEqual({ from: '2026-10-02', to: '2026-10-31', category: 'money', rowCount: 0 })
    })

    it('writes the time in the centre on both sides of the DST change', async () => {
      await entry({ entityType: 'Activity', createdAt: new Date('2026-10-25T00:30:15.000Z') }) // 02:30:15 CEST
      await entry({ entityType: 'Activity', createdAt: new Date('2026-10-25T01:30:15.000Z') }) // 02:30:15 CET
      await entry({ entityType: 'Activity', createdAt: new Date('2026-10-25T03:00:00.000Z') }) // 04:00:00 CET
      const lines = (await download({ from: '2026-10-25', to: '2026-10-25' })).text.trim().split('\r\n')
      expect(lines.slice(1).map((line) => line.split(';')[0])).toEqual([
        '2026-10-25 04:00:00',
        '2026-10-25 02:30:15',
        '2026-10-25 02:30:15',
      ])
    })

    it('guards a formula in an entered name and quotes a separator, and writes every change, uncapped', async () => {
      await db.userAccount.update({ where: { id: admin }, data: { firstName: '=HYPERLINK("x")' } })
      try {
        await entry({
          entityType: 'Activity',
          newValues: { name: 'a;b', ...Object.fromEntries([...Array(12).keys()].map((i) => [`f${String(i)}`, i])) },
        })
        const [, line] = (await download()).text.trim().split('\r\n')
        expect(line).toContain(`;"'=HYPERLINK(""x"") C.";Activity.changed;`)
        expect(line).toContain('"f0:  → 0 | f1:  → 1 | ')
        expect(line).toContain('f11:  → 11 | name:  → a;b"')
      } finally {
        await db.userAccount.update({ where: { id: admin }, data: { firstName: 'Test' } })
      }
    })
  })

  describe('security', () => {
    const routes: ['get' | 'post', string][] = [
      ['get', LOG],
      ['get', ACTORS],
      ['post', EXPORT],
    ]

    it.each(routes)(
      '[%s] %s: 401, a customer 404, foreign staff 404, no otp 403, reception 403',
      async (method, url) => {
        await expectStaffProtected(app, method, url, { minRole: StaffRoleEnum.CENTRE_ADMIN })
        for (const identity of ['test-reception-refund', 'test-reception'] as const) {
          const res = await request(server())[method](url).set(getAuthHeader(identity))
          expect({ status: res.status, code: res.body.code }).toEqual({ status: 403, code: 'FORBIDDEN' })
        }
        const foreign = await request(server())[method](url).set(getAuthHeader('test-sever-reception'))
        expect({ status: foreign.status, code: foreign.body.code }).toEqual({ status: 404, code: 'NOT_FOUND' })
      },
    )

    it.each(routes)('[%s] %s: no support route, even under an active grant', async (method, url) => {
      await deleteSupportGrants(db)
      await createSupportGrant(db, 'active')
      try {
        const res = await request(server())[method](url).set(platformAdminToken())
        expect({ status: res.status, code: res.body.code }).toEqual({ status: 404, code: 'NOT_FOUND' })
      } finally {
        await deleteSupportGrants(db)
      }
    })

    it("answers 404 for another centre's customer, on the list and the file", async () => {
      const foreign = await inCentre(db, SEVER, async (tx) => {
        const profile = await tx.customerProfile.create({ data: { centreId: SEVER, language: 'en' } })
        return profile.id
      })
      await expectForeignCentre404(app, 'get', `${LOG}?customerId=${foreign}`)
      await expectForeignCentre404(app, 'post', EXPORT, { customerId: foreign })
    })

    it("never shows another centre's rows, a shared actor's included", async () => {
      await entry({ entityType: 'Activity', actorAccountId: admin }, SEVER)
      expect(await list()).toEqual([])
      expect(await list({ actorAccountId: admin })).toEqual([])
    })

    it('refuses unknown fields and bad values on the query and the body', async () => {
      for (const [query, message] of [
        [{ q: 'novak' }, 'property q should not exist'],
        [{ category: 'foo' }, 'category must be one of the following values: bookings, money, customers, settings'],
        [{ from: '2026-02-30' }, 'from must be a calendar date YYYY-MM-DD.'],
        [{ actorAccountId: 'x' }, 'actorAccountId must be a UUID'],
        [{ customerId: 'x' }, 'customerId must be a UUID'],
      ] as const) {
        const res = await request(server()).get(LOG).query(query).set(asAdmin()).expect(400)
        expect(res.body.details).toEqual([message])
      }
      const body = await request(server()).post(EXPORT).set(asAdmin()).send({ pageSize: 10 }).expect(400)
      expect(body.body.details).toEqual(['property pageSize should not exist'])
    })

    it('has no write route but the export', () => {
      const routesOfLog = inventory(app)
        .map((entry_) => entry_.route)
        .filter((route) => route.includes(`/${AUDIT_LOG_TAG}`))
        .sort()
      expect(routesOfLog).toEqual([
        `GET /${AUDIT_LOG_TAG}`,
        `GET /${AUDIT_LOG_TAG}/${ACTORS_PATH}`,
        `POST /${AUDIT_LOG_TAG}/${EXPORT_PATH}`,
      ])
    })
  })

  describe('AuditActionEnum', () => {
    const values = new Set<string>(Object.values(AuditActionEnum))

    it('has a created, changed and deleted per audited entity, a value per booking fact and per view, nothing else', () => {
      const expected = [
        ...Object.keys(AUDIT_CATEGORIES).flatMap((entity) =>
          ['created', 'changed', 'deleted'].map((verb) => `${entity}.${verb}`),
        ),
        ...Object.values(DataAccessKind).map((kind) => `View.${kind}`),
        ...[
          BookingEventKind.created,
          BookingEventKind.moved,
          BookingEventKind.fee_waived,
          BookingEventKind.limit_lifted,
          BookingEventKind.hold_released,
          BookingEventKind.status_changed,
          BookingStatus.cancelled,
          BookingStatus.no_show,
          BookingStatus.checked_in,
          BookingStatus.completed,
          BookingStatus.expired,
          'check_in_undone',
        ].map((fact) => `Booking.${fact}`),
      ]
      expect([...values].sort()).toEqual([...new Set(expected)].sort())
    })
  })
})
