import { INestApplication, INestApplicationContext } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { Workbook } from 'exceljs'
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import request from 'supertest'

import { seedIdentities } from '../../prisma/seed/identities.seed'
import { BookingRemindersTask } from '../../src/booking/cron/booking-reminders.task'
import { BookingReminders } from '../../src/booking/notifications/booking-reminders'
import { AppConfigService } from '../../src/config/app-config.service'
import { StudentStatusExpiryTask } from '../../src/customer/cron/student-status-expiry.task'
import { ImportCliModule } from '../../src/import/cli/import-cli.module'
import { IMPORT_STATUS_SETTLE_MS } from '../../src/import/revert/revert.service'
import { CustomLogger } from '../../src/logging/logger.service'
import { PAYMENT_GATEWAY_PATH } from '../../src/payments/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { SETTLEMENT, Settlement } from '../../src/sales/settlement/settlement.port'
import { CentreModuleColumns } from '../../src/tenancy/centre-modules'
import { TenantDb } from '../../src/tenancy/tenant-db.service'
import { createTestApp } from '../create-app'
import { anonymiseTaskOf } from '../customer-data/retention-fixtures'
import { comgateFake } from '../mocks/fake-comgate/comgate.mock'
import { FAKE_COMGATE_ACCOUNTS } from '../mocks/fake-comgate/state'
import { keycloakAdminFake } from '../mocks/keycloak-admin.mock'
import { getAuthHeader } from '../utils/auth.utils'
import { centreUrl, inCentre, OwnerTx, seedTestCentres } from '../utils/centre.utils'
import { changeManifest } from '../utils/import.utils'
import {
  bookingsCsv,
  changeRows,
  commitHarness,
  csv,
  customersCsv,
  FreshCentre,
  freshCentre,
  loadableFixture,
  miniFixture,
  reviewedByAdmin,
} from '../utils/import-commit.utils'

const CUTOVER = new Date('2030-03-23T21:00:00.000Z')
const HOUR_MS = 3_600_000
const DAY_MS = 24 * HOUR_MS

/** Data migration design §8.6, §9, §17.2: the gate, item by item, and what going live then does and doesn't do. */
describe('Import: golive', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let harness: ReturnType<typeof commitHarness>

  beforeAll(async () => {
    app = await createTestApp({
      imports: [ImportCliModule],
      providers: [{ provide: IMPORT_STATUS_SETTLE_MS, useValue: 0 }],
    })
    db = await seedTestCentres(app)
    await seedIdentities(db)
    harness = commitHarness(app as INestApplicationContext, db)
  }, 180_000)

  afterAll(async () => {
    harness.cleanup()
    await app.close()
  })

  const onCentre = <T>(centre: FreshCentre, fn: (tx: OwnerTx) => Promise<T>): Promise<T> => inCentre(db, centre.id, fn)
  const open = (centre: FreshCentre, flags: { confirm?: boolean; dropPending?: boolean } = {}) =>
    harness.golive({ centreSlug: centre.slug, confirm: flags.confirm ?? true, dropPending: flags.dropPending ?? false })
  const statusOf = async (centre: FreshCentre) =>
    (await db.centre.findUniqueOrThrow({ where: { id: centre.id }, select: { status: true } })).status

  /** Loaded, verified and reviewed: the gate has nothing to say. */
  const ready = async (customers = 5, change?: (dir: string) => void) => {
    const centre = await freshCentre(db)
    const dir = harness.remember(miniFixture(customers))
    changeManifest(dir, { controlTotals: {} })
    change?.(dir)
    const { batchId } = await harness.commitFolder(centre, dir)
    await reviewedByAdmin(db, centre.id)
    const { differences } = await harness.verify(batchId)
    expect(differences).toBe(0)
    return { centre, batchId }
  }

  const refusedFor = async (centre: FreshCentre, item: string) => {
    const refusal = await open(centre).catch((err: unknown) => err as { code: string; message: string })
    expect(refusal).toMatchObject({ code: 'GATE_REFUSED' })
    const items = (refusal as { message: string }).message
      .split('\n')
      .slice(1)
      .map((line) => line.split(':')[0])
    expect(items).toEqual([item])
    expect(await statusOf(centre)).toBe('prelive')
  }

  describe('the gate refuses, each item alone', () => {
    it('no verifiedAt', async () => {
      const { centre, batchId } = await ready()
      await onCentre(centre, (tx) => tx.importBatch.update({ where: { id: batchId }, data: { verifiedAt: null } }))
      await refusedFor(centre, 'NOT_VERIFIED')
    }, 120_000)

    it('a difference', async () => {
      const { centre, batchId } = await ready()
      await onCentre(centre, (tx) =>
        tx.importBatch.update({
          where: { id: batchId },
          data: { reconciliation: { lines: [{ check: 'counts', file: 'customers', difference: 1 }] } },
        }),
      )
      await refusedFor(centre, 'DIFFERENCES')
    }, 120_000)

    it('a future booking on an archived court or activity', async () => {
      const { centre } = await ready()
      const booking = await onCentre(centre, (tx) =>
        tx.booking.findFirstOrThrow({ where: { centreId: centre.id, origin: 'imported' } }),
      )
      await onCentre(centre, (tx) =>
        tx.resource.update({ where: { id: booking.resourceId }, data: { archivedAt: new Date() } }),
      )
      await refusedFor(centre, 'FUTURE_BOOKING_ON_ARCHIVED')
      await onCentre(centre, (tx) =>
        tx.resource.update({ where: { id: booking.resourceId }, data: { archivedAt: null } }),
      )
      await onCentre(centre, (tx) =>
        tx.activity.update({ where: { id: booking.activityId }, data: { archivedAt: new Date() } }),
      )
      await refusedFor(centre, 'FUTURE_BOOKING_ON_ARCHIVED')
    }, 120_000)

    it('a live activity with no published list; one not bookable needs none', async () => {
      const { centre } = await ready()
      const [activity] = await onCentre(centre, (tx) =>
        tx.activity.findMany({ where: { centreId: centre.id }, take: 1 }),
      )
      const id = String(activity?.id)
      await onCentre(centre, (tx) =>
        tx.priceList.updateMany({ where: { activityId: id }, data: { status: 'archived' } }),
      )
      await refusedFor(centre, 'ACTIVITY_WITHOUT_PRICES')
      await onCentre(centre, (tx) => tx.activity.update({ where: { id }, data: { bookable: false } }))
      await open(centre)
      expect(await statusOf(centre)).toBe('active')
    }, 120_000)

    it('review L2: a published list that only starts later prices nothing at the opening', async () => {
      const { centre } = await ready()
      await onCentre(centre, async (tx) => {
        await tx.priceList.updateMany({ where: { centreId: centre.id }, data: { validFrom: new Date('2099-01-01') } })
      })
      await refusedFor(centre, 'ACTIVITY_WITHOUT_PRICES')
    }, 120_000)

    describe('a live item in an off module (centre modules design §12, amending §8.6)', () => {
      const setFlags = (centre: FreshCentre, data: Partial<CentreModuleColumns>) =>
        db.centre.update({ where: { id: centre.id }, data })
      const CUSTOMERS = customersCsv({ id: 'K', last_name: 'Modelová' })
      const ACTIVITIES = csv('id,name,sport,racket', 'A,Fun,custom,')
      const loaded = async (
        files: Readonly<Record<string, string>>,
        afterLoad?: (centre: FreshCentre) => Promise<unknown>,
      ) => {
        const centre = await freshCentre(db)
        const dir = harness.folder(files)
        changeManifest(dir, { controlTotals: {} })
        const { batchId } = await harness.commitFolder(centre, dir)
        await afterLoad?.(centre)
        const { differences } = await harness.verify(batchId)
        expect(differences).toBe(0)
        return centre
      }

      it('names the module and its figures; settled, the gate passes with the module still off', async () => {
        const { centre } = await ready(5, (dir) => {
          rmSync(join(dir, 'credit_balances.csv'))
          // Money paid in the old system goes back to credit whatever the policy says, so only unpaid bookings let it settle.
          changeRows(dir, 'bookings', (row) => (row.status === 'upcoming' ? { ...row, paid_amount: '0' } : row))
        })
        await setFlags(centre, { moduleCredit: false })
        await refusedFor(centre, 'MODULE_OFF_LIVE')
        await expect(open(centre)).rejects.toMatchObject({
          message: expect.stringContaining('MODULE_OFF_LIVE: Module credit is off, but holds refund_to_credit.'),
        })
        await onCentre(centre, (tx) =>
          tx.cancellationPolicy.updateMany({
            where: { centreId: centre.id },
            data: { refundTarget: 'original_method' },
          }),
        )
        await open(centre)
        expect(await statusOf(centre)).toBe('active')
      }, 120_000)

      it('an imported future booking counts, with Rezervace off and its price not asked for', async () => {
        const centre = await loaded(
          {
            customers: CUSTOMERS,
            activities: ACTIVITIES,
            resources: csv('id,name,activity_id,surface,surface_name', 'R,Kurt,A,clay,'),
            bookings: bookingsCsv({
              id: 'B',
              customer_id: 'K',
              resource_id: 'R',
              activity_id: 'A',
              starts_at: '2030-04-01T10:00',
              ends_at: '2030-04-01T11:00',
              status: 'upcoming',
              amount: '100.00',
              paid_amount: '100.00',
            }),
          },
          (fresh) => reviewedByAdmin(db, fresh.id),
        )
        await setFlags(centre, { moduleReservations: false, moduleBenefitCards: false })
        await refusedFor(centre, 'MODULE_OFF_LIVE')
        await expect(open(centre)).rejects.toMatchObject({
          message: expect.stringContaining('Module reservations is off, but holds upcoming_bookings 1.'),
        })
      }, 120_000)

      it('Rezervace off: an activity with no list holds nothing, as nothing is bookable; on, it does', async () => {
        const centre = await loaded({ customers: CUSTOMERS, activities: ACTIVITIES }, (fresh) =>
          onCentre(fresh, (tx) =>
            tx.activity.updateMany({ where: { centreId: fresh.id }, data: { archivedAt: null } }),
          ),
        )
        await refusedFor(centre, 'ACTIVITY_WITHOUT_PRICES')
        await setFlags(centre, { moduleReservations: false, moduleBenefitCards: false })
        await open(centre)
        expect(await statusOf(centre)).toBe('active')
      }, 120_000)
    })

    it('a pending outbox row; --drop-pending marks it skipped, stale', async () => {
      const { centre } = await ready()
      const rowId = await onCentre(centre, async (tx) => {
        const profile = await tx.customerProfile.findFirstOrThrow({ where: { centreId: centre.id } })
        const row = await tx.notificationOutbox.create({
          data: {
            centreId: centre.id,
            recipientProfileId: profile.id,
            kind: 'booking_reminder',
            language: 'cs',
            dedupeKey: 'staff-test',
            payload: {},
            sendAfter: new Date(),
          },
        })
        return row.id
      })
      await refusedFor(centre, 'PENDING_OUTBOX')
      await expect(open(centre, { confirm: false, dropPending: true })).rejects.toMatchObject({
        code: 'CONFIRM_REQUIRED',
      })
      const stillPending = await onCentre(centre, (tx) =>
        tx.notificationOutbox.findUniqueOrThrow({ where: { id: rowId } }),
      )
      expect(stillPending.status).toBe('pending')

      const { droppedOutbox } = await open(centre, { dropPending: true })

      expect(droppedOutbox).toBe(1)
      expect(
        await onCentre(centre, (tx) => tx.notificationOutbox.findUniqueOrThrow({ where: { id: rowId } })),
      ).toMatchObject({
        status: 'skipped',
        outcome: 'stale',
      })
    }, 120_000)

    it('a held booking', async () => {
      const { centre } = await ready()
      const booking = await onCentre(centre, (tx) =>
        tx.booking.findFirstOrThrow({ where: { centreId: centre.id, origin: 'imported' } }),
      )
      await onCentre(centre, (tx) =>
        tx.booking.update({
          where: { id: booking.id },
          data: { status: 'held', holdExpiresAt: new Date(Date.now() + HOUR_MS), origin: 'native' },
        }),
      )
      await refusedFor(centre, 'HELD_BOOKING')
    }, 120_000)

    it('the last batch not committed: a newer one staged, reverted or half written', async () => {
      const { centre } = await ready()
      const { batchId } = await harness.prepare(centre, harness.remember(miniFixture(5)))
      await refusedFor(centre, 'LAST_BATCH_NOT_COMMITTED')

      const half = await ready()
      await onCentre(half.centre, (tx) =>
        tx.importBatch.update({ where: { id: half.batchId }, data: { status: 'failed' } }),
      )
      const refusal = await open(half.centre).catch((err: unknown) => err as { message: string })
      expect((refusal as { message: string }).message).toContain('BATCH_HALF_WRITTEN')
      expect(batchId).toEqual(expect.any(String))
    }, 180_000)

    it('a centre with no batch at all, one already active, and an unknown slug', async () => {
      const empty = await freshCentre(db)
      await refusedFor(empty, 'LAST_BATCH_NOT_COMMITTED')
      const { centre } = await ready(2)
      await open(centre)
      await expect(open(centre)).rejects.toMatchObject({ code: 'ALREADY_ACTIVE' })
      await expect(harness.golive({ centreSlug: 'nope', confirm: true, dropPending: false })).rejects.toMatchObject({
        code: 'CENTRE_NOT_FOUND',
      })
    }, 120_000)
  })

  describe('opening', () => {
    it('--confirm required: the gate passes and nothing changes', async () => {
      const { centre, batchId } = await ready()
      await expect(open(centre, { confirm: false })).rejects.toMatchObject({ code: 'CONFIRM_REQUIRED' })
      expect(await statusOf(centre)).toBe('prelive')
      expect(
        (await onCentre(centre, (tx) => tx.importBatch.findUniqueOrThrow({ where: { id: batchId } }))).wentLiveAt,
      ).toBeNull()
    }, 120_000)

    it('active, wentLiveAt on every written batch, a Centre audit entry as the import, and nothing holds the centre', async () => {
      const { centre, batchId } = await ready()
      await open(centre)
      expect(await db.centre.findUniqueOrThrow({ where: { id: centre.id } })).toMatchObject({
        status: 'active',
        suspendedAt: null,
      })
      const batch = await onCentre(centre, (tx) => tx.importBatch.findUniqueOrThrow({ where: { id: batchId } }))
      expect(batch.wentLiveAt).toEqual(expect.any(Date))
      const entry = await onCentre(centre, (tx) =>
        tx.auditLogEntry.findFirstOrThrow({
          where: { entityType: 'Centre', entityId: centre.id, newValues: { path: ['status'], equals: 'active' } },
        }),
      )
      expect(entry).toMatchObject({ actorKind: 'import', actorAccountId: null, oldValues: { status: 'prelive' } })
      await expect(harness.verify(batchId)).rejects.toMatchObject({ code: 'ALREADY_LIVE' })
    }, 120_000)

    it('a forward fix: a live centre suspended, a new batch, its gate, and active again', async () => {
      const { centre } = await ready()
      await open(centre)
      await db.centre.update({ where: { id: centre.id }, data: { status: 'suspended', suspendedAt: new Date() } })
      const dir = harness.remember(miniFixture(6))
      changeManifest(dir, { controlTotals: {} })
      const { batchId } = await harness.commitFolder(centre, dir)
      await refusedFor2(centre)
      await harness.verify(batchId)
      await reviewedByAdmin(db, centre.id)
      await open(centre)
      expect(await statusOf(centre)).toBe('active')
    }, 240_000)

    const refusedFor2 = async (centre: FreshCentre) => {
      await expect(open(centre)).rejects.toMatchObject({ code: 'GATE_REFUSED' })
      expect(await statusOf(centre)).toBe('suspended')
    }
  })

  describe('the other one-way door (ADR-0126)', () => {
    it('the gateway going live takes back test money only: what was paid in the old system stays paid', async () => {
      const { centre } = await ready()
      await open(centre)
      const settlement = app.get<Settlement>(SETTLEMENT, { strict: false })
      const settled = () =>
        onCentre(centre, async (tx) => {
          const bookings = await tx.booking.findMany({
            where: { centreId: centre.id, origin: 'imported' },
            select: { id: true },
          })
          return [
            ...(
              await settlement.settledByBooking(
                tx,
                bookings.map(({ id }) => id),
              )
            ).values(),
          ].reduce((sum, minor) => sum + minor, 0)
        })
      const before = await settled()
      expect(before).toBeGreaterThan(0)
      await onCentre(centre, (tx) =>
        tx.centreCompany.upsert({
          where: { centreId: centre.id },
          create: {
            centreId: centre.id,
            legalName: 'Sportcentrum s.r.o.',
            ico: '87654321',
            addressLines: ['Hlavní 1'],
            country: 'CZ',
          },
          update: {},
        }),
      )
      comgateFake.reset()
      const [account] = FAKE_COMGATE_ACCOUNTS
      const admin = getAuthHeader('test-centre-admin')
      const gateway = centreUrl(centre.slug, `/${PAYMENT_GATEWAY_PATH}`)
      await request(app.getHttpServer())
        .put(gateway)
        .set(admin)
        .send({ merchantId: account.merchant, secret: account.secret })
        .expect(200)
      const config = app.get(AppConfigService, { strict: false })
      const { payments } = config
      const allowed = jest.spyOn(config, 'payments', 'get').mockReturnValue({ ...payments, liveAllowed: true })
      await request(app.getHttpServer()).patch(`${gateway}/mode`).set(admin).send({ testMode: false }).expect(200)
      allowed.mockRestore()

      expect(await settled()).toBe(before)
    }, 120_000)
  })

  describe('after golive (design §9)', () => {
    let centre: FreshCentre
    let reportPath: string
    const reminders = () =>
      new BookingRemindersTask(
        app.get(TransactionHost),
        app.get(TenantDb),
        new BookingReminders(),
        app.get(CustomLogger, { strict: false }),
      )
    const students = () =>
      new StudentStatusExpiryTask(app.get(TransactionHost), app.get(TenantDb), app.get(CustomLogger, { strict: false }))

    const afterGoLive = async (): Promise<number[]> => {
      const workbook = new Workbook()
      await workbook.xlsx.readFile(reportPath)
      const rows: number[] = []
      workbook.getWorksheet('Po spuštění')?.eachRow((row, index) => {
        if (index > 1) rows.push(Number((row.values as unknown[])[2]))
      })
      return rows
    }

    /** Those that will go out: a row for a profile with no e-mail ends `no_address` at the worker. */
    const outboxOf = (kind: 'booking_reminder' | 'student_status_expiry') =>
      onCentre(centre, (tx) =>
        tx.notificationOutbox.count({
          where: { centreId: centre.id, kind, recipient: { emailNormalized: { not: null } } },
        }),
      )

    beforeAll(async () => {
      centre = await freshCentre(db)
      keycloakAdminFake.reset()
      const dir = harness.remember(loadableFixture())
      changeManifest(dir, { controlTotals: {} })
      // The fixture dates its bookings shortly before they start, which reads as "told when booked". Half of them predate the move.
      changeRows(dir, 'bookings', (row, index) => ({
        ...row,
        created_at: index % 2 === 0 ? '2029-01-01T10:00' : (row.created_at ?? ''),
      }))
      changeRows(dir, 'customer_groups', (row) =>
        row.id === 'G-STUDENT' ? { ...row, validity_kind: 'document', valid_until_month_day: '' } : row,
      )
      // Ends 15 days on: noticed on the third day. Ends 5 days on: too late for any notice.
      changeRows(dir, 'group_memberships', (row, index) =>
        row.group_id === 'G-STUDENT' ? { ...row, valid_until: index % 2 === 0 ? '2030-04-07' : '2030-03-28' } : row,
      )
      const { batchId } = await harness.commitFolder(centre, dir)
      await reviewedByAdmin(db, centre.id)
      ;({ reportPath } = await harness.verify(batchId))
      await open(centre)
    }, 300_000)

    it('no row in the outbox until the first job, no Keycloak call, no account', async () => {
      expect(await onCentre(centre, (tx) => tx.notificationOutbox.count({ where: { centreId: centre.id } }))).toBe(0)
      expect(keycloakAdminFake.calls).toEqual([])
      const linked = await onCentre(centre, (tx) =>
        tx.customerProfile.count({ where: { centreId: centre.id, userAccountId: { not: null } } }),
      )
      expect(linked).toBe(0)
    })

    it('reminders are the expected set: only future imported bookings, none of history', async () => {
      const task = reminders()
      for (let hour = 0; hour <= 24; hour += 1) await task.run(new Date(CUTOVER.getTime() + hour * HOUR_MS))
      const rows = await onCentre(centre, (tx) =>
        tx.notificationOutbox.findMany({ where: { centreId: centre.id }, select: { kind: true, payload: true } }),
      )
      expect(rows.length).toBeGreaterThan(0)
      expect(new Set(rows.map(({ kind }) => kind))).toEqual(new Set(['booking_reminder']))
      const orders = rows.map(({ payload }) => (payload as { orderId: string }).orderId)
      const history = await onCentre(centre, (tx) =>
        tx.booking.count({ where: { centreId: centre.id, origin: 'imported_history', orderId: { in: orders } } }),
      )
      expect(history).toBe(0)
    }, 120_000)

    it("the report's after-go-live counts equal what then happens", async () => {
      const [firstDay, notices, anonymised, refused, pairs, noEmail] = await afterGoLive()
      // The previous test ran the first day's reminders.
      expect(await outboxOf('booking_reminder')).toBe(firstDay)
      expect(firstDay).toBeGreaterThan(0)

      const task = students()
      for (let day = 0; day < 14; day += 1) await task.run(new Date(CUTOVER.getTime() + day * DAY_MS))
      expect(await outboxOf('student_status_expiry')).toBe(notices)
      expect(notices).toBeGreaterThan(0)

      const liveNoEmail = await onCentre(centre, (tx) =>
        tx.customerProfile.count({
          where: { centreId: centre.id, emailNormalized: null, anonymisedAt: null, mergedIntoId: null },
        }),
      )
      expect(liveNoEmail).toBe(noEmail)
      const [{ pairs: livePairs } = { pairs: -1 }] = await db.$queryRaw<{ pairs: number }[]>`
        SELECT coalesce(sum(n * (n - 1) / 2), 0)::int AS pairs
        FROM (SELECT count(*) AS n FROM customer_profile
              WHERE centre_id = ${centre.id}::uuid AND phone_e164 IS NOT NULL AND anonymised_at IS NULL AND merged_into_id IS NULL
              GROUP BY phone_e164) p`
      expect(livePairs).toBe(pairs)
      const settlement = app.get<Settlement>(SETTLEMENT, { strict: false })
      const owing = await onCentre(centre, async (tx) => {
        const profiles = await tx.customerProfile.findMany({ where: { centreId: centre.id }, select: { id: true } })
        let total = 0
        for (const { id } of profiles) if ((await settlement.owedPastDue(tx, id, CUTOVER)) > 0) total += 1
        return total
      })
      expect(owing).toBe(refused)

      const anonymisedBefore = () =>
        onCentre(centre, (tx) =>
          tx.customerProfile.count({ where: { centreId: centre.id, anonymisedAt: { not: null } } }),
        )
      const before = await anonymisedBefore()
      await anonymiseTaskOf(app).run(CUTOVER)
      expect((await anonymisedBefore()) - before).toBe(anonymised)
    }, 300_000)
  })
})
