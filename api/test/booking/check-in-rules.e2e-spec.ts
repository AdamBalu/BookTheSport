import { Body, Controller, HttpCode, INestApplication, Module, Post } from '@nestjs/common'
import request from 'supertest'

import { Public } from '../../src/auth/authentication/public.decorator'
import { BookingStatusValue } from '../../src/booking/bookings/booking-status'
import { CheckInReason } from '../../src/booking/check-in/check-in-reasons.port'
import { CheckInModeValue, checkInState, needsCheckIn, undoState } from '../../src/booking/check-in/check-in-rules'
import { documentFindings, DocumentMembership, paymentReasons } from '../../src/booking/check-in/reason-rules'
import { Needs } from '../../src/tenancy/needs.decorator'
import { createTestApp } from '../create-app'
import { centreUrl, seedTestCentres } from '../utils/centre.utils'

const PROBE_PATH = '/check-in-rules-probe'
/** Tuesday 10 November 2026, 10:00 at jih (CET). */
const NOW = new Date('2026-11-10T09:00:00.000Z')
const MINUTE_MS = 60_000
const PRAGUE = 'Europe/Prague'
const DATE = '2026-11-10'

interface StateCase {
  status?: BookingStatusValue
  origin?: 'native' | 'imported' | 'imported_history'
  holdExpiresAt?: string
  mode?: CheckInModeValue
  /** Minutes from NOW. */
  startsIn: number
}

const startOf = (minutes: number) => new Date(NOW.getTime() + minutes * MINUTE_MS)

/** Spec-local: the pure check-in rules (check-in design §2.2, §2.3, §2.6) behind a route, as the probe specs do. */
@Public()
@Needs.core()
@Controller(PROBE_PATH.slice(1))
class CheckInRulesProbeController {
  @Post('state')
  @HttpCode(200)
  state(@Body() cases: StateCase[]) {
    return cases.map((c) =>
      checkInState(
        {
          status: c.status ?? 'confirmed_unpaid',
          origin: c.origin ?? 'native',
          holdExpiresAt: c.holdExpiresAt ? new Date(c.holdExpiresAt) : null,
          startsAt: startOf(c.startsIn),
        },
        c.mode ?? 'when_needed',
        NOW,
      ),
    )
  }

  @Post('needs')
  @HttpCode(200)
  needs(@Body() cases: { mode: CheckInModeValue; reasons: CheckInReason[] }[]) {
    return cases.map((c) => needsCheckIn(c.mode, c.reasons))
  }

  @Post('undo')
  @HttpCode(200)
  undo(@Body() cases: { status: BookingStatusValue; startsAt: string; now: string }[]) {
    return cases.map((c) => undoState({ status: c.status, startsAt: new Date(c.startsAt) }, PRAGUE, new Date(c.now)))
  }

  @Post('payment')
  @HttpCode(200)
  payment(@Body() cases: Parameters<typeof paymentReasons>[0][]) {
    return cases.map(paymentReasons)
  }

  @Post('document')
  @HttpCode(200)
  document(@Body() cases: DocumentMembership[][]) {
    return cases.map((memberships) => documentFindings(memberships, DATE))
  }
}

@Module({ controllers: [CheckInRulesProbeController] })
class CheckInRulesProbeModule {}

const STUDENTI = { groupId: 'g-studenti', groupName: 'Studenti' }
const SENIORI = { groupId: 'g-seniori', groupName: 'Senioři' }
const EMPTY_REASON = {
  amountMinor: null,
  payLater: null,
  groupId: null,
  groupName: null,
  date: null,
  membershipId: null,
  providerName: null,
  cards: null,
}
const NOTHING = { reasons: [], confirmations: [] }
const MEMBERSHIP_ID = 41
const membership = (
  source: DocumentMembership['source'],
  validFrom: string,
  validUntil: string | null,
  group = STUDENTI,
  id = MEMBERSHIP_ID,
): DocumentMembership => ({ id, ...group, source, membershipId: null, validFrom, validUntil })

/** Check-in design §2.2, §2.3, §2.6: pure, no database. */
describe('check-in rules (check-in T2)', () => {
  let app: INestApplication

  beforeAll(async () => {
    app = await createTestApp({ imports: [CheckInRulesProbeModule] })
    await seedTestCentres(app)
  })

  afterAll(async () => {
    await app.close()
  })

  const probe = async <T>(path: string, body: unknown[]) =>
    (
      await request(app.getHttpServer())
        .post(centreUrl('jih', `${PROBE_PATH}/${path}`))
        .send(body)
        .expect(200)
    ).body as T[]

  describe('checkInState', () => {
    const allowed = { allowed: true, reason: null, opensAt: null }
    const refused = (reason: string) => ({ allowed: false, reason, opensAt: null })

    it('opens 60 minutes before the start, with no upper bound', async () => {
      expect(
        await probe('state', [
          { startsIn: 61 },
          { startsIn: 60 },
          { startsIn: 0 },
          { startsIn: -600 },
          { startsIn: -10_000, status: 'confirmed_paid' },
        ]),
      ).toEqual([
        { allowed: false, reason: 'too_early', opensAt: startOf(1).toISOString() },
        allowed,
        allowed,
        allowed,
        allowed,
      ])
    })

    it('refuses by status, by origin and by mode, off first', async () => {
      expect(
        await probe('state', [
          { startsIn: 0, mode: 'off' },
          { startsIn: 0, mode: 'off', status: 'checked_in' },
          { startsIn: 0, mode: 'everyone' },
          { startsIn: 0, status: 'checked_in' },
          { startsIn: 0, status: 'completed' },
          { startsIn: 0, status: 'cancelled' },
          { startsIn: 0, status: 'no_show' },
          { startsIn: 0, status: 'expired' },
          { startsIn: 0, status: 'held', holdExpiresAt: '2026-11-10T10:00:00.000Z' },
          { startsIn: 0, status: 'held', holdExpiresAt: '2026-11-10T08:00:00.000Z' },
          { startsIn: 0, origin: 'imported' },
          { startsIn: 0, origin: 'imported_history' },
          { startsIn: 0, origin: 'imported_history', status: 'completed' },
          { startsIn: 120, status: 'checked_in' },
        ]),
      ).toEqual([
        refused('off'),
        refused('off'),
        allowed,
        refused('already_checked_in'),
        refused('completed'),
        refused('not_active'),
        refused('not_active'),
        refused('not_active'),
        refused('not_active'),
        refused('not_active'),
        allowed,
        refused('not_active'),
        refused('not_active'),
        refused('already_checked_in'),
      ])
    })
  })

  it('needsCheckIn follows the mode', async () => {
    const reason = { kind: 'debt', ...EMPTY_REASON, amountMinor: 100 }
    expect(
      await probe('needs', [
        { mode: 'everyone', reasons: [] },
        { mode: 'when_needed', reasons: [] },
        { mode: 'when_needed', reasons: [reason] },
        { mode: 'off', reasons: [reason] },
      ]),
    ).toEqual([true, false, true, false])
  })

  it('undoState allows an undo until the end of the local day of the booking, not 24 hours', async () => {
    const startsAt = '2026-11-10T17:00:00.000Z'
    expect(
      await probe('undo', [
        { status: 'confirmed_paid', startsAt, now: '2026-11-10T18:00:00.000Z' },
        { status: 'checked_in', startsAt, now: '2026-11-10T22:59:59.000Z' },
        { status: 'checked_in', startsAt, now: '2026-11-10T23:00:00.000Z' },
      ]),
    ).toEqual([
      { allowed: false, reason: 'not_checked_in' },
      { allowed: true, reason: null },
      { allowed: false, reason: 'day_over' },
    ])
  })

  it('paymentReasons names what is outstanding and what is owed, only above zero', async () => {
    const paid = { totalMinor: 30_000, settledMinor: 30_000, payLater: false, otherDebtMinor: 0 }
    expect(
      await probe('payment', [
        paid,
        { ...paid, settledMinor: 10_000, payLater: true },
        { ...paid, otherDebtMinor: 15_000 },
        { ...paid, totalMinor: 0, settledMinor: 30_000 },
      ]),
    ).toEqual([
      [],
      [{ kind: 'unpaid', ...EMPTY_REASON, amountMinor: 20_000, payLater: true }],
      [{ kind: 'debt', ...EMPTY_REASON, amountMinor: 15_000 }],
      [],
    ])
  })

  describe('documentFindings', () => {
    const expired = (date: string) => ({
      reasons: [{ kind: 'document_expired', ...EMPTY_REASON, ...STUDENTI, date, membershipId: MEMBERSHIP_ID }],
      confirmations: [],
    })
    const valid = (validUntil: string | null, group = STUDENTI) => ({
      reasons: [],
      confirmations: [{ kind: 'document_valid', ...group, validUntil }],
    })

    it('confirms a valid membership of any source but a claim, naming the latest end', async () => {
      expect(
        await probe('document', [
          [membership('desk_verified', '2026-09-01', '2026-12-31')],
          [membership('imported', '2026-09-01', '2026-11-10')],
          [membership('manual', '2026-11-10', null)],
          [membership('desk_verified', '2026-09-01', '2026-12-31'), membership('imported', '2026-09-01', '2027-06-30')],
          [membership('desk_verified', '2026-09-01', '2026-12-31'), membership('imported', '2026-09-01', null)],
          [
            membership('customer_claimed', '2026-09-01', '2027-06-30'),
            membership('membership', '2026-09-01', '2026-12-31'),
          ],
        ]),
      ).toEqual([
        valid('2026-12-31'),
        valid('2026-11-10'),
        valid(null),
        valid('2027-06-30'),
        valid(null),
        valid('2026-12-31'),
      ])
    })

    it('flags a valid claim as unverified, with the end of its validity', async () => {
      expect(
        await probe('document', [
          [membership('customer_claimed', '2026-09-01', '2026-12-31')],
          [membership('customer_claimed', '2026-09-01', null)],
        ]),
      ).toEqual([
        {
          reasons: [
            {
              kind: 'document_unverified',
              ...EMPTY_REASON,
              ...STUDENTI,
              date: '2026-12-31',
              membershipId: MEMBERSHIP_ID,
            },
          ],
          confirmations: [],
        },
        {
          reasons: [
            { kind: 'document_unverified', ...EMPTY_REASON, ...STUDENTI, date: null, membershipId: MEMBERSHIP_ID },
          ],
          confirmations: [],
        },
      ])
    })

    it('flags the latest expiry for 365 days, and ignores what starts later', async () => {
      expect(
        await probe('document', [
          [membership('desk_verified', '2026-01-01', '2026-11-09')],
          [membership('desk_verified', '2025-01-01', '2025-11-10')],
          [membership('desk_verified', '2025-01-01', '2025-11-09')],
          [membership('desk_verified', '2024-01-01', '2024-12-31'), membership('imported', '2025-01-01', '2026-06-30')],
          [membership('desk_verified', '2026-11-11', '2027-06-30')],
          [],
        ]),
      ).toEqual([expired('2026-11-09'), expired('2025-11-10'), NOTHING, expired('2026-06-30'), NOTHING, NOTHING])
    })

    it('names the membership the end comes from, and none that a membership product manages', async () => {
      const older = membership('desk_verified', '2024-01-01', '2024-12-31', STUDENTI, 7)
      const latest = membership('imported', '2025-01-01', '2026-06-30', STUDENTI, 8)
      const claims = [
        membership('customer_claimed', '2026-09-01', '2026-12-31', STUDENTI, 9),
        membership('customer_claimed', '2026-09-01', '2027-06-30', STUDENTI, 10),
      ]
      const managed = membership('membership', '2025-01-01', '2026-06-30', STUDENTI, 11)
      const importedMember = {
        ...membership('imported', '2025-01-01', '2026-06-30', STUDENTI, 12),
        membershipId: 'ab000000-0000-4000-8000-000000000001',
      }
      const findings = await probe<{ reasons: CheckInReason[] }>('document', [
        [older, latest],
        claims,
        [managed],
        [importedMember],
      ])
      expect(findings.map(({ reasons }) => reasons.map(({ kind, membershipId }) => ({ kind, membershipId })))).toEqual([
        [{ kind: 'document_expired', membershipId: 8 }],
        [{ kind: 'document_unverified', membershipId: 10 }],
        [{ kind: 'document_expired', membershipId: null }],
        [{ kind: 'document_expired', membershipId: null }],
      ])
    })

    it('answers per group, in the given order', async () => {
      expect(
        await probe('document', [
          [
            membership('imported', '2026-01-01', null, SENIORI),
            membership('desk_verified', '2026-01-01', '2026-10-01'),
          ],
        ]),
      ).toEqual([
        {
          reasons: [
            { kind: 'document_expired', ...EMPTY_REASON, ...STUDENTI, date: '2026-10-01', membershipId: MEMBERSHIP_ID },
          ],
          confirmations: [{ kind: 'document_valid', ...SENIORI, validUntil: null }],
        },
      ])
    })
  })
})
