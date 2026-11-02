import { Body, Controller, HttpCode, INestApplication, Module, Post } from '@nestjs/common'
import request from 'supertest'

import { Public } from '../../src/auth/authentication/public.decorator'
import {
  allocateCards,
  CourtCoverage,
  CoverageCourt,
  coverageOf,
  coverageOptions,
  maxCards,
} from '../../src/benefit-cards/coverage/card-coverage'
import { Needs } from '../../src/tenancy/needs.decorator'
import { createTestApp } from '../create-app'
import { centreUrl, seedTestCentres } from '../utils/centre.utils'

const PROBE_PATH = '/card-coverage-probe'

@Public()
@Needs.core()
@Controller(PROBE_PATH)
class CardCoverageProbeController {
  @Post('max')
  @HttpCode(200)
  max(@Body() pairs: [number, number][]) {
    return pairs.map(([minutes, mpc]) => maxCards(minutes, mpc))
  }

  @Post('coverage')
  @HttpCode(200)
  coverage(@Body() body: { court: CoverageCourt; cards: number; mpc: number }) {
    return coverageOf(body.court, body.cards, body.mpc)
  }

  @Post('allocate')
  @HttpCode(200)
  allocate(@Body() body: { courts: CoverageCourt[]; cards: number; mpc: number }) {
    return allocateCards(body.courts, body.cards, body.mpc)
  }

  @Post('options')
  @HttpCode(200)
  options(@Body() body: { court: CoverageCourt; mpc: number }) {
    return coverageOptions(body.court, body.mpc)
  }
}

@Module({ controllers: [CardCoverageProbeController] })
class CardCoverageProbeModule {}

/** A 60-minute Squash court at 300 Kč, no add-ons, nothing settled, overridable. */
const court = (overrides: Partial<CoverageCourt> = {}): CoverageCourt => ({
  bookingId: 'b1',
  resourceId: 'r1',
  minutes: 60,
  playMinor: 30_000,
  totalMinor: 30_000,
  settledByOthersMinor: 0,
  ...overrides,
})

/** The figures of a coverage row, without its ids. */
const figures = ({ cards, coveredMinutes, coveredMinor, remainderMinor }: CourtCoverage) => ({
  cards,
  coveredMinutes,
  coveredMinor,
  remainderMinor,
})

/** Benefit-cards design §2.3: every figure, pure. */
describe('card coverage (benefit-cards T1)', () => {
  let app: INestApplication

  beforeAll(async () => {
    app = await createTestApp({ imports: [CardCoverageProbeModule] })
    await seedTestCentres(app)
  })

  afterAll(async () => {
    await app.close()
  })

  const probe = async <T>(path: string, body: object): Promise<T> =>
    (
      await request(app.getHttpServer())
        .post(centreUrl('jih', `${PROBE_PATH}/${path}`))
        .send(body)
        .expect(200)
    ).body as T
  const coverage = async (c: CoverageCourt, cards: number, mpc: number) =>
    figures(await probe<CourtCoverage>('coverage', { court: c, cards, mpc }))

  it('maxCards is the cards the court time needs, rounded up', async () => {
    const pairs = [
      [60, 30],
      [90, 30],
      [60, 15],
      [60, 7],
      [60, 480],
      [61, 30],
    ]
    expect(await probe('max', pairs)).toEqual([2, 3, 4, 9, 1, 3])
  })

  describe('the §2.3 table', () => {
    it('1 court, 60 min, 2 cards: 300 Kč covered, nothing left', async () => {
      expect(await coverage(court(), 2, 30)).toEqual({
        cards: 2,
        coveredMinutes: 60,
        coveredMinor: 30_000,
        remainderMinor: 0,
      })
    })

    it('1 court, 60 min, 1 card: 150 Kč covered, 150 Kč left', async () => {
      expect(await coverage(court(), 1, 30)).toEqual({
        cards: 1,
        coveredMinutes: 30,
        coveredMinor: 15_000,
        remainderMinor: 15_000,
      })
    })

    it('2 courts, 60 min, 3 cards: the first takes 2, the second 1; each owns its figures', async () => {
      const rows = await probe<CourtCoverage[]>('allocate', {
        courts: [court(), court({ bookingId: 'b2', resourceId: 'r2' })],
        cards: 3,
        mpc: 30,
      })
      expect(rows).toEqual([
        { bookingId: 'b1', resourceId: 'r1', cards: 2, coveredMinutes: 60, coveredMinor: 30_000, remainderMinor: 0 },
        {
          bookingId: 'b2',
          resourceId: 'r2',
          cards: 1,
          coveredMinutes: 30,
          coveredMinor: 15_000,
          remainderMinor: 15_000,
        },
      ])
    })

    it('1 court, 90 min, 450 Kč, 3 cards: all of it', async () => {
      expect(await coverage(court({ minutes: 90, playMinor: 45_000, totalMinor: 45_000 }), 3, 30)).toEqual({
        cards: 3,
        coveredMinutes: 90,
        coveredMinor: 45_000,
        remainderMinor: 0,
      })
    })

    it('1 court, 60 min + racket 50 Kč, 2 cards: the add-on stays to pay', async () => {
      expect(await coverage(court({ totalMinor: 35_000 }), 2, 30)).toEqual({
        cards: 2,
        coveredMinutes: 60,
        coveredMinor: 30_000,
        remainderMinor: 5_000,
      })
    })
  })

  describe('rounding and the base', () => {
    it('rounds half up once, at odd minutes: 290 Kč, 1 card of 3 at 20 min', async () => {
      const c = court({ playMinor: 29_000, totalMinor: 29_000 })
      // 29 000 × 20 / 60 = 9 666.67
      expect(await coverage(c, 1, 20)).toEqual({
        cards: 1,
        coveredMinutes: 20,
        coveredMinor: 9_667,
        remainderMinor: 19_333,
      })
      // 29 000 × 40 / 60 = 19 333.33
      expect(await coverage(c, 2, 20)).toEqual({
        cards: 2,
        coveredMinutes: 40,
        coveredMinor: 19_333,
        remainderMinor: 9_667,
      })
    })

    it('an exact half rounds up; just under a half rounds down', async () => {
      const half = await coverage(court({ playMinor: 101, totalMinor: 101 }), 1, 30)
      expect(half.coveredMinor).toBe(51) // 50.5
      const under = await coverage(court({ minutes: 90, playMinor: 100, totalMinor: 100 }), 1, 30)
      expect(under.coveredMinor).toBe(33) // 33.33
    })

    it('full coverage gives exactly the play, however the minutes divide', async () => {
      for (const playMinor of [1, 9_999, 29_001, 33_333]) {
        const row = await coverage(court({ minutes: 67, playMinor, totalMinor: playMinor }), 10, 7)
        expect(row).toEqual({ cards: 10, coveredMinutes: 67, coveredMinor: playMinor, remainderMinor: 0 })
      }
    })

    it('add-ons are excluded: the base is the play, whatever the total', async () => {
      const row = await coverage(court({ playMinor: 30_000, totalMinor: 40_000 }), 1, 30)
      expect(row.coveredMinor).toBe(15_000)
      expect(row.remainderMinor).toBe(25_000)
    })

    it('a surcharge is play: booking counts it in playMinor, so it is covered pro rata', async () => {
      // 300 Kč of court time + 60 Kč of a lights surcharge.
      const row = await coverage(court({ playMinor: 36_000, totalMinor: 36_000 }), 1, 30)
      expect(row.coveredMinor).toBe(18_000)
      expect(row.remainderMinor).toBe(18_000)
    })

    it('caps at the total less what others settled, floored at 0', async () => {
      const capped = await coverage(court({ settledByOthersMinor: 10_000 }), 2, 30)
      expect(capped).toEqual({ cards: 2, coveredMinutes: 60, coveredMinor: 20_000, remainderMinor: 10_000 })
      // Below the cap: the cap does not touch it.
      const below = await coverage(court({ settledByOthersMinor: 10_000 }), 1, 30)
      expect(below.coveredMinor).toBe(15_000)
      // Others settled more than the total.
      const over = await coverage(court({ settledByOthersMinor: 40_000 }), 2, 30)
      expect(over).toEqual({ cards: 2, coveredMinutes: 60, coveredMinor: 0, remainderMinor: 30_000 })
    })

    it('a 7-minute coverage: 9 cards for 60 minutes, the last one partly used', async () => {
      expect(await coverage(court(), 8, 7)).toEqual({
        cards: 8,
        coveredMinutes: 56,
        coveredMinor: 28_000,
        remainderMinor: 2_000,
      })
      expect(await coverage(court(), 9, 7)).toEqual({
        cards: 9,
        coveredMinutes: 60,
        coveredMinor: 30_000,
        remainderMinor: 0,
      })
    })

    it('zero cards cover nothing, the whole price is left', async () => {
      expect(await coverage(court({ totalMinor: 35_000 }), 0, 30)).toEqual({
        cards: 0,
        coveredMinutes: 0,
        coveredMinor: 0,
        remainderMinor: 35_000,
      })
    })

    it('more cards than the court needs cover no more than the court', async () => {
      const row = await coverage(court(), 5, 30)
      expect(row).toEqual({ cards: 5, coveredMinutes: 60, coveredMinor: 30_000, remainderMinor: 0 })
    })
  })

  describe('allocateCards', () => {
    const allocate = async (courts: CoverageCourt[], cards: number, mpc: number) =>
      (await probe<CourtCoverage[]>('allocate', { courts, cards, mpc })).map(figures)

    it('courts of different lengths, in the order given: the short one first takes only what it needs', async () => {
      const short = court({ minutes: 30, playMinor: 15_000, totalMinor: 15_000 })
      expect(await allocate([short, court({ bookingId: 'b2' })], 2, 30)).toEqual([
        { cards: 1, coveredMinutes: 30, coveredMinor: 15_000, remainderMinor: 0 },
        { cards: 1, coveredMinutes: 30, coveredMinor: 15_000, remainderMinor: 15_000 },
      ])
    })

    it('fewer cards than courts: a later court gets none and keeps its price', async () => {
      expect(await allocate([court(), court({ bookingId: 'b2' })], 1, 30)).toEqual([
        { cards: 1, coveredMinutes: 30, coveredMinor: 15_000, remainderMinor: 15_000 },
        { cards: 0, coveredMinutes: 0, coveredMinor: 0, remainderMinor: 30_000 },
      ])
    })

    it('cards above what the courts need are not handed out', async () => {
      const rows = await allocate([court(), court({ bookingId: 'b2' })], 9, 30)
      expect(rows.map((row) => row.cards)).toEqual([2, 2])
    })
  })

  it('coverageOptions has one row per count, 0 to the maximum', async () => {
    const rows = await probe<CourtCoverage[]>('options', { court: court({ totalMinor: 35_000 }), mpc: 15 })
    expect(rows.map(figures)).toEqual([
      { cards: 0, coveredMinutes: 0, coveredMinor: 0, remainderMinor: 35_000 },
      { cards: 1, coveredMinutes: 15, coveredMinor: 7_500, remainderMinor: 27_500 },
      { cards: 2, coveredMinutes: 30, coveredMinor: 15_000, remainderMinor: 20_000 },
      { cards: 3, coveredMinutes: 45, coveredMinor: 22_500, remainderMinor: 12_500 },
      { cards: 4, coveredMinutes: 60, coveredMinor: 30_000, remainderMinor: 5_000 },
    ])
    expect(rows.every((row) => row.bookingId === 'b1' && row.resourceId === 'r1')).toBe(true)
  })
})
