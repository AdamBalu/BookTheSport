import { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { seedDefaultNumberSeries } from '../../prisma/seed/billing.seed'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { seedIdentities } from '../../prisma/seed/identities.seed'
import { NUMBER_SERIES_PATH } from '../../src/centre/company/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { canCollide, formatNumber, isValidPattern } from '../../src/sales/billing/number-pattern'
import { NumberSeriesService } from '../../src/sales/billing/number-series.service'
import { createTestApp } from '../create-app'
import { readPgSmokeRun } from '../pg-db'
import { accountIdOf, getAuthHeader } from '../utils/auth.utils'
import { asApp, centreUrl, inCentre, seedTestCentres } from '../utils/centre.utils'

const JIH = CENTRE_IDS.jih
const PRAGUE = 'Europe/Prague'
const SERIES = `/${NUMBER_SERIES_PATH}`
/** Only real PostgreSQL has parallel connections; PGlite runs one transaction at a time. */
const onPg = readPgSmokeRun() ? it : it.skip

describe('Number series', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let service: NumberSeriesService
  let adminAccountId: string

  beforeAll(async () => {
    app = await createTestApp()
    db = await seedTestCentres(app)
    await seedIdentities(db)
    service = app.get(NumberSeriesService)
    adminAccountId = await accountIdOf(db, 'test-centre-admin')
  })

  /** The three defaults at this year and number; only delete and insert can lower a series. */
  beforeEach(async () => {
    await inCentre(db, JIH, async (tx) => {
      await tx.numberSeries.deleteMany({ where: { centreId: JIH } })
      await tx.auditLogEntry.deleteMany({ where: { centreId: JIH, entityType: 'NumberSeries' } })
    })
    await seedDefaultNumberSeries(db)
    await inCentre(db, JIH, (tx) => tx.numberSeries.updateMany({ where: { centreId: JIH }, data: { year: 2026 } }))
  })

  afterAll(async () => {
    await app.close()
  })

  const http = () => request(app.getHttpServer())
  const patch = (kind: string, body: object) =>
    http()
      .patch(centreUrl('jih', `${SERIES}/${kind}`))
      .set(getAuthHeader('test-centre-admin'))
      .send(body)
  const row = (kind: 'receipt' | 'invoice' | 'credit_note' = 'receipt') =>
    inCentre(db, JIH, (tx) =>
      tx.numberSeries.findFirstOrThrow({
        where: { centreId: JIH, kind },
        select: { id: true, pattern: true, year: true, nextNumber: true, updatedBy: true },
      }),
    )
  const set = (data: { pattern?: string; year?: number; nextNumber?: number }) =>
    inCentre(db, JIH, (tx) => tx.numberSeries.updateMany({ where: { centreId: JIH, kind: 'receipt' }, data }))
  const take = (issuedAt: string, timezone = PRAGUE) =>
    asApp(db, JIH, (tx) => service.next(tx, 'receipt', new Date(issuedAt), timezone))
  const taken = async (issuedAt: string, timezone = PRAGUE) => (await take(issuedAt, timezone)).number

  describe('the pattern', () => {
    it.each([
      ['D{YYYY}-{NNNNN}', true],
      ['{N}', true],
      ['JIH-{YYYY}-{NNNNNN}', true],
      ['2026/{NNNN}', true],
      ['{YYYY}.F_{NN}', true],
      ['X'.repeat(29) + '{N}', true],
      ['X'.repeat(30) + '{N}', false],
      ['D{YYYY}', false],
      ['D', false],
      ['', false],
      ['{N}-{NN}', false],
      ['{YYYY}{YYYY}{N}', false],
      ['{YY}-{N}', false],
      ['{n}', false],
      ['D {N}', false],
      ['Dč{N}', false],
      ['D{N}\n', false],
      ['<b>{N}', false],
    ])('%j valid: %s', (pattern, valid) => {
      expect(isValidPattern(pattern)).toBe(valid)
    })

    it('pads to the width of {N…}, grows past it, and prints the year', () => {
      expect(formatNumber('D{YYYY}-{NNNNN}', 2026, 37)).toBe('D2026-00037')
      expect(formatNumber('F-{NN}', 2026, 12345)).toBe('F-12345')
      expect(formatNumber('{N}', 2026, 7)).toBe('7')
    })

    it('sees that widths collide once a number outgrows them', () => {
      expect(canCollide('F-{NNN}', 'F-{NNNN}')).toBe(true)
      expect(canCollide('F-{NNN}', 'O-{NNN}')).toBe(false)
    })
  })

  describe(`[GET] ${SERIES}`, () => {
    it('lists the three kinds in order', async () => {
      const res = await http().get(centreUrl('jih', SERIES)).set(getAuthHeader('test-centre-admin')).expect(200)
      expect(res.body).toEqual([
        { kind: 'receipt', pattern: 'D{YYYY}-{NNNNN}', year: 2026, nextNumber: 1 },
        { kind: 'invoice', pattern: 'F{YYYY}-{NNNN}', year: 2026, nextNumber: 1 },
        { kind: 'credit_note', pattern: 'O{YYYY}-{NNNN}', year: 2026, nextNumber: 1 },
      ])
    })
  })

  describe(`[PATCH] ${SERIES}/:kind`, () => {
    it('continues from a higher number and audits it, with the actor', async () => {
      const res = await patch('receipt', { nextNumber: 123 }).expect(200)
      expect(res.body).toEqual({ kind: 'receipt', pattern: 'D{YYYY}-{NNNNN}', year: 2026, nextNumber: 123 })
      const { id, updatedBy } = await row()
      expect(updatedBy).toBe(adminAccountId)
      const entries = await inCentre(db, JIH, (tx) =>
        tx.auditLogEntry.findMany({
          where: { centreId: JIH, entityType: 'NumberSeries' },
          select: { actorAccountId: true, entityId: true, oldValues: true, newValues: true },
        }),
      )
      expect(entries).toEqual([
        { actorAccountId: adminAccountId, entityId: id, oldValues: { nextNumber: 1 }, newValues: { nextNumber: 123 } },
      ])
    })

    it('answers 409 NUMBER_GOES_DOWN for a lower number and changes nothing, even with a valid pattern beside it', async () => {
      await patch('receipt', { nextNumber: 50 }).expect(200)
      const res = await patch('receipt', { nextNumber: 49, pattern: 'R-{NNNN}' }).expect(409)
      expect(res.body).toEqual({
        statusCode: 409,
        code: 'NUMBER_GOES_DOWN',
        message: 'The next number of a series cannot go down, or a printed number would be issued twice.',
      })
      expect(await row()).toMatchObject({ nextNumber: 50, pattern: 'D{YYYY}-{NNNNN}' })
    })

    it('takes the same number, writing no audit entry', async () => {
      await patch('receipt', { nextNumber: 50 }).expect(200)
      await patch('receipt', { nextNumber: 50 }).expect(200)
      const entries = await inCentre(db, JIH, (tx) =>
        tx.auditLogEntry.count({ where: { centreId: JIH, entityType: 'NumberSeries' } }),
      )
      expect(entries).toBe(1)
    })

    it('changes the pattern of the named kind only', async () => {
      const res = await patch('invoice', { pattern: 'INV/{YYYY}/{NNN}' }).expect(200)
      expect(res.body.pattern).toBe('INV/{YYYY}/{NNN}')
      expect((await row('receipt')).pattern).toBe('D{YYYY}-{NNNNN}')
    })

    it.each(['D', 'D{N}{N}', 'D {N}', 'X'.repeat(33)])('answers 400 NUMBER_SERIES_INVALID for %j', async (pattern) => {
      const res = await patch('receipt', { pattern }).expect(400)
      expect(res.body).toEqual({
        statusCode: 400,
        code: 'NUMBER_SERIES_INVALID',
        message:
          'A pattern needs one {N…}, at most one {YYYY}, at most 32 characters, and only letters, digits and - _ . /.',
      })
    })

    it('answers 400 NUMBER_SERIES_INVALID for a pattern that could print another series’ number', async () => {
      for (const pattern of ['F{YYYY}-{NNNN}', 'F{YYYY}-{NN}']) {
        const res = await patch('receipt', { pattern }).expect(400)
        expect(res.body).toEqual({
          statusCode: 400,
          code: 'NUMBER_SERIES_INVALID',
          message: 'Another series of this centre already prints numbers of this pattern.',
        })
      }
      await patch('receipt', { pattern: 'D{YYYY}-{NNN}' }).expect(200)
    })

    it('answers 404 where the centre has no such series', async () => {
      await inCentre(db, JIH, (tx) => tx.numberSeries.deleteMany({ where: { centreId: JIH, kind: 'invoice' } }))
      const res = await patch('invoice', { nextNumber: 5 }).expect(404)
      expect(res.body.code).toBe('NOT_FOUND')
    })

    it('validates the kind and the body and rejects undeclared properties', async () => {
      await patch('quote', { nextNumber: 5 }).expect(400)
      const messages = async (body: object) => (await patch('receipt', body).expect(400)).body.details as string[]
      expect(await messages({ nextNumber: 0 })).toEqual(['nextNumber must not be less than 1'])
      expect(await messages({ nextNumber: 1.5 })).toEqual(['nextNumber must be an integer number'])
      expect(await messages({ nextNumber: 2_000_000_001 })).toEqual(['nextNumber must not be greater than 2000000000'])
      expect(await messages({ pattern: 5 })).toEqual(['pattern must be a string'])
      expect(await messages({ year: 2030 })).toEqual(['property year should not exist'])
    })
  })

  describe('NumberSeriesService.next', () => {
    it('takes consecutive numbers of the kind, leaving the other kinds alone', async () => {
      const { id } = await row()
      expect(await take('2026-06-01T10:00:00.000Z')).toEqual({ seriesId: id, number: 'D2026-00001' })
      expect(await taken('2026-06-01T10:00:01.000Z')).toBe('D2026-00002')
      expect((await row()).nextNumber).toBe(3)
      expect((await row('invoice')).nextNumber).toBe(1)
    })

    it('leaves no gap when the document’s transaction rolls back', async () => {
      await expect(
        asApp(db, JIH, async (tx) => {
          await service.next(tx, 'receipt', new Date('2026-06-01T10:00:00.000Z'), PRAGUE)
          throw new Error('the document failed')
        }),
      ).rejects.toThrow('the document failed')
      expect(await taken('2026-06-01T10:00:00.000Z')).toBe('D2026-00001')
    })

    it('turns the year at midnight on 1 January in the centre’s time, not in UTC', async () => {
      await set({ nextNumber: 50 })
      // 23:59:59 on 31 December in Prague.
      expect(await taken('2026-12-31T22:59:59.000Z')).toBe('D2026-00050')
      // 00:00:00 on 1 January in Prague, still 2026 in UTC.
      expect(await taken('2026-12-31T23:00:00.000Z')).toBe('D2027-00001')
      expect(await taken('2026-12-31T23:30:00.000Z')).toBe('D2027-00002')
      expect(await row()).toMatchObject({ year: 2027, nextNumber: 3 })
    })

    it('stays in the old year where the centre’s clock has not turned, though UTC has', async () => {
      await set({ nextNumber: 50 })
      expect(await taken('2027-01-01T03:00:00.000Z', 'America/New_York')).toBe('D2026-00050')
      expect(await taken('2027-01-01T05:00:00.000Z', 'America/New_York')).toBe('D2027-00001')
    })

    it('never goes back a year for a document issued before the turn but numbered after it', async () => {
      await taken('2027-01-01T10:00:00.000Z')
      expect(await taken('2026-12-31T10:00:00.000Z')).toBe('D2027-00002')
      expect(await row()).toMatchObject({ year: 2027, nextNumber: 3 })
    })

    it('does not restart a pattern without {YYYY}, and prints what it has', async () => {
      await set({ pattern: 'R-{NNN}', nextNumber: 50 })
      expect(await taken('2027-03-01T10:00:00.000Z')).toBe('R-050')
      expect(await row()).toMatchObject({ year: 2026, nextNumber: 51 })
    })

    it('fails plainly where the series is missing: the company gate stands before it', async () => {
      await inCentre(db, JIH, (tx) => tx.numberSeries.deleteMany({ where: { centreId: JIH, kind: 'receipt' } }))
      await expect(take('2026-06-01T10:00:00.000Z')).rejects.toThrow('The centre has no receipt number series.')
    })

    it('reads another centre’s series only in that centre’s transaction (RLS)', async () => {
      await asApp(db, CENTRE_IDS.sever, (tx) => service.next(tx, 'receipt', new Date('2026-06-01T10:00:00Z'), PRAGUE))
      expect((await row()).nextNumber).toBe(1)
    })

    onPg('gives parallel transactions distinct numbers, across the year’s turn too', async () => {
      const parallel = (issuedAt: string) => Promise.all(Array.from({ length: 8 }, () => taken(issuedAt)))
      const before = await parallel('2026-06-01T10:00:00.000Z')
      expect(new Set(before).size).toBe(8)
      expect((await row()).nextNumber).toBe(9)

      const after = await parallel('2027-06-01T10:00:00.000Z')
      expect([...after].sort()).toEqual(Array.from({ length: 8 }, (_, i) => `D2027-0000${String(i + 1)}`))
      expect(await row()).toMatchObject({ year: 2027, nextNumber: 9 })
    })

    describe('a number a document already holds, as an imported stray does (review 2, finding 1)', () => {
      /** What the import writes for a source's document: its own number, no series. */
      const held = (...numbers: string[]) =>
        inCentre(db, JIH, (tx) =>
          tx.billingDocument.createMany({
            data: numbers.map((number) => ({
              centreId: JIH,
              number,
              kind: 'receipt' as const,
              totalMinor: 100,
              currency: 'CZK' as const,
              vatBreakdown: [],
              language: 'cs' as const,
              issuedAt: new Date('2026-05-01T10:00:00Z'),
            })),
          }),
        )

      afterEach(async () => {
        await inCentre(db, JIH, (tx) => tx.billingDocument.deleteMany({ where: { centreId: JIH } }))
      })

      it('skips it: F-1000 after F-999 on F-{NNN}, the series raised to 1000', async () => {
        await set({ pattern: 'F-{NNN}', nextNumber: 1000 })
        await held('F-999', 'F-1000')
        expect(await taken('2026-06-01T10:00:00.000Z')).toBe('F-1001')
        expect((await row()).nextNumber).toBe(1002)
      })

      it('skips a run of them, and the numbers around them stay', async () => {
        await held('D2026-00002', 'D2026-00003', 'D2026-00005')
        const numbers = []
        for (let i = 0; i < 3; i++) numbers.push(await taken('2026-06-01T10:00:00.000Z'))
        expect(numbers).toEqual(['D2026-00001', 'D2026-00004', 'D2026-00006'])
        expect((await row()).nextNumber).toBe(7)
      })

      it('skips a later year’s stray once the year turns and the series restarts at 1', async () => {
        await held('D2027-00001', 'D2027-00002')
        expect(await taken('2026-12-01T10:00:00.000Z')).toBe('D2026-00001')
        expect(await taken('2027-01-05T10:00:00.000Z')).toBe('D2027-00003')
        expect(await row()).toMatchObject({ year: 2027, nextNumber: 4 })
      })

      it('reads only its own centre’s documents: another centre’s number is no hit', async () => {
        await inCentre(db, CENTRE_IDS.sever, (tx) =>
          tx.billingDocument.create({
            data: {
              centreId: CENTRE_IDS.sever,
              number: 'D2026-00001',
              kind: 'receipt',
              totalMinor: 100,
              currency: 'CZK',
              vatBreakdown: [],
              language: 'cs',
              issuedAt: new Date('2026-05-01T10:00:00Z'),
            },
          }),
        )
        try {
          expect(await taken('2026-06-01T10:00:00.000Z')).toBe('D2026-00001')
        } finally {
          await inCentre(db, CENTRE_IDS.sever, (tx) =>
            tx.billingDocument.deleteMany({ where: { centreId: CENTRE_IDS.sever } }),
          )
        }
      })

      onPg('parallel takes stay distinct and skip every held number', async () => {
        await held('D2026-00002', 'D2026-00005', 'D2026-00006')
        const numbers = await Promise.all(Array.from({ length: 8 }, () => taken('2026-06-01T10:00:00.000Z')))
        expect([...numbers].sort()).toEqual(
          ['00001', '00003', '00004', '00007', '00008', '00009', '00010', '00011'].map((n) => `D2026-${n}`),
        )
        expect((await row()).nextNumber).toBe(12)
      })
    })

    onPg('a lower number raced by a document still answers 409, not the trigger’s error', async () => {
      await set({ nextNumber: 10 })
      const results = await Promise.all([
        patch('receipt', { nextNumber: 10 }),
        ...Array.from({ length: 4 }, () => taken('2026-06-01T10:00:00.000Z')),
      ])
      expect([200, 409]).toContain((results[0] as { status: number }).status)
      expect((await row()).nextNumber).toBe(14)
    })
  })
})
