import { Body, Controller, HttpCode, INestApplication, Module, Post } from '@nestjs/common'
import request from 'supertest'

import { Public } from '../../src/auth/authentication/public.decorator'
import { BookingStatusValue } from '../../src/booking/bookings/booking-status'
import { attentionOf, paymentOf } from '../../src/booking/calendar/attention'
import { minutesOf, spanOf } from '../../src/booking/calendar/grid-span'
import { instantAt } from '../../src/catalogue/availability/local-time'
import { Needs } from '../../src/tenancy/needs.decorator'
import { createTestApp } from '../create-app'
import { centreUrl, seedTestCentres } from '../utils/centre.utils'

const PROBE_PATH = '/calendar-attention-probe'
const TZ = 'Europe/Prague'
const DAY = '2026-11-03'

type Range = [string, string]
interface ProbeBlock {
  status: BookingStatusValue
  origin?: 'native' | 'imported' | 'imported_history'
  holdExpiresAt?: string
  from: string
  to: string
  /** null: no resolver row for the resource that day. */
  open: Range[] | null
  closures?: Range[]
  outstandingMinor?: number
  pendingBenefit?: boolean
  now?: string
}

/** Prague wall time on the probe's day. */
const at = (hhmm: string): Date => {
  const [h = 0, m = 0] = hhmm.split(':').map(Number)
  return instantAt(DAY, h * 60 + m, TZ)
}
const range = ([from, to]: Range) => ({ startsAt: at(from), endsAt: at(to) })

/** Spec-local: the pure attention and grid-span helpers (reception-calendar design §2.2, §2.6, plan P1) behind a route. */
@Public()
@Needs.core()
@Controller(PROBE_PATH.slice(1))
class CalendarAttentionProbeController {
  @Post('attention')
  @HttpCode(200)
  attention(@Body() blocks: ProbeBlock[]) {
    return blocks.map((b) =>
      attentionOf(
        {
          status: b.status,
          origin: b.origin ?? 'native',
          holdExpiresAt: b.holdExpiresAt === undefined ? null : at(b.holdExpiresAt),
          startsAt: at(b.from),
          endsAt: at(b.to),
        },
        b.open === null ? null : { open: b.open.map(range), closures: (b.closures ?? []).map(range) },
        b.outstandingMinor ?? 0,
        b.pendingBenefit ?? false,
        at(b.now ?? '12:00'),
      ),
    )
  }

  @Post('payment')
  @HttpCode(200)
  payment(@Body() pairs: [number, number][]) {
    return pairs.map(([total, settled]) => paymentOf(total, settled))
  }

  @Post('span')
  @HttpCode(200)
  span(@Body() body: { ranges: Range[] }) {
    return { span: spanOf(body.ranges.flatMap((r) => minutesOf(range(r), DAY, TZ) ?? [])) }
  }
}

@Module({ controllers: [CalendarAttentionProbeController] })
class CalendarAttentionProbeModule {}

const OPEN: Range[] = [['07:00', '22:00']]

/** Reception-calendar design §2.2 (precedence), §2.6, plan P1: the block's one mark and the span, pure. */
describe('calendar attention (reception-calendar T2)', () => {
  let app: INestApplication

  beforeAll(async () => {
    app = await createTestApp({ imports: [CalendarAttentionProbeModule] })
    await seedTestCentres(app)
  })

  afterAll(async () => {
    await app.close()
  })

  const probe = async (path: string, body: object) =>
    (
      await request(app.getHttpServer())
        .post(centreUrl('jih', `${PROBE_PATH}/${path}`))
        .send(body)
        .expect(200)
    ).body as unknown

  it('marks the first that applies: no-show, closure, outside hours, unpaid, none', async () => {
    const unpaid = { status: 'confirmed_unpaid' as const, from: '18:00', to: '19:00', outstandingMinor: 30_000 }
    const closure: Range[] = [['17:30', '18:30']]
    expect(
      await probe('attention', [
        // no_show beats everything, even a closure and a day closed since.
        { ...unpaid, status: 'no_show', open: null, closures: closure },
        // closure beats outside hours and unpaid.
        { ...unpaid, open: [['07:00', '12:00']], closures: closure },
        // a closure that only touches the booking does not overlap it.
        { ...unpaid, open: OPEN, closures: [['17:00', '18:00']] },
        // outside hours: partly outside, wholly outside, nothing open that day.
        { ...unpaid, open: [['07:00', '18:30']] },
        { ...unpaid, open: [['07:00', '12:00']] },
        { ...unpaid, open: null },
        // adjacent open ranges are one stretch.
        {
          ...unpaid,
          open: [
            ['07:00', '18:30'],
            ['18:30', '22:00'],
          ],
        },
        // unpaid: something outstanding; none when paid.
        { ...unpaid, open: OPEN, outstandingMinor: 0 },
        // played, checked in: still flagged when owed.
        { ...unpaid, status: 'completed', open: OPEN },
        { ...unpaid, status: 'checked_in', open: OPEN, outstandingMinor: 0 },
      ]),
    ).toEqual([
      'no_show',
      'closure',
      'unpaid',
      'outside_hours',
      'outside_hours',
      'outside_hours',
      'unpaid',
      null,
      'unpaid',
      null,
    ])
  })

  it('verify_benefit: after no_show, closure and outside_hours, before unpaid, on confirmed bookings only, past ones too', async () => {
    const waiting = { from: '18:00', to: '19:00', outstandingMinor: 30_000, pendingBenefit: true }
    expect(
      await probe('attention', [
        { ...waiting, status: 'confirmed_unpaid', open: OPEN },
        { ...waiting, status: 'confirmed_paid', open: OPEN },
        // past, and still waiting.
        { ...waiting, status: 'confirmed_unpaid', open: OPEN, now: '20:00' },
        { ...waiting, status: 'no_show', open: OPEN },
        { ...waiting, status: 'confirmed_unpaid', open: OPEN, closures: [['18:00', '19:00']] },
        { ...waiting, status: 'confirmed_unpaid', open: null },
        // nothing outstanding changes nothing: the cards still wait.
        { ...waiting, status: 'confirmed_unpaid', open: OPEN, outstandingMinor: 0 },
        // a use that is left over on a booking the desk has dealt with no longer asks.
        { ...waiting, status: 'checked_in', open: OPEN },
        { ...waiting, status: 'completed', origin: 'imported_history', open: OPEN },
      ]),
    ).toEqual([
      'verify_benefit',
      'verify_benefit',
      'verify_benefit',
      'no_show',
      'closure',
      'outside_hours',
      'verify_benefit',
      'unpaid',
      null,
    ])
  })

  it('never asks for money on a live hold, and leaves imported history and inactive rows unmarked', async () => {
    const base = { from: '18:00', to: '19:00', outstandingMinor: 30_000 }
    expect(
      await probe('attention', [
        { ...base, status: 'held', holdExpiresAt: '12:10', open: OPEN },
        // a live hold under a closure is still flagged (it blocks the time).
        { ...base, status: 'held', holdExpiresAt: '12:10', open: OPEN, closures: [['18:00', '19:00']] },
        { ...base, status: 'held', holdExpiresAt: '11:50', open: OPEN },
        { ...base, status: 'completed', origin: 'imported_history', open: null },
        { ...base, status: 'no_show', origin: 'imported_history', open: OPEN },
        { ...base, status: 'cancelled', open: OPEN },
        { ...base, status: 'confirmed_paid', origin: 'imported', open: OPEN },
      ]),
    ).toEqual([null, 'closure', null, null, null, null, 'unpaid'])
  })

  it('states payment from the total and the settled amount', async () => {
    expect(
      await probe('payment', [
        [30_000, 0],
        [40_000, 30_000],
        [30_000, 30_000],
        [30_000, 50_000],
        [0, 0],
      ]),
    ).toEqual([
      { state: 'unpaid', outstandingMinor: 30_000 },
      { state: 'partly_paid', outstandingMinor: 10_000 },
      { state: 'paid', outstandingMinor: 0 },
      { state: 'paid', outstandingMinor: 0 },
      { state: 'paid', outstandingMinor: 0 },
    ])
  })

  it('spans what is shown, rounded out to half hours; nothing shown is no span', async () => {
    expect(
      await probe('span', {
        ranges: [
          ['07:15', '12:00'],
          ['14:00', '21:40'],
        ],
      }),
    ).toEqual({ span: { startMinute: 420, endMinute: 1320 } })
    expect(await probe('span', { ranges: [['06:00', '24:00']] })).toEqual({
      span: { startMinute: 360, endMinute: 1440 },
    })
    expect(await probe('span', { ranges: [] })).toEqual({ span: null })
  })
})
