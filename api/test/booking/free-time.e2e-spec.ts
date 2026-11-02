import { Body, Controller, HttpCode, INestApplication, Module, Post } from '@nestjs/common'
import request from 'supertest'

import { Public } from '../../src/auth/authentication/public.decorator'
import { nearestStartsOf, spaceOf } from '../../src/booking/availability/alternatives'
import { dayStateOf, freeStartsOf, freeTimeOf, runsOf } from '../../src/booking/availability/free-time'
import { slotGridOf } from '../../src/booking/availability/slot-grid'
import { blocksTime, BookingStatusValue } from '../../src/booking/bookings/booking-status'
import { instantAt } from '../../src/catalogue/availability/local-time'
import { Needs } from '../../src/tenancy/needs.decorator'
import { createTestApp } from '../create-app'
import { centreUrl, seedTestCentres } from '../utils/centre.utils'

const PROBE_PATH = '/free-time-probe'
const TZ = 'Europe/Prague'

type Range = [string, string]
interface ProbeResource {
  resourceId: string
  open: Range[]
  closures?: Range[]
  /** Defaults to `open` minus nothing. */
  bookable?: Range[]
}
interface ProbeBooking {
  resourceId: string
  startsAt: string
  endsAt: string
  status: BookingStatusValue
  holdExpiresAt?: string
  origin?: 'native' | 'imported' | 'imported_history'
}
interface ProbeDay {
  dates: string[]
  date: string
  slotMinutes: number
  now: string
  minutes: number
  resources: ProbeResource[]
  bookings?: ProbeBooking[]
}

const range = ([startsAt, endsAt]: Range) => ({ startsAt: new Date(startsAt), endsAt: new Date(endsAt) })

/** Every date of `body.dates` as the free-time core sees it (the resolver's rows built from the body). */
function daysOf(body: ProbeDay) {
  const now = new Date(body.now)
  const availability = body.dates.flatMap((date) =>
    body.resources.map((r) => ({
      resourceId: r.resourceId,
      date,
      inSeason: r.open.length > 0,
      open: r.open
        .map(range)
        .filter((x) => x.startsAt >= instantAt(date, 0, TZ) && x.endsAt <= instantAt(date, 1440, TZ)),
      closures: (r.closures ?? []).map((c) => ({ ...range(c), closureId: 'c', reasonKind: 'repair' as const })),
      bookable: (r.bookable ?? r.open)
        .map(range)
        .filter((x) => x.startsAt >= instantAt(date, 0, TZ) && x.endsAt <= instantAt(date, 1440, TZ)),
    })),
  )
  const bookings = (body.bookings ?? [])
    .map((b) => ({
      resourceId: b.resourceId,
      startsAt: new Date(b.startsAt),
      endsAt: new Date(b.endsAt),
      status: b.status,
      holdExpiresAt: b.holdExpiresAt === undefined ? null : new Date(b.holdExpiresAt),
      origin: b.origin ?? 'native',
    }))
    .filter((b) => blocksTime(b, now))
  return body.dates.map((date) =>
    freeTimeOf(date, availability, bookings, { slotMinutes: body.slotMinutes, now, tz: TZ }),
  )
}

/** Spec-local: the pure free-time core (design §2.9–2.11) behind a route, as the local-time spec probes its conversions. */
@Public()
@Needs.core()
@Controller(PROBE_PATH.slice(1))
class FreeTimeProbeController {
  @Post('day')
  @HttpCode(200)
  day(@Body() body: ProbeDay) {
    const day = daysOf(body).find((d) => d.date === body.date)
    if (!day) throw new Error('The date is not among the dates.')
    const freeCount = freeStartsOf(day, body.minutes).length
    const today =
      new Date(body.now).toISOString() < instantAt(body.date, 0, TZ).toISOString() ? '2000-01-01' : body.date
    return {
      state: dayStateOf(day, freeCount, { today, withinHorizon: () => true, now: new Date(body.now) }),
      span: day.span,
      runs: day.resources.map((r) => ({ resourceId: r.resourceId, runs: runsOf(day, r) })),
      freeStarts: freeStartsOf(day, body.minutes).map((s) => ({
        startsAt: day.slots[s.index]?.startsAt,
        resourceIds: s.resourceIds,
      })),
    }
  }

  @Post('grid')
  @HttpCode(200)
  grid(@Body() body: ProbeDay) {
    const day = daysOf(body).find((d) => d.date === body.date)
    if (!day) throw new Error('The date is not among the dates.')
    return slotGridOf(day, body.minutes, new Date(body.now)).map((row) =>
      row.map((chip) => `${String(chip.startMinute)}:${chip.state}:${chip.resourceIds.join('+')}`),
    )
  }

  @Post('alternatives')
  @HttpCode(200)
  alternatives(@Body() body: ProbeDay) {
    const days = daysOf(body)
    const [from = body.date] = body.dates
    const to = body.dates.at(-1) ?? body.date
    const chosen = days.find((d) => d.date === body.date)
    if (!chosen) throw new Error('The date is not among the dates.')
    return {
      nearest: nearestStartsOf(body.date, days, { minutes: body.minutes, from, to }),
      space: spaceOf(chosen, body.minutes),
    }
  }
}

@Module({ controllers: [FreeTimeProbeController] })
class FreeTimeProbeModule {}

/** Prague wall time on `date` as an ISO instant. */
const at = (date: string, hhmm: string): string => {
  const [h = 0, m = 0] = hhmm.split(':').map(Number)
  return instantAt(date, h * 60 + m, TZ).toISOString()
}
const hours = (date: string, from: string, to: string): Range => [at(date, from), at(date, to)]

const MON = '2026-11-02'
const TUE = '2026-11-03'
const WED = '2026-11-04'

/** Customer-booking design §2.9–2.11 (ADR draft E): free time, the chip grid and the alternatives. */
describe('free time (customer-booking T2)', () => {
  let app: INestApplication

  beforeAll(async () => {
    app = await createTestApp({ imports: [FreeTimeProbeModule] })
    await seedTestCentres(app)
  })

  afterAll(async () => {
    await app.close()
  })

  const probe = async (path: string, body: ProbeDay) =>
    (
      await request(app.getHttpServer())
        .post(centreUrl('jih', `${PROBE_PATH}/${path}`))
        .send(body)
        .expect(200)
    ).body as unknown

  const base = (overrides: Partial<ProbeDay> = {}): ProbeDay => ({
    dates: [TUE],
    date: TUE,
    slotMinutes: 30,
    now: at(MON, '09:00'),
    minutes: 30,
    resources: [{ resourceId: 'k1', open: [hours(TUE, '07:00', '22:00')] }],
    ...overrides,
  })

  it('cuts runs into free, booked, past and closed: closures, the season and now', async () => {
    const body = base({
      dates: [MON],
      date: MON,
      now: at(MON, '10:00'),
      resources: [
        {
          resourceId: 'k1',
          open: [hours(MON, '07:00', '22:00')],
          closures: [hours(MON, '12:00', '13:00')],
          bookable: [hours(MON, '10:00', '12:00'), hours(MON, '13:00', '22:00')],
        },
        // Out of season: nothing open (RES-3).
        { resourceId: 'k2', open: [] },
      ],
      bookings: [
        { resourceId: 'k1', startsAt: at(MON, '08:00'), endsAt: at(MON, '09:00'), status: 'completed' },
        { resourceId: 'k1', startsAt: at(MON, '14:00'), endsAt: at(MON, '15:00'), status: 'confirmed_unpaid' },
        { resourceId: 'k1', startsAt: at(MON, '21:30'), endsAt: at(MON, '22:00'), status: 'confirmed_unpaid' },
      ],
    })
    expect(await probe('day', body)).toMatchObject({
      span: { first: 14, last: 43 },
      runs: [
        {
          resourceId: 'k1',
          runs: [
            { kind: 'past', startMinute: 420, endMinute: 480 },
            { kind: 'booked', startMinute: 480, endMinute: 540 },
            { kind: 'past', startMinute: 540, endMinute: 600 },
            { kind: 'free', startMinute: 600, endMinute: 720 },
            { kind: 'closed', startMinute: 720, endMinute: 780 },
            { kind: 'free', startMinute: 780, endMinute: 840 },
            { kind: 'booked', startMinute: 840, endMinute: 900 },
            { kind: 'free', startMinute: 900, endMinute: 1290 },
            { kind: 'booked', startMinute: 1290, endMinute: 1320 },
          ],
        },
        { resourceId: 'k2', runs: [{ kind: 'closed', startMinute: 420, endMinute: 1320 }] },
      ],
    })
  })

  it('frees a stale hold, a cancelled or expired booking and imported history; a live hold blocks', async () => {
    const body = base({
      minutes: 60,
      resources: [{ resourceId: 'k1', open: [hours(TUE, '18:00', '20:00')] }],
      bookings: [
        // Stale: held, its expiry passed (design §2.1 effective status).
        {
          resourceId: 'k1',
          startsAt: at(TUE, '18:00'),
          endsAt: at(TUE, '18:30'),
          status: 'held',
          holdExpiresAt: at(MON, '08:59'),
        },
        { resourceId: 'k1', startsAt: at(TUE, '18:30'), endsAt: at(TUE, '19:00'), status: 'cancelled' },
        { resourceId: 'k1', startsAt: at(TUE, '18:30'), endsAt: at(TUE, '19:00'), status: 'expired' },
        {
          resourceId: 'k1',
          startsAt: at(TUE, '18:00'),
          endsAt: at(TUE, '19:00'),
          status: 'completed',
          origin: 'imported_history',
        },
        {
          resourceId: 'k1',
          startsAt: at(TUE, '19:30'),
          endsAt: at(TUE, '20:00'),
          status: 'held',
          holdExpiresAt: at(MON, '09:15'),
        },
      ],
    })
    expect(await probe('day', body)).toEqual({
      state: 'free',
      span: { first: 36, last: 39 },
      runs: [
        {
          resourceId: 'k1',
          runs: [
            { kind: 'free', startMinute: 1080, endMinute: 1170 },
            { kind: 'booked', startMinute: 1170, endMinute: 1200 },
          ],
        },
      ],
      // 60 minutes need two free slots: 18:00 and 18:30 (19:00 runs into the live hold).
      freeStarts: [
        { startsAt: at(TUE, '18:00'), resourceIds: ['k1'] },
        { startsAt: at(TUE, '18:30'), resourceIds: ['k1'] },
      ],
    })
  })

  it('counts free start times for a length over every court, each start once', async () => {
    const body = base({
      resources: [
        { resourceId: 'k1', open: [hours(TUE, '18:00', '19:00')] },
        { resourceId: 'k2', open: [hours(TUE, '18:30', '19:30')] },
      ],
    })
    expect(await probe('day', body)).toMatchObject({
      freeStarts: [
        { startsAt: at(TUE, '18:00'), resourceIds: ['k1'] },
        { startsAt: at(TUE, '18:30'), resourceIds: ['k1', 'k2'] },
        { startsAt: at(TUE, '19:00'), resourceIds: ['k2'] },
      ],
    })
    expect(await probe('day', { ...body, minutes: 60 })).toMatchObject({
      freeStarts: [
        { startsAt: at(TUE, '18:00'), resourceIds: ['k1'] },
        { startsAt: at(TUE, '18:30'), resourceIds: ['k2'] },
      ],
    })
  })

  it('keeps the grid on the wall clock across the DST nights (2026-10-25, 2027-03-28)', async () => {
    const autumn = '2026-10-25'
    const spring = '2027-03-28'
    const allDay = (date: string, now: string): ProbeDay =>
      base({ dates: [date], date, now, resources: [{ resourceId: 'k1', open: [hours(date, '00:00', '24:00')] }] })
    // 7:00 on the 25-hour day is 06:00Z (CET); the doubled 2:30–3:00 slot is never free.
    const fall = (await probe('day', allDay(autumn, '2026-10-01T00:00:00.000Z'))) as {
      freeStarts: { startsAt: string }[]
    }
    expect(fall.freeStarts).toHaveLength(47)
    expect(fall.freeStarts.map((s) => s.startsAt)).toContain('2026-10-25T06:00:00.000Z')
    expect(fall.freeStarts.map((s) => s.startsAt)).not.toContain('2026-10-25T00:30:00.000Z')
    // The missing 2:00–3:00 hour: its two wall slots are never free; 3:00 is 01:00Z (CEST).
    const spr = (await probe('day', allDay(spring, '2027-03-01T00:00:00.000Z'))) as {
      freeStarts: { startsAt: string }[]
    }
    expect(spr.freeStarts).toHaveLength(46)
    expect(spr.freeStarts.map((s) => s.startsAt).slice(3, 5)).toEqual([
      '2027-03-28T00:30:00.000Z',
      '2027-03-28T01:00:00.000Z',
    ])
    // Opening hours on the DST days: 7:00–22:00 local is 30 starts on both.
    for (const [date, now] of [
      [autumn, '2026-10-01T00:00:00.000Z'],
      [spring, '2027-03-01T00:00:00.000Z'],
    ] as const) {
      const day = (await probe(
        'day',
        base({ dates: [date], date, now, resources: [{ resourceId: 'k1', open: [hours(date, '07:00', '22:00')] }] }),
      )) as {
        freeStarts: { startsAt: string }[]
      }
      expect(day.freeStarts).toHaveLength(30)
      expect(day.freeStarts[0]?.startsAt).toBe(at(date, '07:00'))
    }
  })

  it('aligns chip rows to four slots from midnight, places taken and none chips, trims empty rows', async () => {
    const body = base({
      resources: [
        { resourceId: 'k1', open: [hours(TUE, '07:00', '10:00')] },
        { resourceId: 'k2', open: [hours(TUE, '07:00', '10:00')] },
      ],
      bookings: [
        { resourceId: 'k1', startsAt: at(TUE, '07:00'), endsAt: at(TUE, '08:00'), status: 'confirmed_paid' },
        { resourceId: 'k2', startsAt: at(TUE, '07:00'), endsAt: at(TUE, '07:30'), status: 'confirmed_paid' },
      ],
    })
    expect(await probe('grid', body)).toEqual([
      ['360:none:', '390:none:', '420:taken:', '450:free:k2'],
      ['480:free:k1+k2', '510:free:k1+k2', '540:free:k1+k2', '570:free:k1+k2'],
    ])
    // 60 minutes: 9:30 would end after the span (none); 7:00 has no court free for an hour (taken).
    expect(await probe('grid', { ...body, minutes: 60 })).toEqual([
      ['360:none:', '390:none:', '420:taken:', '450:free:k2'],
      ['480:free:k1+k2', '510:free:k1+k2', '540:free:k1+k2', '570:none:'],
    ])
    // A 60-minute-slot activity (Tenis): rows of four hours from midnight.
    const tenis = base({
      slotMinutes: 60,
      minutes: 60,
      resources: [{ resourceId: 't1', open: [hours(TUE, '07:00', '13:00')] }],
    })
    expect(await probe('grid', tenis)).toEqual([
      ['240:none:', '300:none:', '360:none:', '420:free:t1'],
      ['480:free:t1', '540:free:t1', '600:free:t1', '660:free:t1'],
      ['720:free:t1', '780:none:', '840:none:', '900:none:'],
    ])
  })

  it('starts today at the row containing now: past chips are placeholders', async () => {
    const body = base({
      dates: [MON],
      date: MON,
      now: at(MON, '09:10'),
      resources: [{ resourceId: 'k1', open: [hours(MON, '07:00', '12:00')], bookable: [hours(MON, '09:10', '12:00')] }],
    })
    expect(await probe('grid', body)).toEqual([
      ['480:none:', '510:none:', '540:none:', '570:free:k1'],
      ['600:free:k1', '630:free:k1', '660:free:k1', '690:free:k1'],
    ])
    expect(
      await probe('grid', {
        ...body,
        now: at(MON, '12:00'),
        resources: [{ resourceId: 'k1', open: [hours(MON, '07:00', '12:00')], bookable: [] }],
      }),
    ).toEqual([])
  })

  it('closes a day whose every court is under a closure; the span still draws the open hours', async () => {
    const body = base({
      resources: ['k1', 'k2'].map((resourceId) => ({
        resourceId,
        open: [hours(TUE, '07:00', '22:00')],
        closures: [hours(TUE, '07:00', '22:00')],
        bookable: [],
      })),
    })
    expect(await probe('day', body)).toMatchObject({
      state: 'closed',
      span: { first: 14, last: 43 },
      runs: [
        { resourceId: 'k1', runs: [{ kind: 'closed', startMinute: 420, endMinute: 1320 }] },
        { resourceId: 'k2', runs: [{ kind: 'closed', startMinute: 420, endMinute: 1320 }] },
      ],
      freeStarts: [],
    })
    expect(await probe('grid', body)).toEqual([])
  })

  it('places no taken chip under a partial closure: those starts are placeholders', async () => {
    const body = base({
      resources: [
        {
          resourceId: 'k1',
          open: [hours(TUE, '07:00', '10:00')],
          closures: [hours(TUE, '08:00', '09:00')],
          bookable: [hours(TUE, '07:00', '08:00'), hours(TUE, '09:00', '10:00')],
        },
      ],
    })
    expect(await probe('grid', body)).toEqual([
      ['360:none:', '390:none:', '420:free:k1', '450:free:k1'],
      ['480:none:', '510:none:', '540:free:k1', '570:free:k1'],
    ])
    // A sold-out day around the closure stays sold out: the booked time is still in play.
    const full = {
      ...body,
      resources: [{ ...body.resources[0], bookable: [] } as ProbeResource],
      bookings: [
        { resourceId: 'k1', startsAt: at(TUE, '07:00'), endsAt: at(TUE, '08:00'), status: 'confirmed_unpaid' as const },
        { resourceId: 'k1', startsAt: at(TUE, '09:00'), endsAt: at(TUE, '10:00'), status: 'confirmed_unpaid' as const },
      ],
    }
    expect(await probe('day', full)).toMatchObject({ state: 'sold_out', freeStarts: [] })
    expect(await probe('grid', full)).toEqual([
      ['360:none:', '390:none:', '420:taken:', '450:taken:'],
      ['480:none:', '510:none:', '540:taken:', '570:taken:'],
    ])
  })

  it('closes today after its last start, earlier bookings included (not sold out)', async () => {
    const today = base({
      dates: [MON],
      date: MON,
      now: at(MON, '22:10'),
      resources: [{ resourceId: 'k1', open: [hours(MON, '07:00', '22:00')], bookable: [] }],
      bookings: [
        { resourceId: 'k1', startsAt: at(MON, '20:00'), endsAt: at(MON, '22:00'), status: 'confirmed_unpaid' },
      ],
    })
    expect(await probe('day', today)).toMatchObject({ state: 'closed', freeStarts: [] })
    // 21:45: the last booking is under way, nothing can start any more.
    expect(await probe('day', { ...today, now: at(MON, '21:45') })).toMatchObject({ state: 'closed' })
    // 19:00 with the evening booked and the rest past: still sold out.
    expect(await probe('day', { ...today, now: at(MON, '19:00') })).toMatchObject({ state: 'sold_out' })
  })

  it('walks the nearest free times by distance, earlier day first, 2 per day, 3 in total', async () => {
    const dates = ['2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05', '2026-11-06']
    const open = dates.map((d) => hours(d, '18:00', '20:00'))
    const full = (d: string): ProbeBooking => ({
      resourceId: 'k1',
      startsAt: at(d, '18:00'),
      endsAt: at(d, '20:00'),
      status: 'confirmed_unpaid',
    })
    const body = base({
      dates,
      date: WED,
      now: at(MON, '07:00'),
      minutes: 60,
      resources: [{ resourceId: 'k1', open }],
      bookings: [full(WED), full('2026-11-05'), { ...full(TUE), endsAt: at(TUE, '19:00') }],
    })
    expect(await probe('alternatives', body)).toEqual({
      nearest: [
        { date: TUE, startMinute: 1140, startsAt: at(TUE, '19:00'), resourceId: 'k1' },
        // Distance 2: Monday before Friday; two per day, so Friday is not reached.
        { date: MON, startMinute: 1080, startsAt: at(MON, '18:00'), resourceId: 'k1' },
        { date: MON, startMinute: 1110, startsAt: at(MON, '18:30'), resourceId: 'k1' },
      ],
      space: { freeCount: 0, firstStartMinutes: [] },
    })
    // A day with space lists its count and its first four starts.
    expect(await probe('alternatives', { ...body, date: MON })).toMatchObject({
      space: { freeCount: 3, firstStartMinutes: [1080, 1110, 1140] },
    })
  })
})
