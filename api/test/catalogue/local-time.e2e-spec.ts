import { Controller, Get, INestApplication, Module, Query } from '@nestjs/common'
import request from 'supertest'

import { Public } from '../../src/auth/authentication/public.decorator'
import {
  addDays,
  fromLocalDate,
  instantAt,
  isInSeason,
  localPartsOf,
  todayIn,
  toLocalDate,
  weekdayOf,
} from '../../src/catalogue/availability/local-time'
import { CentreContextStore } from '../../src/tenancy/centre-context.store'
import { Needs } from '../../src/tenancy/needs.decorator'
import { TenancyModule } from '../../src/tenancy/tenancy.module'
import { createTestApp } from '../create-app'
import { centreUrl, seedTestCentres } from '../utils/centre.utils'

const PROBE_PATH = '/local-time-probe'
const HOUR_MS = 3_600_000

/** Spec-local: the conversions as a centre-scoped request sees them, in the resolved centre's timezone. */
@Public()
@Needs.core()
@Controller(PROBE_PATH.slice(1))
class LocalTimeProbeController {
  constructor(private readonly centres: CentreContextStore) {}

  private get tz(): string {
    const centre = this.centres.get()
    if (!centre) throw new Error('The probe runs under a resolved centre.')
    return centre.timezone
  }

  /** The local day `date` as instants: 00:00, `minute` and 24:00. */
  @Get('day')
  day(@Query('date') date: string, @Query('minute') minute: string) {
    const startsAt = instantAt(date, 0, this.tz)
    const endsAt = instantAt(date, 1440, this.tz)
    const at = instantAt(date, Number(minute), this.tz)
    return {
      timezone: this.tz,
      startsAt,
      endsAt,
      hours: (endsAt.getTime() - startsAt.getTime()) / HOUR_MS,
      at,
      atParts: localPartsOf(at, this.tz),
      endParts: localPartsOf(endsAt, this.tz),
    }
  }

  /** Calendar arithmetic on local dates. */
  @Get('calendar')
  calendar(@Query('date') date: string, @Query('days') days: string, @Query('season') season: string) {
    const [start, end] = season.split('-').map(Number)
    return {
      plus: addDays(date, Number(days)),
      weekday: weekdayOf(date),
      inSeason: isInSeason(date, start ?? null, end ?? null),
      allYear: isInSeason(date, null, null),
      dbDate: fromLocalDate(date),
      roundTrip: toLocalDate(fromLocalDate(date)),
      today: todayIn(this.tz, new Date('2026-10-24T22:30:00.000Z')),
    }
  }

  /** What a conversion throws (T1 review): a date outside the calendar, or a zone that does not exist. */
  @Get('refusal')
  refusal(@Query('date') date: string, @Query('tz') tz?: string) {
    try {
      return { value: tz === undefined ? fromLocalDate(date) : instantAt(date, 0, tz) }
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) }
    }
  }
}

@Module({ imports: [TenancyModule], controllers: [LocalTimeProbeController] })
class LocalTimeProbeModule {}

/** Resources-opening-hours design §2.8 (ADR-0037 draft): the DST nights of 2026 in Europe/Prague (jih's timezone). */
describe('local-time (catalogue availability)', () => {
  let app: INestApplication

  beforeAll(async () => {
    app = await createTestApp({ imports: [LocalTimeProbeModule] })
    await seedTestCentres(app)
  })

  afterAll(async () => {
    await app.close()
  })

  const probe = (path: string, query: Record<string, string>) =>
    request(app.getHttpServer())
      .get(centreUrl('jih', `${PROBE_PATH}/${path}`))
      .query(query)
      .expect(200)

  it('makes 2026-03-29 a 23-hour day and resolves the missing 2:30 forward to 3:00', async () => {
    const res = await probe('day', { date: '2026-03-29', minute: '150' })
    expect(res.body).toEqual({
      timezone: 'Europe/Prague',
      startsAt: '2026-03-28T23:00:00.000Z',
      endsAt: '2026-03-29T22:00:00.000Z',
      hours: 23,
      at: '2026-03-29T01:00:00.000Z',
      atParts: { date: '2026-03-29', minute: 180 },
      endParts: { date: '2026-03-30', minute: 0 },
    })
  })

  it('makes 2026-10-25 a 25-hour day and resolves the ambiguous 2:30 to the earlier offset', async () => {
    const res = await probe('day', { date: '2026-10-25', minute: '150' })
    expect(res.body).toEqual({
      timezone: 'Europe/Prague',
      startsAt: '2026-10-24T22:00:00.000Z',
      endsAt: '2026-10-25T23:00:00.000Z',
      hours: 25,
      at: '2026-10-25T00:30:00.000Z',
      atParts: { date: '2026-10-25', minute: 150 },
      endParts: { date: '2026-10-26', minute: 0 },
    })
  })

  it('keeps an ordinary day at 24 hours with the offset of its season', async () => {
    const summer = await probe('day', { date: '2026-07-01', minute: '420' })
    expect(summer.body).toMatchObject({
      startsAt: '2026-06-30T22:00:00.000Z',
      hours: 24,
      at: '2026-07-01T05:00:00.000Z',
    })
    const winter = await probe('day', { date: '2026-12-01', minute: '1439' })
    expect(winter.body).toMatchObject({
      startsAt: '2026-11-30T23:00:00.000Z',
      hours: 24,
      at: '2026-12-01T22:59:00.000Z',
      atParts: { date: '2026-12-01', minute: 1439 },
    })
  })

  it('does calendar arithmetic on local dates, across months, years and DST', async () => {
    const res = await probe('calendar', { date: '2026-10-25', days: '8', season: '1001-430' })
    expect(res.body).toEqual({
      plus: '2026-11-02',
      weekday: 7,
      inSeason: true,
      allYear: true,
      dbDate: '2026-10-25T00:00:00.000Z',
      roundTrip: '2026-10-25',
      // 2026-10-24T22:30Z is already the 25th in Prague (UTC+2).
      today: '2026-10-25',
    })
    const newYear = await probe('calendar', { date: '2026-12-31', days: '1', season: '501-930' })
    expect(newYear.body).toMatchObject({ plus: '2027-01-01', weekday: 4, inSeason: false })
    const back = await probe('calendar', { date: '2026-03-01', days: '-1', season: '1001-430' })
    expect(back.body).toMatchObject({ plus: '2026-02-28', weekday: 7, inSeason: true })
  })

  it('wraps a season over the year end and reads 0229 as 0228 in a non-leap year', async () => {
    const wrap = async (date: string, season: string) =>
      (await probe('calendar', { date, days: '0', season })).body.inSeason as boolean
    expect(await wrap('2027-01-15', '1001-430')).toBe(true)
    expect(await wrap('2027-06-10', '1001-430')).toBe(false)
    expect(await wrap('2026-10-01', '1001-430')).toBe(true)
    expect(await wrap('2026-09-30', '1001-430')).toBe(false)
    expect(await wrap('2027-02-28', '101-229')).toBe(true)
    expect(await wrap('2028-02-29', '101-229')).toBe(true)
    expect(await wrap('2027-03-01', '101-229')).toBe(false)
    expect(await wrap('2027-02-28', '229-1231')).toBe(true)
    expect(await wrap('2027-02-27', '229-1231')).toBe(false)
  })

  it('refuses a month or year outside the calendar instead of rolling it over (T1 review)', async () => {
    const refusal = async (date: string) => (await probe('refusal', { date })).body as object
    expect(await refusal('2026-13-01')).toEqual({ error: '2026-13-01 is not a calendar date.' })
    expect(await refusal('2026-00-15')).toEqual({ error: '2026-00-15 is not a calendar date.' })
    expect(await refusal('2026-02-29')).toEqual({ error: '2026-02-29 is not a calendar date.' })
    expect(await refusal('0050-01-01')).toEqual({ value: '0050-01-01T00:00:00.000Z' })
    expect(await refusal('2028-02-29')).toEqual({ value: '2028-02-29T00:00:00.000Z' })
  })

  it('throws a clear error for a timezone that does not exist instead of an Invalid Date (T1 review)', async () => {
    const res = await probe('refusal', { date: '2026-10-30', tz: 'Mars/Olympus' })
    expect(res.body).toEqual({ error: '"Mars/Olympus" is not a known timezone.' })
  })
})
