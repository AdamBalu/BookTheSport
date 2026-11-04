import { INestApplication } from '@nestjs/common'
import { randomBytes } from 'node:crypto'

import { Prisma } from '../../generated/prisma'
import { CATALOGUE_IDS, seedCatalogue } from '../../prisma/seed/catalogue.seed'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { seedIdentities } from '../../prisma/seed/identities.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { exclusionViolation } from '../../src/common/exceptions/exclusion-violation'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { createTestApp } from '../create-app'
import { asApp, inCentre, OwnerTx, seedTestCentres } from '../utils/centre.utils'
import { constraintAssertions, expectTenantIsolation } from '../utils/constraint.utils'

const JIH = CENTRE_IDS.jih
const SEVER = CENTRE_IDS.sever
const BOOKING_TABLES = [
  'benefit_card_use',
  'benefit_coverage',
  'benefit_provider',
  'booking',
  'booking_cancellation_policy',
  'booking_cancellation_tier',
  'booking_event',
  'booking_participant',
  'booking_watch',
  'centre_settings',
  'checkin_attendance',
  'checkin_kiosk',
  'notification_outbox',
  'sales_order',
  'sales_order_due_part',
  'sales_order_line',
] as const
const SQUASH = CATALOGUE_IDS.activities.squash
const KURT_4 = CATALOGUE_IDS.resources.squashKurt4
const SEVER_COURT = CATALOGUE_IDS.resources.severCourt1
const SEVER_TENNIS = CATALOGUE_IDS.activities.severTennis
const CUSTOMER = PEOPLE_IDS.jihCustomer
const NO_OVERLAP = 'booking_no_overlap'
const IMMUTABLE = 'booking_imported_history_immutable'

/** A fixed hour on a far-future day: no seed ever books there. */
const at = (day: number, hour: number, minute = 0): Date => new Date(Date.UTC(2041, 0, day, hour, minute))

type BookingOverrides = Partial<Prisma.BookingUncheckedCreateInput>

/**
 * Customer-booking design §3: every hand-SQL CHECK, partial unique, the XC-7 exclusion constraint, the imported-history
 * trigger and the append-only grants reject one violating write by name, as the test owner inside `app.centre_id`. The
 * test owner is a superuser (PGlite's, and the dev cluster's under test:e2e:pg), which bypasses even FORCE RLS, so its
 * reads filter `centreId` explicitly; `app.centre_id` is set the way a non-superuser owner (the seed's) needs it. The
 * sixteen tables isolate per centre for `bts_app`. The RLS shape, `(centre_id, id)` and the composite FKs are the tenancy
 * invariants spec's job; the default rules of a new centre are the platform spec's.
 */
describe('Booking constraints (customer-booking)', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let jihPolicyId: string

  const inJih = <T>(fn: (tx: OwnerTx) => Promise<T>): Promise<T> => inCentre(db, JIH, fn)
  /** As bts_platform (BYPASSRLS), the platform console's role. */
  const asPlatform = <T>(fn: (tx: OwnerTx) => Promise<T>): Promise<T> =>
    db.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL ROLE bts_platform`
      return fn(tx)
    })
  const token = (): string => randomBytes(32).toString('base64url')

  beforeAll(async () => {
    app = await createTestApp()
    db = await seedTestCentres(app)
    await seedIdentities(db)
    await seedCatalogue(db)
    jihPolicyId = await inJih(async (tx) => {
      const policy = await tx.cancellationPolicy.findFirstOrThrow({
        where: { centreId: JIH, archivedAt: null },
        select: { id: true },
      })
      return policy.id
    })
  })

  afterAll(async () => {
    await app.close()
  })

  /** An open order of the test customer, the parent of every jih booking below. */
  const order = (tx: OwnerTx) =>
    tx.order.create({ data: { centreId: JIH, customerProfileId: CUSTOMER, currency: 'CZK' }, select: { id: true } })

  /** A confirmed Squash Kurt 4 booking of the test customer from 10:00 to 11:00 on 2 January 2041, overridable. */
  async function booking(tx: OwnerTx, overrides: BookingOverrides = {}) {
    const { id: orderId } = await order(tx)
    return tx.booking.create({
      data: {
        centreId: JIH,
        resourceId: KURT_4,
        activityId: SQUASH,
        orderId,
        bookerProfileId: CUSTOMER,
        cancellationPolicyId: jihPolicyId,
        status: 'confirmed_unpaid',
        source: 'online',
        startsAt: at(2, 10),
        endsAt: at(2, 11),
        payLater: true,
        qrToken: token(),
        ...overrides,
      },
      select: { id: true, orderId: true },
    })
  }

  const { expectRejected, expectUniqueViolation, expectExclusion } = constraintAssertions(() => db, JIH)

  const kioskHash = (): string => randomBytes(32).toString('hex')
  /** A jih staff member's id, the actor of a desk check-in and of a pairing. */
  const jihStaffId = async (tx: OwnerTx): Promise<string> =>
    (await tx.staffMember.findFirstOrThrow({ where: { centreId: JIH }, select: { id: true } })).id
  /** A live kiosk paired at jih. */
  const kiosk = async (tx: OwnerTx, tokenHash = kioskHash()) =>
    tx.checkInKiosk.create({
      data: { centreId: JIH, tokenHash, createdByStaffId: await jihStaffId(tx) },
      select: { id: true },
    })
  /** The next free hour on 9 January 2041, so each attendance's own booking keeps clear of the others. */
  let attendanceHour = 6
  /**
   * An attendance row of the test customer's self person, a desk check-in on 9 January 2041 unless overridden. It is
   * about a booking of its own unless `bookingId` is given: `checkin_attendance_entry` refuses a row with no booking,
   * no entry and no import.
   */
  const attendance = async (tx: OwnerTx, overrides: Partial<Prisma.AttendanceUncheckedCreateInput> = {}) => {
    const person = await tx.person.findFirstOrThrow({
      where: { centreId: JIH, customerProfileId: CUSTOMER, relation: 'self' },
      select: { id: true },
    })
    const hour = attendanceHour++
    const bookingId =
      overrides.bookingId !== undefined
        ? overrides.bookingId
        : (await booking(tx, { startsAt: at(9, hour), endsAt: at(9, hour + 1) })).id
    return tx.attendance.create({
      data: {
        centreId: JIH,
        personId: person.id,
        day: at(9, 0),
        method: 'desk_manual',
        checkedInAt: at(9, 10),
        ...overrides,
        bookingId,
      },
      select: { id: true },
    })
  }

  /** jih's MultiSport row, the provider of the benefit rows below. */
  const multiSport = async (tx: OwnerTx): Promise<string> =>
    (await tx.benefitProvider.findFirstOrThrow({ where: { centreId: JIH, name: 'MultiSport' }, select: { id: true } }))
      .id
  /** A pending use of a new booking on the given day of January, overridable. */
  const benefitUse = async (
    tx: OwnerTx,
    day: number,
    overrides: Partial<Prisma.BenefitCardUseUncheckedCreateInput> = {},
  ) => {
    const { id: bookingId } = await booking(tx, { startsAt: at(day, 10), endsAt: at(day, 11) })
    return tx.benefitCardUse.create({
      data: {
        centreId: JIH,
        bookingId,
        providerId: await multiSport(tx),
        cardsDeclared: 2,
        minutesPerCard: 30,
        ...overrides,
      },
      select: { id: true, bookingId: true },
    })
  }

  describe('CHECK constraints', () => {
    it('benefit_provider_mark: 1 to 3 characters', async () => {
      const provider = (name: string, mark: string) => (tx: OwnerTx) =>
        tx.benefitProvider.create({ data: { centreId: JIH, name, mark } })
      await expectRejected(provider('Bez značky', ''), 'benefit_provider_mark')
      await expectRejected(provider('Dlouhá značka', 'ABCD'), 'benefit_provider_mark')
      await inJih(provider('Značka', 'ABC'))
    })

    it('benefit_coverage_minutes: 1 to 480 minutes per card', async () => {
      const coverage = (activityId: string, minutesPerCard: number) => async (tx: OwnerTx) =>
        tx.benefitCoverage.create({
          data: { centreId: JIH, providerId: await multiSport(tx), activityId, minutesPerCard },
        })
      await expectRejected(coverage(SQUASH, 0), 'benefit_coverage_minutes')
      await expectRejected(coverage(SQUASH, 481), 'benefit_coverage_minutes')
      await inJih(coverage(SQUASH, 480))
    })

    it('benefit_card_use_amounts: nothing negative, the snapshot in range', async () => {
      const amounts = 'benefit_card_use_amounts'
      const confirmed = { coveredMinutes: 30, coveredMinor: 15_000, cardsUsed: 1, confirmedAt: at(20, 10) }
      for (const [day, overrides] of [
        [20, { cardsDeclared: -1 }],
        [20, { minutesPerCard: 0 }],
        [20, { minutesPerCard: 481 }],
        [20, { ...confirmed, cardsUsed: -1 }],
        [20, { ...confirmed, coveredMinutes: -1 }],
        [20, { ...confirmed, coveredMinor: -1 }],
      ] as const)
        await expectRejected((tx) => benefitUse(tx, day, overrides), amounts)
      await inJih((tx) => benefitUse(tx, 20, { ...confirmed, cardsUsed: 0, coveredMinutes: 0, coveredMinor: 0 }))
    })

    it('benefit_card_use_confirmed: the confirmation is all set or all null', async () => {
      const whole = 'benefit_card_use_confirmed'
      const confirmed = { cardsUsed: 1, coveredMinutes: 30, coveredMinor: 15_000, confirmedAt: at(21, 10) }
      for (const missing of ['cardsUsed', 'coveredMinutes', 'coveredMinor', 'confirmedAt'] as const)
        await expectRejected((tx) => benefitUse(tx, 21, { ...confirmed, [missing]: null }), whole)
      await inJih((tx) => benefitUse(tx, 21, confirmed))
    })

    it('booking_window: starts before it ends', async () => {
      await expectRejected((tx) => booking(tx, { startsAt: at(3, 10), endsAt: at(3, 10) }), 'booking_window')
      await expectRejected((tx) => booking(tx, { startsAt: at(3, 11), endsAt: at(3, 10) }), 'booking_window')
    })

    it('booking_hold: a held booking has its expiry', async () => {
      await expectRejected(
        (tx) => booking(tx, { status: 'held', startsAt: at(3, 12), endsAt: at(3, 13) }),
        'booking_hold',
      )
      await inJih((tx) =>
        booking(tx, { status: 'held', holdExpiresAt: at(1, 9), startsAt: at(3, 12), endsAt: at(3, 13) }),
      )
    })

    it('booking_cancellation_tier_shape: the no-show tier has no threshold; others a positive one; fee ranges', async () => {
      const shape = 'booking_cancellation_tier_shape'
      const tier = (data: Partial<Prisma.CancellationTierUncheckedCreateInput>) => (tx: OwnerTx) =>
        tx.cancellationTier.create({
          data: { centreId: JIH, policyId: jihPolicyId, feeKind: 'percent', feeValue: 2500, ...data },
        })
      await expectRejected(tier({ noShow: true, beforeStart: 1, beforeStartUnit: 'hours' }), shape)
      await expectRejected(tier({ noShow: true, beforeStartUnit: 'hours' }), shape)
      await expectRejected(tier({}), shape) // a fee tier without a threshold
      await expectRejected(tier({ beforeStart: 12 }), shape)
      await expectRejected(tier({ beforeStartUnit: 'hours' }), shape)
      await expectRejected(tier({ beforeStart: 0, beforeStartUnit: 'hours' }), shape)
      await expectRejected(tier({ beforeStart: 12, beforeStartUnit: 'hours', feeValue: -1 }), shape)
      await expectRejected(tier({ beforeStart: 12, beforeStartUnit: 'hours', feeValue: 10_001 }), shape)
      await expectRejected(tier({ beforeStart: 12, beforeStartUnit: 'hours', feeKind: 'fixed', feeValue: -1 }), shape)
      await expectRejected(
        tier({ beforeStart: 12, beforeStartUnit: 'hours', feeKind: 'fixed', feeValue: 10_000_001 }),
        shape,
      )
      await inJih(async (tx) => {
        await tier({ beforeStart: 12, beforeStartUnit: 'hours', feeValue: 10_000 })(tx)
        await tier({ beforeStart: 2, beforeStartUnit: 'days', feeKind: 'fixed', feeValue: 10_000_000 })(tx)
        await tier({ beforeStart: 1, beforeStartUnit: 'minutes', feeValue: 0 })(tx)
      })
    })

    it('centre_settings_ranges: hold 5-60, limit 0-20, period 1-365, deposit 0-10 000 000', async () => {
      const ranges = 'centre_settings_ranges'
      const update = (data: Prisma.CentreSettingsUpdateInput) => (tx: OwnerTx) =>
        tx.centreSettings.update({ where: { centreId: JIH }, data })
      for (const data of [
        { holdMinutes: 4 },
        { holdMinutes: 61 },
        { lateCancelLimitCount: -1 },
        { lateCancelLimitCount: 21 },
        { lateCancelPeriodDays: 0 },
        { lateCancelPeriodDays: 366 },
        { lateCancelDepositMinor: -1 },
        { lateCancelDepositMinor: 10_000_001 },
      ]) {
        await expectRejected(update(data), ranges)
      }
      await inJih(async (tx) => {
        await update({ holdMinutes: 60, lateCancelLimitCount: 20, lateCancelPeriodDays: 365 })(tx)
        await update({ holdMinutes: 5, lateCancelLimitCount: 0, lateCancelPeriodDays: 1, lateCancelDepositMinor: 0 })(
          tx,
        )
        await update({ holdMinutes: 15, lateCancelPeriodDays: 90, lateCancelDepositMinor: 10_000_000 })(tx)
        await update({ lateCancelDepositMinor: 0 })(tx)
      })
    })

    it('sales_order_line_amounts: quantity > 0; 0-100 000 000; a discount is negative; VAT 0-10 000 bp', async () => {
      const amounts = 'sales_order_line_amounts'
      const line = (data: Partial<Prisma.OrderLineUncheckedCreateInput>) => async (tx: OwnerTx) => {
        const { id: orderId } = await order(tx)
        return tx.orderLine.create({
          data: {
            centreId: JIH,
            orderId,
            kind: 'court_time',
            quantity: 60,
            unitPriceMinor: 40_000,
            amountMinor: 40_000,
            vatRateBp: 2100,
            ...data,
          },
        })
      }
      for (const data of [
        { quantity: 0 },
        { unitPriceMinor: -1 },
        { amountMinor: -1 },
        { amountMinor: 100_000_001 },
        { kind: 'cancellation_fee' as const, quantity: 1, amountMinor: -100 },
        { kind: 'discount' as const, unitPriceMinor: -100, amountMinor: 100 },
        { vatRateBp: -1 },
        { vatRateBp: 10_001 },
        // A reversal negates a price line, a discount's too (passes design §2.5), within the same bounds; any other price line never is negative.
        { kind: 'reversal' as const, unitPriceMinor: 100_000_001, amountMinor: 100 },
        { kind: 'reversal' as const, unitPriceMinor: -100_000_001, amountMinor: -40_000 },
        { kind: 'court_time' as const, unitPriceMinor: -40_000, amountMinor: -40_000 },
      ]) {
        await expectRejected(line(data), amounts)
      }
      await inJih(async (tx) => {
        await line({ amountMinor: 100_000_000, vatRateBp: 0 })(tx)
        await line({ kind: 'discount', quantity: 1, unitPriceMinor: -5_000, amountMinor: -5_000 })(tx)
        await line({ kind: 'imported', quantity: 1, unitPriceMinor: -5_000, amountMinor: -5_000 })(tx)
        await line({ kind: 'reversal', revision: 1, unitPriceMinor: -40_000, amountMinor: -40_000 })(tx)
        await line({ kind: 'reversal', revision: 1, unitPriceMinor: 0, amountMinor: 0 })(tx)
        await line({ kind: 'reversal', revision: 1, unitPriceMinor: 5_000, amountMinor: 5_000 })(tx)
      })
    })

    it('sales_order_line_revision: a revision is never negative (reception-calendar design §3.2)', async () => {
      const line = (revision: number) => async (tx: OwnerTx) => {
        const { id: orderId } = await order(tx)
        return tx.orderLine.create({
          data: {
            centreId: JIH,
            orderId,
            kind: 'court_time',
            revision,
            quantity: 60,
            unitPriceMinor: 40_000,
            amountMinor: 40_000,
            vatRateBp: 2100,
          },
        })
      }
      await expectRejected(line(-1), 'sales_order_line_revision')
      await inJih(async (tx) => {
        await line(0)(tx)
        await line(3)(tx)
      })
    })

    it('checkin_attendance_actor: a self check-in names its kiosk and no staff; a desk check-in names no kiosk', async () => {
      const actor = 'checkin_attendance_actor'
      await expectRejected((tx) => attendance(tx, { method: 'self_service' }), actor)
      await expectRejected(async (tx) => {
        const { id: kioskId } = await kiosk(tx)
        return attendance(tx, { method: 'self_service', kioskId, staffId: await jihStaffId(tx) })
      }, actor)
      await expectRejected(async (tx) => {
        const { id: kioskId } = await kiosk(tx)
        return attendance(tx, { method: 'desk_scan', kioskId })
      }, actor)
      await inJih(async (tx) => {
        const { id: kioskId } = await kiosk(tx)
        await attendance(tx, { method: 'self_service', kioskId })
        await attendance(tx, { method: 'desk_scan', staffId: await jihStaffId(tx) })
        await attendance(tx, { method: 'desk_manual' }) // seeded history: no staff
      })
    })

    it('checkin_kiosk_token_hash: 64 lower-case hex characters, never the token itself', async () => {
      const hash = 'checkin_kiosk_token_hash'
      await expectRejected(
        (tx) =>
          kiosk(
            tx,
            kioskHash()
              .toUpperCase()
              .replace(/^[0-9]*/, 'A'),
          ),
        hash,
      )
      await expectRejected((tx) => kiosk(tx, kioskHash().slice(1)), hash)
      await expectRejected((tx) => kiosk(tx, randomBytes(32).toString('base64url')), hash)
      await inJih((tx) => kiosk(tx))
    })

    it('centre_settings_self_check_in: never self check-in with the mode off; a new row takes the defaults', async () => {
      const update = (data: Prisma.CentreSettingsUpdateInput) => (tx: OwnerTx) =>
        tx.centreSettings.update({ where: { centreId: JIH }, data })
      await expectRejected(update({ checkInMode: 'off', selfCheckInEnabled: true }), 'centre_settings_self_check_in')
      const defaults = await inJih((tx) =>
        tx.centreSettings.findUniqueOrThrow({
          where: { centreId: JIH },
          select: { checkInMode: true, selfCheckInEnabled: true },
        }),
      )
      expect(defaults).toEqual({ checkInMode: 'when_needed', selfCheckInEnabled: false })
      await inJih(async (tx) => {
        await update({ checkInMode: 'off', selfCheckInEnabled: false })(tx)
        await update({ checkInMode: 'everyone', selfCheckInEnabled: true })(tx)
        await update({ checkInMode: 'when_needed', selfCheckInEnabled: false })(tx)
      })
    })

    it('sales_order_due_part_amount: never negative', async () => {
      const part = (amountMinor: number) => async (tx: OwnerTx) => {
        const { id: orderId } = await order(tx)
        return tx.orderDuePart.create({
          data: { centreId: JIH, orderId, seq: 1, purpose: 'charge', amountMinor, dueAt: at(2, 11) },
        })
      }
      await expectRejected(part(-1), 'sales_order_due_part_amount')
      await inJih(part(0))
    })
  })

  describe('unique and partial unique indexes', () => {
    it('booking_cancellation_policy_one_current: one non-archived policy per centre', async () => {
      const policy = (archivedAt: Date | null) => (tx: OwnerTx) =>
        tx.cancellationPolicy.create({ data: { centreId: JIH, archivedAt } })
      await expectUniqueViolation(policy(null), ['centre_id'], 'booking_cancellation_policy_one_current')
      await inJih(policy(new Date())) // archived versions are unlimited
    })

    it('booking_cancellation_tier_one_no_show: one no-show tier per policy', async () => {
      await expectUniqueViolation(
        (tx) =>
          tx.cancellationTier.create({
            data: { centreId: JIH, policyId: jihPolicyId, feeKind: 'percent', feeValue: 10_000, noShow: true },
          }),
        ['centre_id', 'policy_id'],
        'booking_cancellation_tier_one_no_show',
      )
    })

    it('booking_watch_one_live: one live watch per profile, activity and day; reusable after a soft delete', async () => {
      const watch = (tx: OwnerTx) =>
        tx.bookingWatch.create({
          data: { centreId: JIH, customerProfileId: CUSTOMER, activityId: SQUASH, date: at(9, 0), part: 'evening' },
          select: { id: true },
        })
      const first = await inJih(watch)
      await expectUniqueViolation(
        watch,
        ['centre_id', 'customer_profile_id', 'activity_id', 'date'],
        'booking_watch_one_live',
      )
      await inJih((tx) => tx.bookingWatch.softDelete({ centreId_id: { centreId: JIH, id: first.id } }))
      const second = await inJih(watch)
      expect(second.id).not.toBe(first.id)
      // The soft-delete extension filters reads: only the live watch is visible.
      const live = await inJih((tx) => tx.bookingWatch.findMany({ where: { customerProfileId: CUSTOMER } }))
      expect(live.map((w) => w.id)).toEqual([second.id])
    })

    it('checkin_attendance_one_live: one live row per person, booking and day; a new one after an undo', async () => {
      const { id: bookingId } = await inJih((tx) => booking(tx, { startsAt: at(5, 10), endsAt: at(5, 11) }))
      const write = (tx: OwnerTx) => attendance(tx, { bookingId, day: at(5, 0) })
      const first = await inJih(write)
      await expectUniqueViolation(write, ['centre_id', 'person_id', 'booking_id', 'day'], 'checkin_attendance_one_live')
      await inJih((tx) => tx.attendance.softDelete({ centreId_id: { centreId: JIH, id: first.id } }))
      const second = await inJih(write)
      expect(second.id).not.toBe(first.id)
      // The soft-delete extension filters reads: only the live row is visible.
      const live = await inJih((tx) => tx.attendance.findMany({ where: { centreId: JIH, bookingId } }))
      expect(live.map((row) => row.id)).toEqual([second.id])
      // A row with no booking (here two imported ones) is outside the index.
      await inJih(async (tx) => {
        await attendance(tx, { bookingId: null, method: 'imported', day: at(5, 0) })
        await attendance(tx, { bookingId: null, method: 'imported', day: at(5, 0) })
      })
    })

    it('checkin_kiosk_centre_id_token_hash_key: a token hash is unique per centre', async () => {
      const tokenHash = kioskHash()
      await inJih((tx) => kiosk(tx, tokenHash))
      await expectUniqueViolation(
        (tx) => kiosk(tx, tokenHash),
        ['centre_id', 'token_hash'],
        'checkin_kiosk_centre_id_token_hash_key',
      )
    })

    it('benefit_provider_name: a name is unique per centre, whatever its case; free again when deleted', async () => {
      const provider = (name: string) => (tx: OwnerTx) =>
        tx.benefitProvider.create({ data: { centreId: JIH, name, mark: 'X' } })
      await expectUniqueViolation(provider('multisport'), ['centre_id'], 'benefit_provider_name')
      const { id } = await inJih((tx) =>
        tx.benefitProvider.create({ data: { centreId: JIH, name: 'Benefit Plus', mark: 'BP' }, select: { id: true } }),
      )
      await expectUniqueViolation(provider('BENEFIT PLUS'), ['centre_id'], 'benefit_provider_name')
      await inJih((tx) => tx.benefitProvider.update({ where: { id }, data: { deletedAt: at(1, 0) } }))
      await inJih(provider('Benefit Plus'))
    })

    it('benefit_coverage_centre_id_provider_id_activity_id_key: one row per provider and activity', async () => {
      const row = async (tx: OwnerTx) =>
        tx.benefitCoverage.create({
          data: {
            centreId: JIH,
            providerId: await multiSport(tx),
            activityId: CATALOGUE_IDS.activities.padel,
            minutesPerCard: 15,
          },
        })
      await inJih(row)
      await expectUniqueViolation(
        row,
        ['centre_id', 'provider_id', 'activity_id'],
        'benefit_coverage_centre_id_provider_id_activity_id_key',
      )
    })

    it('benefit_card_use_centre_id_booking_id_key: one use per booking', async () => {
      const { bookingId } = await inJih((tx) => benefitUse(tx, 22))
      await expectUniqueViolation(
        async (tx) =>
          tx.benefitCardUse.create({
            data: {
              centreId: JIH,
              bookingId,
              providerId: await multiSport(tx),
              cardsDeclared: 1,
              minutesPerCard: 30,
            },
          }),
        ['centre_id', 'booking_id'],
        'benefit_card_use_centre_id_booking_id_key',
      )
    })

    it('booking_centre_id_qr_token_key: the QR token is unique per centre (ERD Choice 49)', async () => {
      const qrToken = token()
      await inJih((tx) => booking(tx, { qrToken, startsAt: at(4, 10), endsAt: at(4, 11) }))
      await expectUniqueViolation(
        (tx) => booking(tx, { qrToken, startsAt: at(4, 12), endsAt: at(4, 13) }),
        ['centre_id', 'qr_token'],
        'booking_centre_id_qr_token_key',
      )
    })

    it('centre_settings_reminder_lead: 0-168, default 24', async () => {
      const lead = (reminderLeadHours: number) => (tx: OwnerTx) =>
        tx.centreSettings.update({ where: { centreId: JIH }, data: { reminderLeadHours } })
      await expectRejected(lead(-1), 'centre_settings_reminder_lead')
      await expectRejected(lead(169), 'centre_settings_reminder_lead')
      const stored = await inJih((tx) =>
        tx.centreSettings.findUniqueOrThrow({ where: { centreId: JIH }, select: { reminderLeadHours: true } }),
      )
      expect(stored).toEqual({ reminderLeadHours: 24 })
      await inJih(async (tx) => {
        await lead(0)(tx)
        await lead(168)(tx)
        await lead(24)(tx)
      })
    })

    it('centre_settings_top_up_rule: 0-10 000 000, above 0 while on, first_booking with its start (plan §1)', async () => {
      const rule = (data: Prisma.CentreSettingsUpdateInput) => (tx: OwnerTx) =>
        tx.centreSettings.update({ where: { centreId: JIH }, data })
      const check = 'centre_settings_top_up_rule'
      await expectRejected(rule({ topUpRuleMinor: -1 }), check)
      await expectRejected(rule({ topUpRuleMinor: 10_000_001 }), check)
      await expectRejected(rule({ topUpRuleMode: 'every_booking', topUpRuleMinor: 0 }), check)
      await expectRejected(
        rule({ topUpRuleMode: 'first_booking', topUpRuleMinor: 60_000, topUpRuleSince: null }),
        check,
      )
      const stored = await inJih((tx) =>
        tx.centreSettings.findUniqueOrThrow({
          where: { centreId: JIH },
          select: { topUpRuleMode: true, topUpRuleMinor: true, topUpRuleSince: true },
        }),
      )
      expect(stored).toEqual({ topUpRuleMode: 'off', topUpRuleMinor: 0, topUpRuleSince: null })
      await inJih(async (tx) => {
        await rule({ topUpRuleMode: 'every_booking', topUpRuleMinor: 10_000_000 })(tx)
        await rule({ topUpRuleMode: 'first_booking', topUpRuleMinor: 1, topUpRuleSince: new Date() })(tx)
        await rule({ topUpRuleMode: 'off', topUpRuleMinor: 0, topUpRuleSince: null })(tx)
      })
    })

    it('notification_outbox_outcome: each status has exactly its own fields, attempts never negative', async () => {
      const outcome = 'notification_outbox_outcome'
      let n = 0
      const row = (data: Partial<Prisma.NotificationOutboxUncheckedCreateInput>) => (tx: OwnerTx) =>
        tx.notificationOutbox.create({
          data: {
            centreId: JIH,
            recipientProfileId: CUSTOMER,
            kind: 'booking_confirmed',
            language: 'cs',
            dedupeKey: `booking_confirmed:outcome-spec-${String(++n)}`,
            payload: {},
            sendAfter: at(1, 0),
            ...data,
          },
        })
      const instant = at(1, 1)
      await expectRejected(row({ status: 'sent' }), outcome)
      await expectRejected(row({ status: 'sent', sentAt: instant, outcome: 'stale' }), outcome)
      await expectRejected(row({ status: 'skipped' }), outcome)
      await expectRejected(row({ status: 'skipped', outcome: 'stale', sentAt: instant }), outcome)
      await expectRejected(row({ status: 'failed' }), outcome)
      await expectRejected(row({ status: 'failed', outcome: 'rejected', sentAt: instant }), outcome)
      await expectRejected(row({ status: 'sending' }), outcome)
      await expectRejected(row({ status: 'pending', outcome: 'stale' }), outcome)
      await expectRejected(row({ attempts: -1 }), outcome)
      await inJih(async (tx) => {
        await row({})(tx)
        await row({ status: 'sending', claimedAt: instant, attempts: 1 })(tx)
        await row({ status: 'sent', sentAt: instant, claimedAt: instant, attempts: 1 })(tx)
        await row({ status: 'skipped', outcome: 'no_address' })(tx)
        await row({ status: 'failed', outcome: 'retries_exhausted', attempts: 5 })(tx)
      })
    })

    it('notification_outbox_centre_id_dedupe_key_key: one row per dedupe key and centre', async () => {
      const row = (tx: OwnerTx) =>
        tx.notificationOutbox.create({
          data: {
            centreId: JIH,
            recipientProfileId: CUSTOMER,
            kind: 'booking_confirmed',
            language: 'cs',
            dedupeKey: 'booking_confirmed:constraints-spec',
            payload: {},
            sendAfter: at(1, 0),
          },
        })
      await inJih(row)
      await expectUniqueViolation(row, ['centre_id', 'dedupe_key'], 'notification_outbox_centre_id_dedupe_key_key')
    })
  })

  describe(`exclusion constraint ${NO_OVERLAP} (XC-7)`, () => {
    beforeAll(async () => {
      await inJih((tx) => booking(tx, { startsAt: at(10, 10), endsAt: at(10, 11) }))
    })

    it('refuses an active booking overlapping another on the same resource, as P2039 / 23P01 naming the constraint', async () => {
      for (const [startsAt, endsAt] of [
        [at(10, 10), at(10, 11)], // equal
        [at(10, 10, 30), at(10, 11, 30)], // overlapping, not equal
        [at(10, 9), at(10, 12)], // around
        [at(10, 10, 15), at(10, 10, 45)], // inside
      ] as const) {
        for (const status of [
          'held',
          'confirmed_unpaid',
          'confirmed_paid',
          'checked_in',
          'completed',
          'no_show',
        ] as const) {
          const holdExpiresAt = status === 'held' ? at(1, 9) : null
          await expectExclusion((tx) => booking(tx, { status, holdExpiresAt, startsAt, endsAt }), NO_OVERLAP)
        }
      }
    })

    it('reports the shape services map by model: P2039 with SQLSTATE 23P01 in the driver adapter cause', async () => {
      const error = await inJih((tx) => booking(tx, { startsAt: at(10, 10), endsAt: at(10, 11) })).catch(
        (err: unknown) => err,
      )
      expect(error).toBeInstanceOf(Prisma.PrismaClientKnownRequestError)
      const known = error as Prisma.PrismaClientKnownRequestError
      const cause = (known.meta?.driverAdapterError as { cause?: { originalCode?: unknown } } | undefined)?.cause
      expect({ code: known.code, sqlState: cause?.originalCode, constraint: exclusionViolation(error) }).toEqual({
        code: 'P2039',
        sqlState: '23P01',
        constraint: NO_OVERLAP,
      })
    })

    it('accepts touching windows, another resource, and rows outside "active": cancelled, expired, history, deleted', async () => {
      await inJih(async (tx) => {
        await booking(tx, { startsAt: at(10, 9), endsAt: at(10, 10) }) // ends where the other starts: [)
        await booking(tx, { startsAt: at(10, 11), endsAt: at(10, 12) })
        await booking(tx, { resourceId: CATALOGUE_IDS.resources.hriste, startsAt: at(10, 10), endsAt: at(10, 11) })
        await booking(tx, { status: 'cancelled', startsAt: at(10, 10), endsAt: at(10, 11) })
        await booking(tx, { status: 'expired', startsAt: at(10, 10), endsAt: at(10, 11) })
        await booking(tx, { origin: 'imported_history', status: 'completed', startsAt: at(10, 10), endsAt: at(10, 11) })
        await booking(tx, { deletedAt: new Date(), startsAt: at(10, 10), endsAt: at(10, 11) })
      })
    })

    it('blocks a stale hold too (now() cannot be in the predicate): insert paths expire it first', async () => {
      const stale = await inJih((tx) =>
        booking(tx, { status: 'held', holdExpiresAt: at(1, 0), startsAt: at(11, 10), endsAt: at(11, 11) }),
      )
      await expectExclusion((tx) => booking(tx, { startsAt: at(11, 10), endsAt: at(11, 11) }), NO_OVERLAP)
      await inJih(async (tx) => {
        await tx.booking.update({ where: { id: stale.id }, data: { status: 'expired' } })
        await booking(tx, { startsAt: at(11, 10), endsAt: at(11, 11) })
      })
    })

    it('reactivating a cancelled booking over a live one is refused as well', async () => {
      const cancelled = await inJih((tx) =>
        booking(tx, { status: 'cancelled', startsAt: at(10, 10), endsAt: at(10, 11) }),
      )
      await expectExclusion(
        (tx) => tx.booking.update({ where: { id: cancelled.id }, data: { status: 'confirmed_unpaid' } }),
        NO_OVERLAP,
      )
    })
  })

  describe(`trigger ${IMMUTABLE} (ADR-0007)`, () => {
    let historyId: string

    beforeAll(async () => {
      const history = await inJih((tx) =>
        booking(tx, { origin: 'imported_history', status: 'completed', startsAt: at(12, 10), endsAt: at(12, 11) }),
      )
      historyId = history.id
    })

    const change = (tx: OwnerTx) => tx.booking.update({ where: { id: historyId }, data: { payLater: false } })
    const remove = (tx: OwnerTx) => tx.$executeRaw`DELETE FROM booking WHERE id = ${historyId}::uuid`

    it('refuses to update or delete an imported history booking, as the owner and as bts_app', async () => {
      await expect(inJih(change)).rejects.toThrow(IMMUTABLE)
      await expect(inJih(remove)).rejects.toThrow(IMMUTABLE)
      await expect(asApp(db, JIH, change)).rejects.toThrow(IMMUTABLE)
    })

    it('bts_app cannot open it with the restore setting; only bts_platform restoring can (platform design §14)', async () => {
      const restoring = async (tx: OwnerTx) => {
        await tx.$executeRaw`SELECT set_config('app.platform_restore', 'on', true)`
        return change(tx)
      }
      await expect(asApp(db, JIH, restoring)).rejects.toThrow(IMMUTABLE)
      await expect(asPlatform(change)).rejects.toThrow(IMMUTABLE) // the platform role without the restore setting
      const restored = await asPlatform(restoring)
      expect(restored.payLater).toBe(false)
    })

    it('refuses to turn a native booking into imported history, as the owner and as bts_app; the restore can', async () => {
      const native = await inJih((tx) => booking(tx, { startsAt: at(12, 14), endsAt: at(12, 15) }))
      const toHistory = (tx: OwnerTx) =>
        tx.booking.update({ where: { id: native.id }, data: { origin: 'imported_history', status: 'completed' } })
      await expect(inJih(toHistory)).rejects.toThrow(`${IMMUTABLE}: a booking cannot become imported history`)
      await expect(asApp(db, JIH, toHistory)).rejects.toThrow(`${IMMUTABLE}: a booking cannot become imported history`)
      await expect(asPlatform(toHistory)).rejects.toThrow(IMMUTABLE) // the platform role without the restore setting
      const restored = await asPlatform(async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.platform_restore', 'on', true)`
        return toHistory(tx)
      })
      expect({ origin: restored.origin, status: restored.status }).toEqual({
        origin: 'imported_history',
        status: 'completed',
      })
    })

    it('resolves names from pg_catalog first: the function pins its search_path', async () => {
      const [fn] = await db.$queryRaw<{ config: string[] | null }[]>`
        SELECT proconfig AS config FROM pg_proc WHERE proname = 'booking_imported_history_guard'`
      expect(fn).toEqual({ config: ['search_path=pg_catalog, public'] })
    })

    it('leaves native bookings changeable', async () => {
      const native = await inJih((tx) => booking(tx, { startsAt: at(12, 12), endsAt: at(12, 13) }))
      const updated = await inJih((tx) =>
        tx.booking.update({ where: { id: native.id }, data: { status: 'cancelled', version: { increment: 1 } } }),
      )
      expect({ status: updated.status, version: updated.version }).toEqual({ status: 'cancelled', version: 1 })
    })
  })

  describe('grants and tenancy', () => {
    it('booking_event is append-only for bts_app: INSERT yes, UPDATE and DELETE denied', async () => {
      const { id: bookingId } = await inJih((tx) => booking(tx, { startsAt: at(13, 10), endsAt: at(13, 11) }))
      const event = await asApp(db, JIH, (tx) =>
        tx.bookingEvent.create({
          data: { centreId: JIH, bookingId, kind: 'created', toStatus: 'confirmed_unpaid', actorKind: 'customer' },
          select: { id: true },
        }),
      )
      await expect(
        asApp(db, JIH, (tx) => tx.bookingEvent.update({ where: { id: event.id }, data: { limitStrike: true } })),
      ).rejects.toThrow('permission denied for table booking_event')
      await expect(
        asApp(db, JIH, (tx) => tx.$executeRaw`DELETE FROM booking_event WHERE id = ${event.id}`),
      ).rejects.toThrow('permission denied for table booking_event')
    })

    it('booking_event is append-only for bts_platform too: UPDATE denied, DELETE kept for the restore', async () => {
      const { id: bookingId } = await inJih((tx) => booking(tx, { startsAt: at(13, 12), endsAt: at(13, 13) }))
      const event = await inJih((tx) =>
        tx.bookingEvent.create({
          data: { centreId: JIH, bookingId, kind: 'created', toStatus: 'confirmed_unpaid', actorKind: 'customer' },
          select: { id: true },
        }),
      )
      await expect(
        asPlatform((tx) => tx.bookingEvent.update({ where: { id: event.id }, data: { limitStrike: true } })),
      ).rejects.toThrow('permission denied for table booking_event')
      expect(await asPlatform((tx) => tx.$executeRaw`DELETE FROM booking_event WHERE id = ${event.id}`)).toBe(1)
    })

    it('every new table isolates per centre for bts_app: nothing without a centre, only its own rows with one', async () => {
      await inJih(async (tx) => {
        const created = await booking(tx, { startsAt: at(14, 10), endsAt: at(14, 11) })
        const self = await tx.person.findFirstOrThrow({ where: { customerProfileId: CUSTOMER }, select: { id: true } })
        await tx.bookingParticipant.create({ data: { centreId: JIH, bookingId: created.id, personId: self.id } })
        await tx.bookingEvent.create({
          data: { centreId: JIH, bookingId: created.id, kind: 'created', actorKind: 'customer' },
        })
        await tx.orderLine.create({
          data: {
            centreId: JIH,
            orderId: created.orderId,
            bookingId: created.id,
            kind: 'court_time',
            quantity: 60,
            unitPriceMinor: 40_000,
            amountMinor: 40_000,
            vatRateBp: 2100,
          },
        })
        await tx.orderDuePart.create({
          data: {
            centreId: JIH,
            orderId: created.orderId,
            seq: 1,
            purpose: 'charge',
            amountMinor: 40_000,
            dueAt: at(14, 11),
          },
        })
        const providerId = await multiSport(tx)
        await tx.benefitCoverage.upsert({
          where: { centreId_providerId_activityId: { centreId: JIH, providerId, activityId: SQUASH } },
          create: { centreId: JIH, providerId, activityId: SQUASH, minutesPerCard: 30 },
          update: {},
        })
        await tx.benefitCardUse.create({
          data: { centreId: JIH, bookingId: created.id, providerId, cardsDeclared: 2, minutesPerCard: 30 },
        })
      })
      // A sever row in every table, so "only its own" is a real check.
      await inCentre(db, SEVER, async (tx) => {
        // An explicit centre: the test owner is a superuser, and a superuser bypasses even FORCE row level security.
        const where = { centreId: SEVER }
        const severProfile = await tx.customerProfile.findFirstOrThrow({ where, select: { id: true } })
        const policy = await tx.cancellationPolicy.findFirstOrThrow({ where, select: { id: true } })
        const { id: orderId } = await tx.order.create({
          data: { centreId: SEVER, customerProfileId: severProfile.id, currency: 'EUR' },
          select: { id: true },
        })
        const severBooking = await tx.booking.create({
          data: {
            centreId: SEVER,
            resourceId: SEVER_COURT,
            activityId: SEVER_TENNIS,
            orderId,
            bookerProfileId: severProfile.id,
            cancellationPolicyId: policy.id,
            status: 'confirmed_unpaid',
            source: 'online',
            startsAt: at(14, 10),
            endsAt: at(14, 11),
            qrToken: token(),
          },
          select: { id: true },
        })
        const { id: providerId } = await tx.benefitProvider.findFirstOrThrow({ where, select: { id: true } })
        await tx.benefitCoverage.create({
          data: { centreId: SEVER, providerId, activityId: SEVER_TENNIS, minutesPerCard: 30 },
        })
        await tx.benefitCardUse.create({
          data: { centreId: SEVER, bookingId: severBooking.id, providerId, cardsDeclared: 1, minutesPerCard: 30 },
        })
        const staff = await tx.staffMember.findFirstOrThrow({ where, select: { id: true } })
        const person = await tx.person.findFirstOrThrow({
          where: { ...where, customerProfileId: severProfile.id },
          select: { id: true },
        })
        await tx.checkInKiosk.create({ data: { centreId: SEVER, tokenHash: kioskHash(), createdByStaffId: staff.id } })
        await tx.attendance.create({
          data: {
            centreId: SEVER,
            personId: person.id,
            bookingId: severBooking.id,
            day: at(14, 0),
            method: 'desk_manual',
            checkedInAt: at(14, 10),
          },
        })
      })
      await expectTenantIsolation(db, JIH, BOOKING_TABLES)
    })
  })

  describe('seed', () => {
    it('is idempotent: a second identities run writes the same profiles, people and consents', async () => {
      const counts = () =>
        inJih(async (tx) => ({
          profiles: await tx.customerProfile.count({ where: { centreId: JIH } }),
          people: await tx.person.count({ where: { centreId: JIH } }),
          consents: await tx.consentRecord.count({ where: { centreId: JIH } }),
          accounts: await tx.userAccount.count(),
        }))
      const before = await counts()
      await seedIdentities(db)
      expect(await counts()).toEqual(before)
      const booking = await inJih((tx) =>
        tx.customerProfile.findMany({
          where: {
            id: {
              in: [
                PEOPLE_IDS.jihTrusted,
                PEOPLE_IDS.jihLimited,
                PEOPLE_IDS.jihDebt,
                PEOPLE_IDS.jihWatch,
                PEOPLE_IDS.martinKratky,
              ],
            },
          },
          orderBy: { id: 'asc' },
          select: {
            id: true,
            emailNormalized: true,
            userAccountId: true,
            people: { select: { firstName: true, lastName: true, relation: true } },
          },
        }),
      )
      expect(booking.map((p) => [p.emailNormalized, p.userAccountId !== null, p.people])).toEqual([
        ['test-customer-trusted@example.com', true, [{ firstName: 'Jana', lastName: 'Dvořáková', relation: 'self' }]],
        ['test-customer-limited@example.com', true, [{ firstName: 'Tomáš', lastName: 'Pokorný', relation: 'self' }]],
        ['test-customer-debt@example.com', true, [{ firstName: 'Petr', lastName: 'Dlužník', relation: 'self' }]],
        ['test-customer-watch@example.com', true, [{ firstName: 'Lucie', lastName: 'Malá', relation: 'self' }]],
        [null, false, [{ firstName: 'Martin', lastName: 'Krátký', relation: 'self' }]],
      ])
    })
  })
})
