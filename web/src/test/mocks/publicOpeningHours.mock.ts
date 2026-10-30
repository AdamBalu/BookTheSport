import { http, HttpResponse } from 'msw'

import { failure } from './respond'

import type { OpeningDayDto, PublicOpeningHoursDto } from 'src/api/model'

const PUBLIC_OPENING_HOURS_URL = 'http://localhost/api/opening-hours/public'

const day = (weekday: number, opensMinute: number, closesMinute: number): OpeningDayDto => ({
  weekday,
  ranges: [{ opensMinute, closesMinute }],
})

// jih on Thursday 2026-10-29: the seed's week (api/prisma/seed/catalogue.seed.ts), the exceptions as the mockup draws them.
export const jihOpeningHours: PublicOpeningHoursDto = {
  today: {
    date: '2026-10-29',
    ranges: [{ startsAt: '2026-10-29T06:00:00.000Z', endsAt: '2026-10-29T21:00:00.000Z' }],
    exception: null,
  },
  week: [
    day(1, 420, 1320),
    day(2, 420, 1320),
    day(3, 420, 1320),
    day(4, 420, 1320),
    day(5, 420, 1320),
    day(6, 480, 1320),
    day(7, 480, 1320),
  ],
  exceptions: [
    {
      dateFrom: '2026-11-17',
      dateTo: '2026-11-17',
      kind: 'public_holiday',
      reason: 'Státní svátek',
      range: { opensMinute: 480, closesMinute: 1200 },
    },
    { dateFrom: '2026-12-24', dateTo: '2026-12-26', kind: 'closed_day', reason: 'Vánoce', range: null },
  ],
}

// sever: daily 8–21 in Bratislava, no exceptions.
export const severOpeningHours: PublicOpeningHoursDto = {
  today: {
    date: '2026-10-29',
    ranges: [{ startsAt: '2026-10-29T07:00:00.000Z', endsAt: '2026-10-29T20:00:00.000Z' }],
    exception: null,
  },
  week: [1, 2, 3, 4, 5, 6, 7].map((weekday) => day(weekday, 480, 1260)),
  exceptions: [],
}

/** GET /opening-hours/public answers `hours`; `onRequest` sees each request (a guest sends no token). */
export const publicOpeningHoursHandler = (
  hours: PublicOpeningHoursDto,
  onRequest: (request: Request) => void = () => undefined,
) =>
  http.get(PUBLIC_OPENING_HOURS_URL, ({ request }) => {
    onRequest(request)
    return HttpResponse.json(hours)
  })

// The suite-wide baseline (server.ts): a centre without weekly hours, so the card stays out of unrelated tests.
export const noOpeningHours: PublicOpeningHoursDto = {
  today: { date: '2026-10-29', ranges: [], exception: null },
  week: [],
  exceptions: [],
}

/** GET /opening-hours/public answers 500. */
export const publicOpeningHoursFailsHandler = http.get(PUBLIC_OPENING_HOURS_URL, () => failure(500, 'INTERNAL'))

/** GET /opening-hours/public never answers, so the card stays loading. */
export const publicOpeningHoursPendingHandler = http.get(
  PUBLIC_OPENING_HOURS_URL,
  () => new Promise<never>(() => undefined),
)
