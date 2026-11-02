import { Body, Controller, HttpCode, INestApplication, Module, Post } from '@nestjs/common'
import request from 'supertest'

import { Public } from '../../src/auth/authentication/public.decorator'
import { BookingStatusValue } from '../../src/booking/bookings/booking-status'
import { PolicyTier } from '../../src/booking/cancellation/cancellation-fee'
import { moveBlockOf } from '../../src/booking/desk/desk-rules'
import {
  FeeBooking,
  FeeViewer,
  FreeReason,
  noShowPreview,
  staffCancelPreview,
  StrikeState,
} from '../../src/booking/desk/staff-fee-preview'
import { Needs } from '../../src/tenancy/needs.decorator'
import { createTestApp } from '../create-app'
import { centreUrl, seedTestCentres } from '../utils/centre.utils'

const PROBE_PATH = '/staff-fee-preview-probe'
const NOW = '2026-11-10T09:00:00.000Z'
const HOUR_MS = 3_600_000

interface ProbeCase {
  status?: BookingStatusValue
  origin?: FeeBooking['origin']
  /** Hours from NOW. */
  startsIn: number
  minutes?: number
  baseMinor?: number
  settledMinor?: number
  tiers?: PolicyTier[]
  free?: FreeReason | null
  strikes?: StrikeState
  viewer?: FeeViewer
}

const RECEPTION: FeeViewer = { centreAdmin: false, mayRefund: false }
/** jih's policy as the card fixtures set it: < 24 h 25 %, < 12 h 50 %, < 6 h 75 %, no-show 100 %. */
const NO_SHOW_TIER: PolicyTier = {
  beforeStart: null,
  beforeStartUnit: null,
  feeKind: 'percent',
  feeValue: 10_000,
  noShow: true,
}
const TIERS: PolicyTier[] = [
  { beforeStart: 24, beforeStartUnit: 'hours', feeKind: 'percent', feeValue: 2500, noShow: false },
  { beforeStart: 12, beforeStartUnit: 'hours', feeKind: 'percent', feeValue: 5000, noShow: false },
  { beforeStart: 6, beforeStartUnit: 'hours', feeKind: 'percent', feeValue: 7500, noShow: false },
  NO_SHOW_TIER,
]

function bookingOf(c: ProbeCase): FeeBooking {
  const startsAt = new Date(new Date(NOW).getTime() + c.startsIn * HOUR_MS)
  return {
    status: c.status ?? 'confirmed_unpaid',
    origin: c.origin ?? 'native',
    startsAt,
    endsAt: new Date(startsAt.getTime() + (c.minutes ?? 60) * 60_000),
    passDead: false,
    baseMinor: c.baseMinor ?? 30_000,
    tiers: c.tiers ?? TIERS,
    settledMinor: c.settledMinor ?? 0,
    passMinor: 0,
    passUses: 0,
  }
}

/** Spec-local: the pure staff fee previews and the move rule (reception-calendar design §2.4, §2.5) behind a route. */
@Public()
@Needs.core()
@Controller(PROBE_PATH.slice(1))
class StaffFeePreviewProbeController {
  @Post('no-show')
  @HttpCode(200)
  noShow(@Body() cases: ProbeCase[]) {
    return cases.map((c) =>
      noShowPreview(bookingOf(c), c.strikes ?? { limitCount: 2, strikes: 0 }, c.viewer ?? RECEPTION, new Date(NOW)),
    )
  }

  @Post('cancel')
  @HttpCode(200)
  cancel(@Body() cases: ProbeCase[]) {
    return cases.map((c) =>
      staffCancelPreview(
        bookingOf(c),
        c.free ?? null,
        c.strikes ?? { limitCount: 2, strikes: 0 },
        c.viewer ?? RECEPTION,
        new Date(NOW),
      ),
    )
  }

  @Post('move')
  @HttpCode(200)
  move(@Body() cases: ProbeCase[]) {
    return cases.map((c) => moveBlockOf(bookingOf(c), new Date(NOW)))
  }
}

@Module({ controllers: [StaffFeePreviewProbeController] })
class StaffFeePreviewProbeModule {}

const pick = (keys: string[]) => (preview: Record<string, unknown>) =>
  Object.fromEntries(keys.map((key) => [key, preview[key]]))

/** Reception-calendar design §2.4, §2.5, §8.5: the shown fee is the charged fee, pure. */
describe('staff fee preview (reception-calendar T4)', () => {
  let app: INestApplication

  beforeAll(async () => {
    app = await createTestApp({ imports: [StaffFeePreviewProbeModule] })
    await seedTestCentres(app)
  })

  afterAll(async () => {
    await app.close()
  })

  const probe = async (path: string, body: ProbeCase[]) =>
    (
      await request(app.getHttpServer())
        .post(centreUrl('jih', `${PROBE_PATH}/${path}`))
        .send(body)
        .expect(200)
    ).body as Record<string, unknown>[]

  it('marks a no-show from the start on without an upper bound, at the no-show tier; refused ones preview nothing', async () => {
    const money = pick(['allowed', 'reason', 'feeKind', 'feeValue', 'feeMinor', 'debtMinor', 'refundMinor'])
    const fixed = (feeValue: number): PolicyTier[] => [
      { beforeStart: null, beforeStartUnit: null, feeKind: 'fixed', feeValue, noShow: true },
    ]
    expect(
      (
        await probe('no-show', [
          { startsIn: 0.5 },
          { startsIn: 0 },
          { startsIn: -26 },
          { startsIn: -1, status: 'confirmed_paid', settledMinor: 30_000 },
          { startsIn: -1, settledMinor: 30_000, tiers: fixed(10_000) },
          { startsIn: -1, tiers: fixed(50_000) },
          { startsIn: -1, tiers: [] },
          { startsIn: -1, baseMinor: 333, tiers: [{ ...NO_SHOW_TIER, feeValue: 5000 }] },
          { startsIn: -1, status: 'held' },
          { startsIn: -1, status: 'checked_in' },
          { startsIn: -1, origin: 'imported_history' },
          { startsIn: -1, status: 'completed' },
          { startsIn: 1, status: 'completed' },
          { startsIn: -1, status: 'completed', origin: 'imported_history' },
        ])
      ).map(money),
    ).toEqual([
      {
        allowed: false,
        reason: 'not_started',
        feeKind: 'percent',
        feeValue: 10_000,
        feeMinor: 0,
        debtMinor: 0,
        refundMinor: 0,
      },
      {
        allowed: true,
        reason: null,
        feeKind: 'percent',
        feeValue: 10_000,
        feeMinor: 30_000,
        debtMinor: 30_000,
        refundMinor: 0,
      },
      {
        allowed: true,
        reason: null,
        feeKind: 'percent',
        feeValue: 10_000,
        feeMinor: 30_000,
        debtMinor: 30_000,
        refundMinor: 0,
      },
      {
        allowed: true,
        reason: null,
        feeKind: 'percent',
        feeValue: 10_000,
        feeMinor: 30_000,
        debtMinor: 0,
        refundMinor: 0,
      },
      // A fixed fee below the settled amount: the rest is refunded.
      {
        allowed: true,
        reason: null,
        feeKind: 'fixed',
        feeValue: 10_000,
        feeMinor: 10_000,
        debtMinor: 0,
        refundMinor: 20_000,
      },
      // A fixed fee is capped at the booking's total.
      {
        allowed: true,
        reason: null,
        feeKind: 'fixed',
        feeValue: 50_000,
        feeMinor: 30_000,
        debtMinor: 30_000,
        refundMinor: 0,
      },
      // No no-show tier: free.
      { allowed: true, reason: null, feeKind: 'percent', feeValue: 0, feeMinor: 0, debtMinor: 0, refundMinor: 0 },
      // 50 % of 3.33 Kč rounds half up.
      {
        allowed: true,
        reason: null,
        feeKind: 'percent',
        feeValue: 5000,
        feeMinor: 167,
        debtMinor: 167,
        refundMinor: 0,
      },
      {
        allowed: false,
        reason: 'not_active',
        feeKind: 'percent',
        feeValue: 10_000,
        feeMinor: 0,
        debtMinor: 0,
        refundMinor: 0,
      },
      {
        allowed: false,
        reason: 'not_active',
        feeKind: 'percent',
        feeValue: 10_000,
        feeMinor: 0,
        debtMinor: 0,
        refundMinor: 0,
      },
      {
        allowed: false,
        reason: 'not_active',
        feeKind: 'percent',
        feeValue: 10_000,
        feeMinor: 0,
        debtMinor: 0,
        refundMinor: 0,
      },
      // A completed booking was only presumed attended (check-in design §2.5).
      {
        allowed: true,
        reason: null,
        feeKind: 'percent',
        feeValue: 10_000,
        feeMinor: 30_000,
        debtMinor: 30_000,
        refundMinor: 0,
      },
      {
        allowed: false,
        reason: 'not_started',
        feeKind: 'percent',
        feeValue: 10_000,
        feeMinor: 0,
        debtMinor: 0,
        refundMinor: 0,
      },
      {
        allowed: false,
        reason: 'not_active',
        feeKind: 'percent',
        feeValue: 10_000,
        feeMinor: 0,
        debtMinor: 0,
        refundMinor: 0,
      },
    ])
  })

  it('always counts a no-show as a strike, and says when it reaches the limit; the refund needs the permission', async () => {
    const strikeOf = pick(['strike', 'refundAllowed'])
    expect(
      (
        await probe('no-show', [
          { startsIn: -1, tiers: [{ ...NO_SHOW_TIER, feeValue: 0 }], strikes: { limitCount: 2, strikes: 0 } },
          { startsIn: -1, strikes: { limitCount: 2, strikes: 1 }, viewer: { centreAdmin: false, mayRefund: true } },
          { startsIn: -1, strikes: { limitCount: 0, strikes: 3 } },
          { startsIn: 1, strikes: { limitCount: 2, strikes: 1 } },
        ])
      ).map(strikeOf),
    ).toEqual([
      {
        strike: { ruleOn: true, adds: true, strikesAfter: 1, limitCount: 2, reachesLimit: false },
        refundAllowed: false,
      },
      { strike: { ruleOn: true, adds: true, strikesAfter: 2, limitCount: 2, reachesLimit: true }, refundAllowed: true },
      {
        strike: { ruleOn: false, adds: true, strikesAfter: 4, limitCount: 0, reachesLimit: false },
        refundAllowed: false,
      },
      {
        strike: { ruleOn: true, adds: false, strikesAfter: 1, limitCount: 2, reachesLimit: false },
        refundAllowed: false,
      },
    ])
  })

  it('cancels at the tier of now before the start; flagged bookings free and strike-free until their end', async () => {
    const fee = pick(['allowed', 'reason', 'feeMinor', 'tierBeforeStartMinutes', 'free', 'debtMinor', 'refundMinor'])
    const adds = (p: Record<string, unknown>) => (p.strike as { adds: boolean }).adds
    const cases: ProbeCase[] = [
      { startsIn: 30 },
      { startsIn: 24 },
      { startsIn: 23.9 },
      { startsIn: 10 },
      { startsIn: 2, settledMinor: 30_000 },
      { startsIn: 0 },
      { startsIn: 2, free: 'closure' },
      { startsIn: -0.5, free: 'outside_hours' },
      { startsIn: -1, free: 'closure' },
      { startsIn: 5, status: 'held' },
    ]
    const previews = await probe('cancel', cases)
    expect(previews.map(fee)).toEqual([
      {
        allowed: true,
        reason: null,
        feeMinor: 0,
        tierBeforeStartMinutes: null,
        free: null,
        debtMinor: 0,
        refundMinor: 0,
      },
      // Exactly 24 h before: the "< 24 h" tier does not apply yet.
      {
        allowed: true,
        reason: null,
        feeMinor: 0,
        tierBeforeStartMinutes: null,
        free: null,
        debtMinor: 0,
        refundMinor: 0,
      },
      {
        allowed: true,
        reason: null,
        feeMinor: 7500,
        tierBeforeStartMinutes: 1440,
        free: null,
        debtMinor: 7500,
        refundMinor: 0,
      },
      {
        allowed: true,
        reason: null,
        feeMinor: 15_000,
        tierBeforeStartMinutes: 720,
        free: null,
        debtMinor: 15_000,
        refundMinor: 0,
      },
      // Paid: the fee comes out of the settled amount, the rest is refunded.
      {
        allowed: true,
        reason: null,
        feeMinor: 22_500,
        tierBeforeStartMinutes: 360,
        free: null,
        debtMinor: 0,
        refundMinor: 7500,
      },
      {
        allowed: false,
        reason: 'started',
        feeMinor: 0,
        tierBeforeStartMinutes: null,
        free: null,
        debtMinor: 0,
        refundMinor: 0,
      },
      {
        allowed: true,
        reason: null,
        feeMinor: 0,
        tierBeforeStartMinutes: null,
        free: 'closure',
        debtMinor: 0,
        refundMinor: 0,
      },
      {
        allowed: true,
        reason: null,
        feeMinor: 0,
        tierBeforeStartMinutes: null,
        free: 'outside_hours',
        debtMinor: 0,
        refundMinor: 0,
      },
      // A flagged booking that has ended is past cancelling.
      {
        allowed: false,
        reason: 'started',
        feeMinor: 0,
        tierBeforeStartMinutes: null,
        free: null,
        debtMinor: 0,
        refundMinor: 0,
      },
      {
        allowed: false,
        reason: 'not_active',
        feeMinor: 0,
        tierBeforeStartMinutes: null,
        free: null,
        debtMinor: 0,
        refundMinor: 0,
      },
    ])
    expect(previews.map(adds)).toEqual([false, false, true, true, true, false, false, false, false, false])
  })

  it('offers the waiver to the centre admin only, and only when there is a fee', async () => {
    const admin: FeeViewer = { centreAdmin: true, mayRefund: true }
    const waiver = pick(['waivable', 'refundAllowed'])
    expect(
      (
        await probe('cancel', [
          { startsIn: 10 },
          { startsIn: 10, viewer: admin },
          { startsIn: 30, viewer: admin },
          { startsIn: 2, free: 'closure', viewer: admin },
        ])
      ).map(waiver),
    ).toEqual([
      { waivable: false, refundAllowed: false },
      { waivable: true, refundAllowed: true },
      { waivable: false, refundAllowed: true },
      { waivable: false, refundAllowed: true },
    ])
  })

  it('moves a confirmed booking that has not ended, never a hold, an ended or an inactive one', async () => {
    expect(
      await probe('move', [
        { startsIn: 5 },
        { startsIn: -0.5, status: 'confirmed_paid' },
        { startsIn: -1 },
        { startsIn: 5, status: 'held' },
        { startsIn: 5, status: 'checked_in' },
        { startsIn: 5, status: 'cancelled' },
        { startsIn: 5, origin: 'imported_history' },
      ]),
    ).toEqual([null, null, 'ended', 'held', 'not_active', 'not_active', 'not_active'])
  })
})
