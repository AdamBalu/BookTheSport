import { INestApplication } from '@nestjs/common'
import { randomUUID } from 'node:crypto'
import request from 'supertest'

import { BookingOrigin, BookingStatus, RefundStatus } from '../../generated/prisma'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { seedIdentities } from '../../prisma/seed/identities.seed'
import { seedSite } from '../../prisma/seed/site.seed'
import { AUDIT_LOG_TAG } from '../../src/audit/log/audit-log.controller'
import { CENTRE_CONTEXT_TAG } from '../../src/centre/config'
import { CENTRES_PATH, MODULES_PATH } from '../../src/platform/centres/config'
import { ModuleLiveReader } from '../../src/platform/centres/module-live.reader'
import { PLATFORM_TAG } from '../../src/platform/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { postLedger } from '../../src/sales/ledger/posting'
import { CentreModuleColumns, CentreModuleEnum } from '../../src/tenancy/centre-modules'
import { createTestApp } from '../create-app'
import { keycloakAdminFake } from '../mocks/keycloak-admin.mock'
import { getAuthHeader, platformAdminToken, platformHost } from '../utils/auth.utils'
import { ownerBooking } from '../utils/booking.utils'
import {
  centreUrl,
  inCentre,
  OwnerTx,
  seedTestCentres,
  setCentreModules,
  TEST_BASE_DOMAIN,
} from '../utils/centre.utils'
import { freezeDate } from '../utils/clock.utils'
import { postFixtureDebt } from '../utils/ledger.utils'

const CENTRES = `/${PLATFORM_TAG}/${CENTRES_PATH}`
const modulesUrl = (id: string) => `${CENTRES}/${id}/${MODULES_PATH}`
const moduleUrl = (id: string, module: string) => `${modulesUrl(id)}/${module}`

const CANARY_FIRST = 'Kanárek'
const CANARY_LAST = 'Kanárkovský'
const CANARY_EMAIL = 'kanarek@centre-modules.test'

const HOUR = 3_600_000
const DAY = 24 * HOUR
const SYSTEM = { kind: 'system' as const, staffId: null }

const inHours = (hours: number) => new Date(Date.now() + hours * HOUR)
/** A `@db.Date` value of a centre-local date. */
const dateOf = (local: string) => new Date(`${local}T00:00:00.000Z`)

/** The row an all-on centre answers, overridable; its `live` is the default policy's refund to credit on Kredit. */
const row = (module: string, overrides: Record<string, unknown> = {}) => ({
  module,
  enabled: true,
  blockedBy: [],
  blockReason: null,
  live: [],
  ...overrides,
})

const ALL_ON_ROWS = [
  row('reservations', { blockedBy: ['benefitCards'], blockReason: 'needed_by' }),
  row('passes'),
  row('vouchers'),
  row('credit', { live: [{ kind: 'refund_to_credit', count: null }] }),
  row('onlinePayments'),
  row('studentStatus'),
  row('benefitCards'),
  row('checkIn', { blockedBy: ['benefitCards'], blockReason: 'needed_by' }),
]

interface Scratch {
  id: string
  slug: string
  profileId: string
  activityId: string
  resourceId: string
  providerId: string
}

describe('Centre modules in the platform console', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let n = 0

  beforeAll(async () => {
    app = await createTestApp()
    db = await seedTestCentres(app)
    await seedIdentities(db)
    await seedSite(db)
  })

  beforeEach(() => {
    keycloakAdminFake.reset()
  })

  afterEach(() => {
    jest.useRealTimers()
    jest.restoreAllMocks()
  })

  afterAll(async () => {
    await app.close()
  })

  const api = () => request(app.getHttpServer())
  const asPlatform = () => ({ Host: platformHost, ...platformAdminToken() })
  const getModules = (id: string) => api().get(modulesUrl(id)).set(asPlatform())
  const put = (id: string, module: string, enabled: boolean) =>
    api().put(moduleUrl(id, module)).set(asPlatform()).send({ enabled })

  /** A new centre through the route, so it has what a real one has; one customer, a court and nothing else. */
  const scratch = async (): Promise<Scratch> => {
    const slug = `moduly-${String(++n)}`
    const created = await api()
      .post(CENTRES)
      .set(asPlatform())
      .send({
        name: `Moduly ${String(n)}`,
        slug,
        customDomain: null,
        addressStreet: 'Testovací 1',
        addressPostalCode: '602 00',
        addressCity: 'Brno',
        firstAdminEmail: `spravce-${String(n)}@moduly.test`,
        currency: 'CZK',
        defaultLanguage: 'cs',
        timezone: 'Europe/Prague',
      })
    expect(created.status).toBe(201)
    const id = created.body.id as string
    return inCentre(db, id, async (tx) => {
      const profile = await tx.customerProfile.create({
        data: {
          centreId: id,
          language: 'cs',
          emailNormalized: CANARY_EMAIL,
          people: { create: { firstName: CANARY_FIRST, lastName: CANARY_LAST } },
        },
        select: { id: true },
      })
      const activity = await tx.activity.create({
        data: {
          centreId: id,
          name: 'Kurt',
          sortOrder: 1,
          slotMinutes: 60,
          minMinutes: 60,
          maxMinutes: 120,
          offeredMinutes: [60],
          horizonDays: 14,
        },
      })
      const resource = await tx.resource.create({ data: { centreId: id, name: 'Kurt 1', sortOrder: 1, indoor: true } })
      const provider = await tx.benefitProvider.findFirstOrThrow({ where: { centreId: id } })
      return {
        id,
        slug,
        profileId: profile.id,
        activityId: activity.id,
        resourceId: resource.id,
        providerId: provider.id,
      }
    })
  }

  const on = <T>(centre: Scratch, fn: (tx: OwnerTx) => Promise<T>) => inCentre(db, centre.id, fn)

  let slot = 0
  /** A booking of its own hour, starting `hours` from now; hours only ever differ, so no two overlap on the court. */
  const booking = (
    centre: Scratch,
    tx: OwnerTx,
    status: BookingStatus,
    hours: number,
    extra: { origin?: BookingOrigin; holdExpiresAt?: Date } = {},
  ) => {
    const startsAt = new Date(inHours(hours).getTime() + ++slot * 7_200_000 * (hours < 0 ? -1 : 1))
    return ownerBooking(tx, {
      centreId: centre.id,
      profileId: centre.profileId,
      activityId: centre.activityId,
      resourceId: centre.resourceId,
      startsAt,
      endsAt: new Date(startsAt.getTime() + HOUR),
      status,
      ...extra,
    })
  }

  const policyToOriginal = (centre: Scratch) =>
    on(centre, (tx) =>
      tx.cancellationPolicy.updateMany({ where: { centreId: centre.id }, data: { refundTarget: 'original_method' } }),
    )

  /** Switching off answers 409 with exactly these items. */
  const expectRefused = async (centre: Scratch, module: string, details: string[]) => {
    const res = await put(centre.id, module, false)
    expect(res.status).toBe(409)
    expect(res.body.code).toBe('MODULE_LIVE')
    expect(res.body.details).toEqual(details)
    expect(res.body.message).toBe('This module still has something live at this centre.')
  }

  const expectSwitchedOff = async (centre: Scratch, module: string) => {
    const res = await put(centre.id, module, false)
    expect(res.status).toBe(200)
    const answered = (res.body.modules as { module: string; enabled: boolean }[]).find((m) => m.module === module)
    expect(answered?.enabled).toBe(false)
  }

  /** What Rezervace off needs first: Benefit cards, by rule 2. */
  const benefitOff = (centre: Scratch) => setCentreModules(app, db, centre.id, { moduleBenefitCards: false })

  const product = async (centre: Scratch, tx: OwnerTx, kind: 'pass' | 'membership' | 'gift_voucher') => {
    const grantsGroupId =
      kind === 'membership'
        ? (await tx.customerGroup.findFirstOrThrow({ where: { centreId: centre.id }, select: { id: true } })).id
        : null
    return tx.product.create({
      data: {
        centreId: centre.id,
        updatedBy: 'seed',
        priceMinor: 100_000,
        vatRateBp: 2100,
        kind,
        name: kind,
        ...(kind === 'pass' ? { validityMonths: 6 } : {}),
        ...(grantsGroupId === null ? {} : { periodMonths: 12, grantsGroupId }),
        ...(kind === 'gift_voucher' ? { voucherValueMinor: 100_000, vatRateBp: 0 } : {}),
      },
    })
  }

  const pass = async (
    centre: Scratch,
    tx: OwnerTx,
    input: { validFrom?: Date; validUntil?: Date | null; voidedAt?: Date; granted?: number; used?: number } = {},
  ) => {
    const { id: productId } = await product(centre, tx, 'pass')
    const created = await tx.pass.create({
      data: {
        centreId: centre.id,
        productId,
        holderProfileId: centre.profileId,
        validFrom: input.validFrom ?? new Date('2026-01-01'),
        validUntil: input.validUntil === undefined ? new Date('2099-12-31') : input.validUntil,
        ...(input.voidedAt ? { voidedAt: input.voidedAt } : {}),
      },
    })
    const allowance = await tx.passAllowance.create({
      data: {
        centreId: centre.id,
        passId: created.id,
        activityId: centre.activityId,
        usesGranted: input.granted ?? 5,
        minutesPerUse: 60,
        valuePerUseMinor: 0,
      },
    })
    if (input.used) {
      await tx.passUse.create({
        data: {
          centreId: centre.id,
          allowanceId: allowance.id,
          actorKind: 'system',
          kind: 'desk_visit',
          delta: -input.used,
        },
      })
    }
    return { passId: created.id, allowanceId: allowance.id }
  }

  const membership = async (centre: Scratch, tx: OwnerTx, endsOn: Date, voidedAt?: Date) => {
    const { id: productId } = await product(centre, tx, 'membership')
    await tx.membership.create({
      data: {
        centreId: centre.id,
        productId,
        customerProfileId: centre.profileId,
        startsOn: new Date('2026-01-01'),
        endsOn,
        ...(voidedAt ? { voidedAt } : {}),
      },
    })
  }

  /** A voucher holding `issued - spent`: a balance is what its account's entries owe it. */
  const voucher = async (
    centre: Scratch,
    tx: OwnerTx,
    input: { issued: number; spent?: number; validUntil?: Date; voidedAt?: Date },
  ) => {
    const { id: productId } = await product(centre, tx, 'gift_voucher')
    const { id: voucherId } = await tx.giftVoucher.create({
      data: {
        centreId: centre.id,
        productId,
        faceValueMinor: input.issued,
        currency: 'CZK',
        ...(input.validUntil ? { validUntil: input.validUntil } : {}),
        ...(input.voidedAt ? { voidedAt: input.voidedAt } : {}),
      },
    })
    const moves = [
      { kind: 'voucher_issue' as const, voucherMinor: -input.issued },
      ...(input.spent ? [{ kind: 'voucher_redeem' as const, voucherMinor: input.spent }] : []),
    ]
    for (const { kind, voucherMinor } of moves) {
      await postLedger(tx, {
        kind,
        actor: SYSTEM,
        occurredAt: new Date(),
        entries: [
          { account: { kind: 'gift_voucher', voucherId }, amountMinor: voucherMinor },
          { account: { kind: 'system', system: 'cash' }, amountMinor: -voucherMinor },
        ],
      })
    }
    return voucherId
  }

  /** A customer credit account holding `topUp - spent`. Entries on it are negative while it holds money. */
  const credit = async (centre: Scratch, tx: OwnerTx, topUp: number, spent = 0) => {
    const account = { kind: 'customer_credit' as const, profileId: centre.profileId }
    await postLedger(tx, {
      kind: 'credit_top_up',
      actor: SYSTEM,
      occurredAt: new Date(),
      entries: [
        { account, amountMinor: -topUp },
        { account: { kind: 'system', system: 'cash' }, amountMinor: topUp },
      ],
    })
    if (spent > 0) {
      await postLedger(tx, {
        kind: 'credit_payout',
        actor: SYSTEM,
        occurredAt: new Date(),
        entries: [
          { account, amountMinor: spent },
          { account: { kind: 'system', system: 'cash' }, amountMinor: -spent },
        ],
      })
    }
  }

  /** A booking that has started and not ended: too late to cancel, not yet history. */
  const running = (centre: Scratch, tx: OwnerTx) =>
    ownerBooking(tx, {
      centreId: centre.id,
      profileId: centre.profileId,
      activityId: centre.activityId,
      resourceId: centre.resourceId,
      startsAt: new Date(Date.now() - 10 * 60_000),
      endsAt: new Date(Date.now() + 50 * 60_000),
      status: 'confirmed_paid',
    })

  /** A new policy version refunding the way the money came; a booking already made keeps the one it was made under. */
  const supersedePolicy = (centre: Scratch) =>
    on(centre, async (tx) => {
      const current = await tx.cancellationPolicy.findFirstOrThrow({ where: { centreId: centre.id, archivedAt: null } })
      await tx.cancellationPolicy.update({ where: { id: current.id }, data: { archivedAt: new Date() } })
      await tx.cancellationPolicy.create({
        data: { centreId: centre.id, supersedesId: current.id, refundTarget: 'original_method' },
      })
    })

  interface Held {
    bookingId: string
    orderId: string
  }

  /** Money settled on a booking by this tender, with its due part; `refunded` of it has gone back. */
  const moneyOn = async (
    centre: Scratch,
    tx: OwnerTx,
    { bookingId, orderId }: Held,
    tender: 'credit' | 'voucher' | 'cash',
    input: { voucherId?: string; refunded?: number } = {},
  ) => {
    const amountMinor = 1000
    const part = await tx.orderDuePart.create({
      data: { centreId: centre.id, orderId, seq: 1, purpose: 'charge', amountMinor, dueAt: new Date() },
    })
    const payment = await tx.payment.create({
      data: {
        centreId: centre.id,
        customerProfileId: centre.profileId,
        tender,
        status: 'paid',
        amountMinor,
        currency: 'CZK',
        paidAt: new Date(),
        ...(input.voucherId ? { giftVoucherId: input.voucherId } : {}),
      },
    })
    await tx.paymentPart.create({
      data: { centreId: centre.id, paymentId: payment.id, orderId, orderDuePartId: part.id, bookingId, amountMinor },
    })
    if (!input.refunded) return
    const posted = await postLedger(tx, {
      kind: 'refund',
      actor: SYSTEM,
      occurredAt: new Date(),
      entries: [
        { account: { kind: 'order', orderId }, amountMinor: input.refunded, orderDuePartId: part.id, bookingId },
        { account: { kind: 'system', system: 'cash' }, amountMinor: -input.refunded },
      ],
    })
    await tx.refund.create({
      data: {
        centreId: centre.id,
        orderId,
        bookingId,
        paymentId: payment.id,
        ledgerTransactionId: posted?.transactionId ?? '',
        actorKind: 'system',
        target: 'credit',
        status: 'accepted',
        reason: 'other',
        amountMinor: input.refunded,
      },
    })
  }

  /** Money the old system took for a booking: no `Payment` backs it (data-migration design §7.4). */
  const importedMoneyOn = async (centre: Scratch, tx: OwnerTx, { bookingId, orderId }: Held) => {
    const part = await tx.orderDuePart.create({
      data: { centreId: centre.id, orderId, seq: 1, purpose: 'charge', amountMinor: 1000, dueAt: new Date() },
    })
    await postLedger(tx, {
      kind: 'imported_settlement',
      actor: { kind: 'import', staffId: null },
      occurredAt: new Date(),
      entries: [
        { account: { kind: 'order', orderId }, amountMinor: -1000, orderDuePartId: part.id, bookingId },
        { account: { kind: 'system', system: 'migration_equity' }, amountMinor: 1000 },
      ],
    })
  }

  /** A use of a pass drawn for a booking, as a checkout writes it. */
  const useOn = (centre: Scratch, tx: OwnerTx, allowanceId: string, bookingId: string) =>
    tx.passUse.create({
      data: { centreId: centre.id, allowanceId, bookingId, actorKind: 'system', kind: 'booking', delta: -1 },
    })

  /** A gateway payment on an order selling this: what `POST /me/product-orders` or a top-up has written. */
  const unfinished = async (
    centre: Scratch,
    tx: OwnerTx,
    sells: 'pass' | 'membership' | 'gift_voucher' | 'credit_top_up',
    input: { status?: 'pending' | 'paid' } = {},
  ) => {
    const account = await tx.paymentGatewayAccount.create({
      data: {
        centreId: centre.id,
        provider: 'comgate',
        merchantId: `merchant-${randomUUID()}`,
        secretCiphertext: Buffer.from('not-a-secret'),
        keyRef: 'centre-modules-key',
        archivedAt: new Date(),
      },
    })
    const order = await tx.order.create({
      data: { centreId: centre.id, customerProfileId: centre.profileId, currency: 'CZK' },
    })
    const part = await tx.orderDuePart.create({
      data: { centreId: centre.id, orderId: order.id, seq: 1, purpose: 'charge', amountMinor: 100, dueAt: new Date() },
    })
    const line =
      sells === 'credit_top_up'
        ? { kind: 'credit_top_up' as const }
        : { kind: 'product' as const, productId: (await product(centre, tx, sells)).id }
    await tx.orderLine.create({
      data: {
        ...line,
        centreId: centre.id,
        orderId: order.id,
        quantity: 1,
        unitPriceMinor: 100,
        amountMinor: 100,
        vatRateBp: 0,
      },
    })
    const payment = await tx.payment.create({
      data: {
        centreId: centre.id,
        customerProfileId: centre.profileId,
        gatewayAccountId: account.id,
        provider: 'comgate',
        tender: 'gateway',
        status: input.status ?? 'pending',
        amountMinor: 100,
        currency: 'CZK',
        ...(input.status === 'paid' ? { paidAt: new Date() } : {}),
      },
    })
    await tx.paymentPart.create({
      data: {
        centreId: centre.id,
        paymentId: payment.id,
        orderId: order.id,
        orderDuePartId: part.id,
        amountMinor: 100,
      },
    })
  }

  const gatewayPayment = async (
    centre: Scratch,
    tx: OwnerTx,
    input: { status?: 'pending' | 'created' | 'failed'; createdAt?: Date } = {},
  ) => {
    const account = await tx.paymentGatewayAccount.create({
      data: {
        centreId: centre.id,
        provider: 'comgate',
        merchantId: `merchant-${randomUUID()}`,
        secretCiphertext: Buffer.from('not-a-secret'),
        keyRef: 'centre-modules-key',
        archivedAt: new Date(),
      },
    })
    await tx.payment.create({
      data: {
        centreId: centre.id,
        customerProfileId: centre.profileId,
        gatewayAccountId: account.id,
        provider: 'comgate',
        tender: 'gateway',
        status: input.status ?? 'pending',
        amountMinor: 100,
        currency: 'CZK',
        ...(input.createdAt ? { createdAt: input.createdAt } : {}),
      },
    })
  }

  const refund = async (centre: Scratch, tx: OwnerTx, status: RefundStatus) => {
    const { orderId } = await booking(centre, tx, 'completed', -48)
    const posted = await postLedger(tx, {
      kind: 'refund',
      actor: SYSTEM,
      occurredAt: new Date(),
      entries: [
        { account: { kind: 'order', orderId }, amountMinor: 100 },
        { account: { kind: 'system', system: 'cash' }, amountMinor: -100 },
      ],
    })
    await tx.refund.create({
      data: {
        centreId: centre.id,
        orderId,
        ledgerTransactionId: posted?.transactionId ?? '',
        actorKind: 'system',
        target: 'original_method',
        tender: 'cash',
        status,
        reason: 'other',
        amountMinor: 100,
      },
    })
    // Back to nothing owed either way: only the refund's status is under test.
    await postLedger(tx, {
      kind: 'order_adjustment',
      actor: SYSTEM,
      occurredAt: new Date(),
      entries: [
        { account: { kind: 'order', orderId }, amountMinor: -100 },
        { account: { kind: 'system', system: 'cash' }, amountMinor: 100 },
      ],
    })
  }

  /** A fee part past due on a cancelled booking; `settled` posts it away again. */
  const unpaidFee = async (centre: Scratch, tx: OwnerTx, settled = false) => {
    const { bookingId, orderId } = await booking(centre, tx, 'cancelled', -48)
    const part = await tx.orderDuePart.create({
      data: {
        centreId: centre.id,
        orderId,
        seq: 1,
        purpose: 'fee',
        amountMinor: 1000,
        dueAt: new Date('2020-01-01T00:00:00Z'),
      },
    })
    await postFixtureDebt(tx, { id: part.id, orderId, amountMinor: 1000 }, bookingId)
    if (settled) await postFixtureDebt(tx, { id: part.id, orderId, amountMinor: -1000 }, bookingId)
  }

  const cardUse = (centre: Scratch, tx: OwnerTx, bookingId: string, confirmed = false) =>
    tx.benefitCardUse.create({
      data: {
        centreId: centre.id,
        bookingId,
        providerId: centre.providerId,
        cardsDeclared: 1,
        minutesPerCard: 60,
        ...(confirmed ? { cardsUsed: 1, coveredMinutes: 60, coveredMinor: 100, confirmedAt: new Date() } : {}),
      },
    })

  describe('what counts as live (§5)', () => {
    describe('upcoming_bookings', () => {
      it('counts a confirmed booking ending ahead', async () => {
        const centre = await scratch()
        await benefitOff(centre)
        await on(centre, (tx) => booking(centre, tx, 'confirmed_unpaid', 24))
        await expectRefused(centre, 'reservations', ['upcoming_bookings:1'])
      })

      it('counts a stale hold past its expiry while its end is ahead', async () => {
        const centre = await scratch()
        await benefitOff(centre)
        await on(centre, (tx) => booking(centre, tx, 'held', 24, { holdExpiresAt: inHours(-1) }))
        await expectRefused(centre, 'reservations', ['upcoming_bookings:1'])
      })

      it('counts a checked-in one still running', async () => {
        const centre = await scratch()
        await benefitOff(centre)
        await on(centre, (tx) => booking(centre, tx, 'checked_in', 24))
        await expectRefused(centre, 'reservations', ['upcoming_bookings:1'])
      })

      it('leaves out cancelled, expired and imported history', async () => {
        const centre = await scratch()
        await benefitOff(centre)
        await on(centre, async (tx) => {
          await booking(centre, tx, 'cancelled', 24)
          await booking(centre, tx, 'expired', 24)
          await booking(centre, tx, 'completed', 24, { origin: 'imported_history' })
        })
        await expectSwitchedOff(centre, 'reservations')
      })

      it('counts an imported future booking as any other', async () => {
        const centre = await scratch()
        await benefitOff(centre)
        await on(centre, (tx) => booking(centre, tx, 'confirmed_paid', 24, { origin: 'imported' }))
        await expectRefused(centre, 'reservations', ['upcoming_bookings:1'])
      })
    })

    describe('open_bookings', () => {
      it('counts one ended and still confirmed, not one completed', async () => {
        const centre = await scratch()
        await benefitOff(centre)
        await on(centre, async (tx) => {
          await booking(centre, tx, 'confirmed_unpaid', -48)
          await booking(centre, tx, 'confirmed_paid', -48)
          await booking(centre, tx, 'checked_in', -48)
          await booking(centre, tx, 'completed', -48)
          await booking(centre, tx, 'completed', -48, { origin: 'imported_history' })
        })
        await expectRefused(centre, 'reservations', ['open_bookings:3'])
      })
    })

    describe('unpaid_items', () => {
      it('counts a fee outstanding', async () => {
        const centre = await scratch()
        await benefitOff(centre)
        await on(centre, (tx) => unpaidFee(centre, tx))
        await expectRefused(centre, 'reservations', ['unpaid_items:1'])
      })

      it('leaves out a settled one', async () => {
        const centre = await scratch()
        await benefitOff(centre)
        await on(centre, (tx) => unpaidFee(centre, tx, true))
        await expectSwitchedOff(centre, 'reservations')
      })
    })

    describe('live_passes', () => {
      it('counts a valid pass with a use left, one not yet started and one with no end', async () => {
        const centre = await scratch()
        await on(centre, async (tx) => {
          await pass(centre, tx)
          await pass(centre, tx, { validFrom: new Date('2099-01-01') })
          await pass(centre, tx, { validUntil: null })
          await pass(centre, tx, { granted: 5, used: 4 })
        })
        await expectRefused(centre, 'passes', ['live_passes:4'])
      })

      it('leaves out one used up, one voided and one ended', async () => {
        const centre = await scratch()
        await on(centre, async (tx) => {
          await pass(centre, tx, { granted: 5, used: 5 })
          await pass(centre, tx, { voidedAt: new Date() })
          await pass(centre, tx, { validFrom: new Date('2019-01-01'), validUntil: new Date('2020-01-01') })
        })
        await expectSwitchedOff(centre, 'passes')
      })

      it('takes today in the centre zone: at 23:30 UTC, Prague is already on the next day', async () => {
        const centre = await scratch()
        await on(centre, async (tx) => {
          await pass(centre, tx, { validUntil: dateOf('2026-11-04') })
          await pass(centre, tx, { validUntil: dateOf('2026-11-03') })
        })
        freezeDate('2026-11-03T23:30:00.000Z')
        // Only the first: its last day is the local today. The other ended yesterday there, though it's today in UTC.
        await expectRefused(centre, 'passes', ['live_passes:1'])
      })
    })

    describe('live_memberships', () => {
      it('counts one ending today, not one that ended yesterday or was voided', async () => {
        const centre = await scratch()
        await on(centre, async (tx) => {
          await membership(centre, tx, dateOf('2026-11-04'))
          await membership(centre, tx, dateOf('2026-11-03'))
          await membership(centre, tx, dateOf('2099-11-04'), new Date('2026-01-02'))
        })
        freezeDate('2026-11-03T23:30:00.000Z')
        await expectRefused(centre, 'passes', ['live_memberships:1'])
      })
    })

    describe('live_vouchers', () => {
      it('counts a balance above 0', async () => {
        const centre = await scratch()
        await on(centre, async (tx) => {
          await voucher(centre, tx, { issued: 1000 })
          await voucher(centre, tx, { issued: 1000, spent: 400 })
        })
        await expectRefused(centre, 'vouchers', ['live_vouchers:2'])
      })

      it('leaves out one spent, one voided and one ended', async () => {
        const centre = await scratch()
        await on(centre, async (tx) => {
          await voucher(centre, tx, { issued: 1000, spent: 1000 })
          await voucher(centre, tx, { issued: 1000, voidedAt: new Date() })
          await voucher(centre, tx, { issued: 1000, validUntil: new Date('2020-01-01') })
        })
        await expectSwitchedOff(centre, 'vouchers')
      })
    })

    describe('credit', () => {
      it('counts an account above 0, by accounts, not entries', async () => {
        const centre = await scratch()
        await policyToOriginal(centre)
        await on(centre, async (tx) => {
          await credit(centre, tx, 1000)
          await credit(centre, tx, 500)
        })
        await expectRefused(centre, 'credit', ['credit_balances:1'])
      })

      it('leaves out an account back at 0 after a top-up and a spend', async () => {
        const centre = await scratch()
        await policyToOriginal(centre)
        await on(centre, (tx) => credit(centre, tx, 1000, 1000))
        await expectSwitchedOff(centre, 'credit')
      })

      it('refuses over a policy refunding to credit, with no count', async () => {
        const centre = await scratch()
        await expectRefused(centre, 'credit', ['refund_to_credit'])
      })

      it('refuses over the top-up rule asking for credit before booking, with no count (plan §1)', async () => {
        const centre = await scratch()
        await policyToOriginal(centre)
        await on(centre, (tx) =>
          tx.centreSettings.update({
            where: { centreId: centre.id },
            data: { topUpRuleMode: 'every_booking', topUpRuleMinor: 50_000 },
          }),
        )
        await expectRefused(centre, 'credit', ['top_up_rule'])
        await on(centre, (tx) =>
          tx.centreSettings.update({ where: { centreId: centre.id }, data: { topUpRuleMode: 'off' } }),
        )
      })
    })

    describe('what can still come back into a module', () => {
      describe('credit', () => {
        it('holds over a booking still on a version refunding to credit, though the policy has moved on', async () => {
          const centre = await scratch()
          await on(centre, (tx) => booking(centre, tx, 'confirmed_paid', 24))
          await supersedePolicy(centre)
          await expectRefused(centre, 'credit', ['refund_to_credit'])
        })

        it('holds over credit money on a booking still to come, the balance being 0', async () => {
          const centre = await scratch()
          await policyToOriginal(centre)
          await on(centre, async (tx) => {
            await credit(centre, tx, 1000, 1000)
            await moneyOn(centre, tx, await booking(centre, tx, 'confirmed_paid', 24), 'credit')
          })
          await expectRefused(centre, 'credit', ['refund_to_credit'])
        })

        it('holds over imported money on a booking still to come', async () => {
          const centre = await scratch()
          await policyToOriginal(centre)
          await on(centre, async (tx) =>
            importedMoneyOn(centre, tx, await booking(centre, tx, 'confirmed_paid', 24, { origin: 'imported' })),
          )
          await expectRefused(centre, 'credit', ['refund_to_credit'])
        })

        it('holds over money of a voucher that can no longer spend it', async () => {
          const centre = await scratch()
          await policyToOriginal(centre)
          await on(centre, async (tx) => {
            const voucherId = await voucher(centre, tx, { issued: 1000, spent: 1000, voidedAt: new Date() })
            await moneyOn(centre, tx, await booking(centre, tx, 'confirmed_paid', 24), 'voucher', { voucherId })
          })
          await expectRefused(centre, 'credit', ['refund_to_credit'])
        })

        it('holds over money of a voucher that ends before its booking starts', async () => {
          const centre = await scratch()
          await policyToOriginal(centre)
          await on(centre, async (tx) => {
            const voucherId = await voucher(centre, tx, { issued: 1000, spent: 1000, validUntil: dateOf('2099-01-01') })
            const held = await ownerBooking(tx, {
              centreId: centre.id,
              profileId: centre.profileId,
              activityId: centre.activityId,
              resourceId: centre.resourceId,
              startsAt: new Date('2099-01-03T10:00:00Z'),
              endsAt: new Date('2099-01-03T11:00:00Z'),
              status: 'confirmed_paid',
            })
            await moneyOn(centre, tx, held, 'voucher', { voucherId })
          })
          await expectRefused(centre, 'credit', ['refund_to_credit'])
        })

        it('holds while a hold can still confirm, not once it has lapsed', async () => {
          const centre = await scratch()
          await on(centre, (tx) => booking(centre, tx, 'held', 24, { holdExpiresAt: new Date(Date.now() + 600_000) }))
          await supersedePolicy(centre)
          await expectRefused(centre, 'credit', ['refund_to_credit'])

          const other = await scratch()
          await on(other, (tx) => booking(other, tx, 'held', 24, { holdExpiresAt: new Date(Date.now() - 600_000) }))
          await supersedePolicy(other)
          await expectSwitchedOff(other, 'credit')
        })

        it('goes off with nothing held: cash on a booking to come, under a policy refunding the way it came', async () => {
          const centre = await scratch()
          await policyToOriginal(centre)
          await on(centre, async (tx) => moneyOn(centre, tx, await booking(centre, tx, 'confirmed_paid', 24), 'cash'))
          await expectSwitchedOff(centre, 'credit')
        })

        it('goes off over a voucher still good for the money: that goes back on the voucher', async () => {
          const centre = await scratch()
          await policyToOriginal(centre)
          await on(centre, async (tx) => {
            const voucherId = await voucher(centre, tx, { issued: 1000, spent: 1000 })
            await moneyOn(centre, tx, await booking(centre, tx, 'confirmed_paid', 24), 'voucher', { voucherId })
          })
          await expectSwitchedOff(centre, 'credit')
        })

        it('a past booking does not hold it, on the old version and with credit money', async () => {
          const centre = await scratch()
          await on(centre, async (tx) => {
            await moneyOn(centre, tx, await booking(centre, tx, 'completed', -48), 'credit')
            await moneyOn(centre, tx, await booking(centre, tx, 'confirmed_paid', -48), 'credit')
          })
          await supersedePolicy(centre)
          await expectSwitchedOff(centre, 'credit')
        })

        it('a booking too late to cancel does not hold it', async () => {
          const centre = await scratch()
          await on(centre, async (tx) => moneyOn(centre, tx, await running(centre, tx), 'credit'))
          await supersedePolicy(centre)
          await expectSwitchedOff(centre, 'credit')
        })

        it('neither does one ended, nor credit money that has gone back', async () => {
          const centre = await scratch()
          await policyToOriginal(centre)
          await on(centre, async (tx) => {
            await moneyOn(centre, tx, await booking(centre, tx, 'cancelled', 24), 'credit')
            await moneyOn(centre, tx, await booking(centre, tx, 'confirmed_unpaid', 26), 'credit', { refunded: 1000 })
          })
          await expectSwitchedOff(centre, 'credit')
        })
      })

      describe('vouchers', () => {
        it('holds a voucher spent whole on a booking still to come, each voucher counted once', async () => {
          const centre = await scratch()
          await on(centre, async (tx) => {
            const spent = await voucher(centre, tx, { issued: 1000, spent: 1000 })
            await moneyOn(centre, tx, await booking(centre, tx, 'confirmed_paid', 24), 'voucher', { voucherId: spent })
            const both = await voucher(centre, tx, { issued: 1000, spent: 400 })
            await moneyOn(centre, tx, await booking(centre, tx, 'confirmed_paid', 26), 'voucher', { voucherId: both })
          })
          await expectRefused(centre, 'vouchers', ['live_vouchers:2'])
        })

        it('a past booking, one too late to cancel and money gone back do not hold it', async () => {
          const centre = await scratch()
          await on(centre, async (tx) => {
            const first = await voucher(centre, tx, { issued: 1000, spent: 1000 })
            await moneyOn(centre, tx, await booking(centre, tx, 'completed', -48), 'voucher', { voucherId: first })
            const second = await voucher(centre, tx, { issued: 1000, spent: 1000 })
            await moneyOn(centre, tx, await running(centre, tx), 'voucher', { voucherId: second })
            const third = await voucher(centre, tx, { issued: 1000, spent: 1000 })
            await moneyOn(centre, tx, await booking(centre, tx, 'confirmed_paid', 24), 'voucher', {
              voucherId: third,
              refunded: 1000,
            })
          })
          await expectSwitchedOff(centre, 'vouchers')
        })

        it('a voided voucher does not hold it: its money goes to credit, never back on it', async () => {
          const centre = await scratch()
          await on(centre, async (tx) => {
            const voucherId = await voucher(centre, tx, { issued: 1000, spent: 1000, voidedAt: new Date() })
            await moneyOn(centre, tx, await booking(centre, tx, 'confirmed_paid', 24), 'voucher', { voucherId })
          })
          await expectSwitchedOff(centre, 'vouchers')
        })
      })

      describe('passes', () => {
        it('holds a pass whose last use is on a booking still to come, each pass counted once', async () => {
          const centre = await scratch()
          await on(centre, async (tx) => {
            const last = await pass(centre, tx, { granted: 1 })
            await useOn(centre, tx, last.allowanceId, (await booking(centre, tx, 'confirmed_paid', 24)).bookingId)
            const both = await pass(centre, tx, { granted: 3 })
            await useOn(centre, tx, both.allowanceId, (await booking(centre, tx, 'confirmed_paid', 28)).bookingId)
          })
          await expectRefused(centre, 'passes', ['live_passes:2'])
        })

        it('a past booking, one too late to cancel and one ended do not hold it', async () => {
          const centre = await scratch()
          await on(centre, async (tx) => {
            const played = await pass(centre, tx, { granted: 1 })
            await useOn(centre, tx, played.allowanceId, (await booking(centre, tx, 'completed', -48)).bookingId)
            const started = await pass(centre, tx, { granted: 1 })
            await useOn(centre, tx, started.allowanceId, (await running(centre, tx)).bookingId)
            const kept = await pass(centre, tx, { granted: 1 })
            await useOn(centre, tx, kept.allowanceId, (await booking(centre, tx, 'cancelled', 24)).bookingId)
          })
          await expectSwitchedOff(centre, 'passes')
        })

        it('a pass nothing can come back onto does not hold it: voided, or past its last day', async () => {
          const centre = await scratch()
          await on(centre, async (tx) => {
            const voided = await pass(centre, tx, { granted: 1, voidedAt: new Date() })
            await useOn(centre, tx, voided.allowanceId, (await booking(centre, tx, 'confirmed_paid', 24)).bookingId)
            const ended = await pass(centre, tx, {
              granted: 1,
              validFrom: new Date('2019-01-01'),
              validUntil: new Date('2020-01-01'),
            })
            await useOn(centre, tx, ended.allowanceId, (await booking(centre, tx, 'confirmed_paid', 26)).bookingId)
          })
          await expectSwitchedOff(centre, 'passes')
        })
      })

      describe('a payment not finished', () => {
        it.each([
          ['passes', 'pass'],
          ['passes', 'membership'],
          ['vouchers', 'gift_voucher'],
          ['credit', 'credit_top_up'],
        ] as const)('holds %s over a gateway page selling a %s', async (module, sells) => {
          const centre = await scratch()
          await policyToOriginal(centre)
          await on(centre, (tx) => unfinished(centre, tx, sells))
          await expectRefused(centre, module, ['live_payments:1'])
        })

        it('a finished one holds nothing', async () => {
          const centre = await scratch()
          await policyToOriginal(centre)
          await on(centre, async (tx) => {
            await unfinished(centre, tx, 'pass', { status: 'paid' })
            await unfinished(centre, tx, 'gift_voucher', { status: 'paid' })
            await unfinished(centre, tx, 'credit_top_up', { status: 'paid' })
          })
          await expectSwitchedOff(centre, 'passes')
          await expectSwitchedOff(centre, 'vouchers')
          await expectSwitchedOff(centre, 'credit')
        })

        it('one selling something else holds only its own module', async () => {
          const centre = await scratch()
          await policyToOriginal(centre)
          await on(centre, (tx) => unfinished(centre, tx, 'gift_voucher'))
          await expectSwitchedOff(centre, 'passes')
          await expectSwitchedOff(centre, 'credit')
          await expectRefused(centre, 'vouchers', ['live_payments:1'])
        })

        it('one for a booking holds none of the three', async () => {
          const centre = await scratch()
          await policyToOriginal(centre)
          await on(centre, (tx) => gatewayPayment(centre, tx))
          await expectSwitchedOff(centre, 'passes')
          await expectSwitchedOff(centre, 'vouchers')
          await expectSwitchedOff(centre, 'credit')
        })
      })
    })

    describe('online payments', () => {
      it('counts a live gateway payment', async () => {
        const centre = await scratch()
        await on(centre, (tx) => gatewayPayment(centre, tx))
        await expectRefused(centre, 'onlinePayments', ['live_payments:1'])
      })

      it('leaves out cash, a finished one and one older than the reconcile window', async () => {
        const centre = await scratch()
        await on(centre, async (tx) => {
          await gatewayPayment(centre, tx, { status: 'failed' })
          await gatewayPayment(centre, tx, { createdAt: new Date(Date.now() - 9 * DAY) })
          await tx.payment.create({
            data: {
              centreId: centre.id,
              customerProfileId: centre.profileId,
              tender: 'cash',
              status: 'pending',
              amountMinor: 100,
              currency: 'CZK',
            },
          })
        })
        await expectSwitchedOff(centre, 'onlinePayments')
      })

      it.each([['pending'], ['sending'], ['needs_check']] as const)('counts a refund %s', async (status) => {
        const centre = await scratch()
        await on(centre, (tx) => refund(centre, tx, status))
        await expectRefused(centre, 'onlinePayments', ['live_refunds:1'])
      })

      it.each([['accepted'], ['failed']] as const)('leaves out a refund %s', async (status) => {
        const centre = await scratch()
        await on(centre, (tx) => refund(centre, tx, status))
        await expectSwitchedOff(centre, 'onlinePayments')
      })
    })

    describe('unconfirmed_cards', () => {
      it('counts a use with no cards used on an open booking', async () => {
        const centre = await scratch()
        await on(centre, async (tx) => {
          const { bookingId } = await booking(centre, tx, 'confirmed_unpaid', 24)
          await cardUse(centre, tx, bookingId)
        })
        await expectRefused(centre, 'benefitCards', ['unconfirmed_cards:1'])
      })

      it('leaves out a confirmed use, and one on a closed booking', async () => {
        const centre = await scratch()
        await on(centre, async (tx) => {
          const open = await booking(centre, tx, 'confirmed_unpaid', 24)
          await cardUse(centre, tx, open.bookingId, true)
          const cancelled = await booking(centre, tx, 'cancelled', 24)
          await cardUse(centre, tx, cancelled.bookingId)
        })
        await expectSwitchedOff(centre, 'benefitCards')
      })
    })

    it('lists every item of the module in one 409', async () => {
      const centre = await scratch()
      await benefitOff(centre)
      await on(centre, async (tx) => {
        await booking(centre, tx, 'confirmed_unpaid', 24)
        await booking(centre, tx, 'confirmed_paid', 24)
        await booking(centre, tx, 'confirmed_unpaid', -48)
        await unpaidFee(centre, tx)
      })
      await expectRefused(centre, 'reservations', ['upcoming_bookings:2', 'open_bookings:1', 'unpaid_items:1'])
    })

    it('holds nothing live for Student status and Check-in, rows or no rows (§2, 22, 23)', async () => {
      const centre = await scratch()
      await benefitOff(centre)
      await on(centre, async (tx) => {
        await booking(centre, tx, 'confirmed_unpaid', 24)
        const group = await tx.customerGroup.create({
          data: {
            centreId: centre.id,
            name: 'Studenti',
            sortOrder: 50,
            joinRule: 'desk_verified',
            validityKind: 'document',
            updatedBy: 'seed',
          },
        })
        await tx.customerGroupMembership.create({
          data: {
            centreId: centre.id,
            groupId: group.id,
            customerProfileId: centre.profileId,
            source: 'manual',
            validFrom: new Date('2026-01-01'),
            validUntil: new Date('2099-01-01'),
          },
        })
      })
      await expectSwitchedOff(centre, 'studentStatus')
      await expectSwitchedOff(centre, 'checkIn')
    })
  })

  describe('the two rules (§3)', () => {
    const flags = (id: string) =>
      db.centre.findUniqueOrThrow({
        where: { id },
        select: {
          moduleReservations: true,
          modulePasses: true,
          moduleVouchers: true,
          moduleCredit: true,
          moduleOnlinePayments: true,
          moduleStudentStatus: true,
          moduleBenefitCards: true,
          moduleCheckIn: true,
        },
      })
    const ALL: CentreModuleColumns = {
      moduleReservations: true,
      modulePasses: true,
      moduleVouchers: true,
      moduleCredit: true,
      moduleOnlinePayments: true,
      moduleStudentStatus: true,
      moduleBenefitCards: true,
      moduleCheckIn: true,
    }

    it('rule 1: Rezervace off with Permanentky off is 409 MODULE_CORE_REQUIRED', async () => {
      const centre = await scratch()
      await setCentreModules(app, db, centre.id, { moduleBenefitCards: false, modulePasses: false })
      const res = await put(centre.id, 'reservations', false)
      expect(res.status).toBe(409)
      expect(res.body.code).toBe('MODULE_CORE_REQUIRED')
      expect(await flags(centre.id)).toEqual({ ...ALL, moduleBenefitCards: false, modulePasses: false })
    })

    it('rule 1 from the other side, before any reader', async () => {
      const centre = await scratch()
      await setCentreModules(app, db, centre.id, { moduleBenefitCards: false, moduleReservations: false })
      const live = jest.spyOn(app.get(ModuleLiveReader), 'moduleLiveOf')
      const res = await put(centre.id, 'passes', false)
      expect(res.status).toBe(409)
      expect(res.body.code).toBe('MODULE_CORE_REQUIRED')
      expect(live).not.toHaveBeenCalled()
    })

    it('rule 2: Benefit cards on with Rezervace off is 409 MODULE_NEEDS naming the parent', async () => {
      const centre = await scratch()
      await setCentreModules(app, db, centre.id, { moduleBenefitCards: false, moduleReservations: false })
      const res = await put(centre.id, 'benefitCards', true)
      expect(res.status).toBe(409)
      expect(res.body.code).toBe('MODULE_NEEDS')
      expect(res.body.details).toEqual(['reservations'])
      expect(await flags(centre.id)).toEqual({ ...ALL, moduleBenefitCards: false, moduleReservations: false })
    })

    it('rule 2: Benefit cards on with both parents off names both', async () => {
      const centre = await scratch()
      await setCentreModules(app, db, centre.id, {
        moduleBenefitCards: false,
        moduleReservations: false,
        moduleCheckIn: false,
      })
      const res = await put(centre.id, 'benefitCards', true)
      expect(res.status).toBe(409)
      expect(res.body.details).toEqual(['reservations', 'checkIn'])
    })

    it.each([['reservations'], ['checkIn']])(
      'rule 2: %s off with Benefit cards on names the dependant',
      async (module) => {
        const centre = await scratch()
        const res = await put(centre.id, module, false)
        expect(res.status).toBe(409)
        expect(res.body.code).toBe('MODULE_NEEDS')
        expect(res.body.details).toEqual(['benefitCards'])
        // No cascade: nothing else moved.
        expect(await flags(centre.id)).toEqual(ALL)
      },
    )

    it('refuses a rule broken between the read and the write with its code, not the CHECK', async () => {
      const centre = await scratch()
      await benefitOff(centre)
      jest.spyOn(app.get(ModuleLiveReader), 'moduleLiveOf').mockImplementationOnce(async () => {
        // Another operator's switch lands in the window.
        await db.centre.update({ where: { id: centre.id }, data: { moduleBenefitCards: true } })
        return []
      })
      const res = await put(centre.id, 'reservations', false)
      expect(res.status).toBe(409)
      expect(res.body.code).toBe('MODULE_NEEDS')
      expect(res.body.details).toEqual(['benefitCards'])
      expect((await flags(centre.id)).moduleReservations).toBe(true)
    })

    it('two opposite switches at once: one lands and the other is a 409, never a 500', async () => {
      const centre = await scratch()
      await benefitOff(centre)
      const [benefit, reservations] = await Promise.all([
        put(centre.id, 'benefitCards', true),
        put(centre.id, 'reservations', false),
      ])
      expect([benefit.status, reservations.status].sort()).toEqual([200, 409])
      const after = await flags(centre.id)
      expect(after.moduleBenefitCards && !after.moduleReservations).toBe(false)
    })
  })

  describe('switching back on restores everything (§2, 17)', () => {
    /** Every row a switch could be tempted to touch, whole. */
    const snapshot = (centre: Scratch) =>
      on(centre, async (tx) => {
        const of = { where: { centreId: centre.id }, orderBy: { id: 'asc' as const } }
        return {
          bookings: await tx.booking.findMany(of),
          passes: await tx.pass.findMany(of),
          settings: await tx.centreSettings.findMany({ where: { centreId: centre.id } }),
          policies: await tx.cancellationPolicy.findMany(of),
          gateway: await tx.paymentGatewayAccount.findMany(of),
          providers: await tx.benefitProvider.findMany(of),
          activities: await tx.activity.findMany(of),
        }
      })

    it('off then on rewrites nothing, exact rows before and after', async () => {
      const centre = await scratch()
      await benefitOff(centre)
      await policyToOriginal(centre)
      await on(centre, async (tx) => {
        await booking(centre, tx, 'completed', -48)
        await booking(centre, tx, 'cancelled', 24)
        await pass(centre, tx, { granted: 1, used: 1 })
        await gatewayPayment(centre, tx, { status: 'failed' })
        await tx.centreSettings.updateMany({ where: { centreId: centre.id }, data: { checkInMode: 'everyone' } })
      })
      const before = await snapshot(centre)
      expect(before.bookings).toHaveLength(2)
      expect(before.passes).toHaveLength(1)
      expect(before.gateway).toHaveLength(1)
      expect(before.providers).toHaveLength(1)
      expect(before.settings[0]?.checkInMode).toBe('everyone')

      const switches = ['reservations', 'vouchers', 'credit', 'onlinePayments', 'studentStatus', 'checkIn']
      for (const module of switches) await expectSwitchedOff(centre, module)
      expect(await snapshot(centre)).toEqual(before)

      for (const module of switches) expect((await put(centre.id, module, true)).status).toBe(200)
      expect((await put(centre.id, 'benefitCards', true)).status).toBe(200)
      expect(await snapshot(centre)).toEqual(before)
      const res = await getModules(centre.id)
      expect((res.body.modules as { enabled: boolean }[]).every((module) => module.enabled)).toBe(true)
    })

    it('switching on never refuses for something live', async () => {
      const centre = await scratch()
      await setCentreModules(app, db, centre.id, { moduleVouchers: false })
      await on(centre, (tx) => voucher(centre, tx, { issued: 1000 }))
      expect((await put(centre.id, 'vouchers', true)).status).toBe(200)
    })
  })

  describe('the audit (§5)', () => {
    const entries = (id: string) =>
      db.auditLogEntry.findMany({ where: { entityType: 'Centre', entityId: id }, orderBy: { id: 'asc' } })

    it('the same value is 200 with no write and no entry', async () => {
      const centre = await scratch()
      const before = await db.centre.findUniqueOrThrow({ where: { id: centre.id } })
      const audited = (await entries(centre.id)).length
      const on_ = await put(centre.id, 'passes', true)
      expect(on_.status).toBe(200)
      expect(on_.body.modules).toEqual(ALL_ON_ROWS)
      expect(await entries(centre.id)).toHaveLength(audited)
      expect((await db.centre.findUniqueOrThrow({ where: { id: centre.id } })).updatedAt).toEqual(before.updatedAt)
    })

    it('a change is one platform entry with both sets, which the centre admin never sees', async () => {
      const centre = await scratch()
      const audited = (await entries(centre.id)).length
      expect((await put(centre.id, 'vouchers', false)).status).toBe(200)
      const added = (await entries(centre.id)).slice(audited)
      expect(added).toEqual([
        expect.objectContaining({
          centreId: null,
          actorKind: 'platform_admin',
          oldValues: { modulesOff: [] },
          newValues: { modulesOff: ['vouchers'] },
        }),
      ])
      expect(await db.centre.findUniqueOrThrow({ where: { id: centre.id }, select: { updatedBy: true } })).toEqual({
        updatedBy: added[0]?.actorAccountId,
      })
      // A later change holds the whole set before and after, not only what moved.
      expect((await put(centre.id, 'studentStatus', false)).status).toBe(200)
      expect((await entries(centre.id)).at(-1)).toEqual(
        expect.objectContaining({
          oldValues: { modulesOff: ['vouchers'] },
          newValues: { modulesOff: ['vouchers', 'studentStatus'] },
        }),
      )
    })

    it("the centre's own audit log doesn't show it", async () => {
      expect((await put(CENTRE_IDS.jih, 'studentStatus', false)).status).toBe(200)
      expect((await put(CENTRE_IDS.jih, 'studentStatus', true)).status).toBe(200)
      expect((await entries(CENTRE_IDS.jih)).at(-1)?.newValues).toEqual({ modulesOff: [] })
      const log = await api()
        .get(centreUrl('jih', `/${AUDIT_LOG_TAG}`))
        .query({ pageSize: 100, pageNumber: 0 })
        .set(getAuthHeader('test-centre-admin'))
      expect(log.status).toBe(200)
      expect(JSON.stringify(log.body)).not.toContain('modulesOff')
    })
  })

  describe(`[GET] ${modulesUrl(':centreId')}`, () => {
    it('answers eight rows in the console order', async () => {
      const centre = await scratch()
      const res = await getModules(centre.id)
      expect(res.status).toBe(200)
      expect(res.body).toEqual({ modules: ALL_ON_ROWS })
      expect((res.body.modules as { module: string }[]).map(({ module }) => module)).toEqual(
        Object.values(CentreModuleEnum),
      )
    })

    it('reports live items on a module that is off: the window after the switch', async () => {
      const centre = await scratch()
      await setCentreModules(app, db, centre.id, { moduleBenefitCards: false, moduleReservations: false })
      await on(centre, (tx) => booking(centre, tx, 'confirmed_unpaid', 24))
      const res = await getModules(centre.id)
      expect(res.body.modules[0]).toEqual(
        row('reservations', { enabled: false, live: [{ kind: 'upcoming_bookings', count: 1 }] }),
      )
    })

    it('blocks by needs, needed_by and core', async () => {
      const centre = await scratch()
      const res = await getModules(centre.id)
      const reservationsRow = (await getModules(centre.id)).body.modules[0]
      expect(res.status).toBe(200)
      expect(reservationsRow).toEqual(row('reservations', { blockedBy: ['benefitCards'], blockReason: 'needed_by' }))

      await setCentreModules(app, db, centre.id, { moduleBenefitCards: false, moduleReservations: false })
      const needs = (await getModules(centre.id)).body.modules
      expect(needs[6]).toEqual(
        row('benefitCards', { enabled: false, blockedBy: ['reservations'], blockReason: 'needs' }),
      )
      // Permanentky is rule 1's last one now; Rezervace itself is free to come back on.
      expect(needs[1]).toEqual(row('passes', { blockedBy: ['reservations'], blockReason: 'core' }))
      expect(needs[0]).toEqual(row('reservations', { enabled: false }))
      expect(needs[7]).toEqual(row('checkIn'))
    })

    it('rule 1 wins over a dependant on the one row, as PUT refuses in that order', async () => {
      const centre = await scratch()
      await setCentreModules(app, db, centre.id, { modulePasses: false })
      const { modules } = (await getModules(centre.id)).body
      expect(modules[0]).toEqual(row('reservations', { blockedBy: ['passes'], blockReason: 'core' }))
    })

    it('answers 404 for an unknown centre, 400 for a malformed id', async () => {
      expect((await getModules('00000000-0000-4000-8000-00000000dead')).status).toBe(404)
      expect((await getModules('not-a-uuid')).status).toBe(400)
    })
  })

  describe('the cache', () => {
    it('after PUT, the same replica follows at once', async () => {
      const centre = await scratch()
      const context = () => api().get(centreUrl(centre.slug, `/${CENTRE_CONTEXT_TAG}`))
      expect((await context()).body.modules.vouchers).toBe(true)
      expect((await put(centre.id, 'vouchers', false)).status).toBe(200)
      expect((await context()).body.modules.vouchers).toBe(false)
      expect((await put(centre.id, 'vouchers', true)).status).toBe(200)
      expect((await context()).body.modules.vouchers).toBe(true)
    })
  })

  describe(`[GET] ${CENTRES} modulesOff`, () => {
    it('holds the off ones, in the console order; none when all on', async () => {
      const centre = await scratch()
      const listed = async () =>
        (await api().get(CENTRES).query({ search: centre.slug }).set(asPlatform())).body.data[0].modulesOff
      expect(await listed()).toEqual([])
      await setCentreModules(app, db, centre.id, { moduleCredit: false, moduleVouchers: false })
      expect(await listed()).toEqual(['vouchers', 'credit'])
    })
  })

  describe('security (§16)', () => {
    it('no name in any answer: a canary over a live item', async () => {
      const centre = await scratch()
      await benefitOff(centre)
      await on(centre, async (tx) => {
        await booking(centre, tx, 'confirmed_unpaid', 24)
        await pass(centre, tx)
        await credit(centre, tx, 1000)
      })
      const answers = [
        await getModules(centre.id),
        await put(centre.id, 'reservations', false),
        await put(centre.id, 'passes', false),
        await put(centre.id, 'credit', false),
      ]
      expect(answers.map(({ status }) => status)).toEqual([200, 409, 409, 409])
      for (const { body } of answers) {
        const text = JSON.stringify(body)
        expect(text).not.toContain(CANARY_FIRST)
        expect(text).not.toContain(CANARY_LAST)
        expect(text).not.toContain(CANARY_EMAIL)
        expect(text).not.toContain(centre.profileId)
      }
    })

    it.each([['test-centre-admin'], ['test-reception']] as const)('%s on the platform host: 404', async (identity) => {
      const centre = await scratch()
      const headers = { Host: platformHost, ...getAuthHeader(identity) }
      const read = await api().get(modulesUrl(centre.id)).set(headers)
      expect(read.status).toBe(404)
      const write = await api().put(moduleUrl(centre.id, 'vouchers')).set(headers).send({ enabled: false })
      expect(write.status).toBe(404)
      expect((await db.centre.findUniqueOrThrow({ where: { id: centre.id } })).moduleVouchers).toBe(true)
    })

    it('a platform admin with no 2FA: 403 TWO_FACTOR_REQUIRED', async () => {
      const centre = await scratch()
      const headers = { Host: platformHost, ...platformAdminToken({ twoFactor: false }) }
      const read = await api().get(modulesUrl(centre.id)).set(headers)
      expect(read.status).toBe(403)
      expect(read.body.code).toBe('TWO_FACTOR_REQUIRED')
      const write = await api().put(moduleUrl(centre.id, 'vouchers')).set(headers).send({ enabled: false })
      expect(write.status).toBe(403)
      expect((await db.centre.findUniqueOrThrow({ where: { id: centre.id } })).moduleVouchers).toBe(true)
    })

    it('a platform admin on a centre host: 404', async () => {
      const centre = await scratch()
      const headers = { Host: `${centre.slug}.${TEST_BASE_DOMAIN}`, ...platformAdminToken() }
      expect((await api().get(modulesUrl(centre.id)).set(headers)).status).toBe(404)
      const write = await api().put(moduleUrl(centre.id, 'vouchers')).set(headers).send({ enabled: false })
      expect(write.status).toBe(404)
      expect((await db.centre.findUniqueOrThrow({ where: { id: centre.id } })).moduleVouchers).toBe(true)
    })

    it('no token on the platform host: 401', async () => {
      const centre = await scratch()
      expect((await api().get(modulesUrl(centre.id)).set({ Host: platformHost })).status).toBe(401)
      const write = await api()
        .put(moduleUrl(centre.id, 'vouchers'))
        .set({ Host: platformHost })
        .send({ enabled: false })
      expect(write.status).toBe(401)
    })

    it('an unknown module: 400', async () => {
      const centre = await scratch()
      expect((await put(centre.id, 'bowling', false)).status).toBe(400)
    })

    it('a non-boolean enabled: 400', async () => {
      const centre = await scratch()
      const res = await api().put(moduleUrl(centre.id, 'vouchers')).set(asPlatform()).send({ enabled: 'yes' })
      expect(res.status).toBe(400)
      expect(res.body.details).toEqual(['enabled must be a boolean value'])
    })

    it('an unknown field: 400', async () => {
      const centre = await scratch()
      const res = await api()
        .put(moduleUrl(centre.id, 'vouchers'))
        .set(asPlatform())
        .send({ enabled: false, moduleCredit: false })
      expect(res.status).toBe(400)
      expect(res.body.details).toEqual(['property moduleCredit should not exist'])
    })

    it('an unknown centre: 404', async () => {
      expect((await put('00000000-0000-4000-8000-00000000dead', 'vouchers', false)).status).toBe(404)
    })
  })
})
