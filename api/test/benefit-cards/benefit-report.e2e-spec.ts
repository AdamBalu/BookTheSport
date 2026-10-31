import { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { BookingStatus, OrderLineKind } from '../../generated/prisma'
import { CATALOGUE_IDS } from '../../prisma/seed/catalogue.seed'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { TestUsername } from '../../prisma/seed/identities.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { StaffRoleEnum } from '../../src/auth/authorization/staff-role.enum'
import { BENEFIT_REPORT_PATH, VISITS_CSV_PATH } from '../../src/benefit-cards/config'
import { toVisitsCsv, VisitRow } from '../../src/benefit-cards/report/visits-csv'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { EVA, jihUrl, NOW } from '../booking/reception-fixtures'
import { createCardTestApp, JIH } from '../customer-desk/card-fixtures'
import { getAuthHeader } from '../utils/auth.utils'
import { jihAt, ownerBooking } from '../utils/booking.utils'
import { inCentre, OwnerTx } from '../utils/centre.utils'
import { freezeDate } from '../utils/clock.utils'
import { expectStaffProtected } from '../utils/security.utils'
import { createSupportGrant, deleteSupportGrants } from '../utils/support.utils'

const REPORT = jihUrl(`/${BENEFIT_REPORT_PATH}`)
const CSV = jihUrl(`/${BENEFIT_REPORT_PATH}/${VISITS_CSV_PATH}`)
const SQUASH = { activityId: CATALOGUE_IDS.activities.squash, resourceId: CATALOGUE_IDS.resources.squashKurt4 }
const NOHEJBAL = { activityId: CATALOGUE_IDS.activities.nohejbal, resourceId: CATALOGUE_IDS.resources.hriste }
const HOUR_MS = 3_600_000
const BOM = '﻿'
const CSV_HEADER = 'Datum;Začátek;Aktivita;Kurt;Poskytovatel;Karty;Minuty;K doplacení'

interface LineInput {
  kind: OrderLineKind
  amountMinor: number
  revision?: number
}

interface VisitInput {
  providerId: string
  at: Date
  court?: typeof SQUASH
  status?: BookingStatus
  orderId?: string
  lines?: LineInput[]
  cardsDeclared?: number
  /** Confirmed at the desk; absent: pending, as a declaration or an undo leaves it. */
  confirmed?: { cardsUsed: number; coveredMinutes: number; coveredMinor: number; at?: Date }
}

/** Benefit-cards design §2.7, §5.7, §11.1 (BEN-5). Each case has a month of its own. */
describe('BenefitReportController', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let multiSport: string
  let student: string
  let off: string
  let formula: string

  const onJih = <T>(fn: (tx: OwnerTx) => Promise<T>) => inCentre(db, JIH, fn)
  const get = (url: string, month?: string, identity: TestUsername = 'test-centre-admin') =>
    request(app.getHttpServer())
      .get(url)
      .query(month === undefined ? {} : { month })
      .set(getAuthHeader(identity))
  const reportOf = async (month: string) => {
    const res = await get(REPORT, month)
    expect({ status: res.status, body: res.status === 200 ? null : res.body }).toEqual({ status: 200, body: null })
    return res.body as {
      month: string
      unresolved: number
      providers: { providerId: string; visits: number; activities: { visits: number }[] }[]
    }
  }
  const csvRows = async (month: string) => {
    const res = await get(CSV, month)
    expect({ status: res.status, body: res.status === 200 ? null : res.body }).toEqual({ status: 200, body: null })
    return res.text.split('\r\n').slice(1, -1)
  }
  const provider = (name: string, mark: string, enabled = true) =>
    onJih(async (tx) => {
      const row = await tx.benefitProvider.create({ data: { centreId: JIH, name, mark, enabled } })
      return row.id
    })
  /** A booking with its lines (300 Kč of court time by default) and its use, as the booking paths leave them. */
  const visit = (input: VisitInput) =>
    onJih(async (tx) => {
      const lines = input.lines ?? [{ kind: OrderLineKind.court_time, amountMinor: 30_000 }]
      const { bookingId, orderId } = await ownerBooking(tx, {
        centreId: JIH,
        profileId: EVA,
        ...(input.court ?? SQUASH),
        startsAt: input.at,
        endsAt: new Date(input.at.getTime() + HOUR_MS),
        status: input.status ?? BookingStatus.checked_in,
        ...(input.orderId === undefined ? {} : { orderId: input.orderId }),
      })
      await tx.orderLine.createMany({
        data: lines.map((line) => ({
          centreId: JIH,
          orderId,
          bookingId,
          kind: line.kind,
          revision: line.revision ?? 0,
          quantity: 1,
          unitPriceMinor: line.amountMinor,
          amountMinor: line.amountMinor,
          vatRateBp: 2100,
        })),
      })
      const { confirmed } = input
      await tx.benefitCardUse.create({
        data: {
          centreId: JIH,
          bookingId,
          providerId: input.providerId,
          cardsDeclared: input.cardsDeclared ?? 2,
          minutesPerCard: 30,
          ...(confirmed
            ? {
                cardsUsed: confirmed.cardsUsed,
                coveredMinutes: confirmed.coveredMinutes,
                coveredMinor: confirmed.coveredMinor,
                confirmedAt: confirmed.at ?? input.at,
              }
            : {}),
        },
      })
      return { bookingId, orderId }
    })
  const full = { cardsUsed: 2, coveredMinutes: 60, coveredMinor: 30_000 }

  beforeAll(async () => {
    ;({ app, db } = await createCardTestApp())
    // Every centre starts with this row (design §3.2).
    multiSport = (await onJih((tx) => tx.benefitProvider.findFirstOrThrow({ where: { name: 'MultiSport' } }))).id
    student = await provider('Studentská potvrzení', 'SP')
    off = await provider('Vypnutý', 'VY', false)
    formula = await provider('=SUM(A1)', 'FX')
  })

  beforeEach(() => {
    freezeDate(NOW)
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  afterAll(async () => {
    await app.close()
  })

  describe('[GET] /benefit-report', () => {
    describe('Security', () => {
      it.each([
        ['report', `${REPORT}?month=2026-10`],
        ['visits file', `${CSV}?month=2026-10`],
      ])('the %s is the centre admin’s, at their own centre', async (_name, url) => {
        await expectStaffProtected(app, 'get', url, { minRole: StaffRoleEnum.CENTRE_ADMIN })
        const server = app.getHttpServer()
        const foreign = await request(server).get(url).set(getAuthHeader('test-sever-reception'))
        expect({ status: foreign.status, code: foreign.body.code }).toEqual({ status: 404, code: 'NOT_FOUND' })
        const atSever = await request(server)
          .get(url.replace('/c/jih/', '/c/sever/'))
          .set(getAuthHeader('test-centre-admin'))
        expect({ status: atSever.status, code: atSever.body.code }).toEqual({ status: 404, code: 'NOT_FOUND' })
        await request(server).get(url).set(getAuthHeader('test-centre-admin')).expect(200)
      })

      it.each([
        ['report', REPORT],
        ['visits file', CSV],
      ])('an active support grant does not reach the %s', async (_name, url) => {
        try {
          await createSupportGrant(db, 'active')
          const res = await get(url, '2026-10', 'test-platform-admin')
          expect({ status: res.status, code: res.body.code }).toEqual({ status: 404, code: 'NOT_FOUND' })
        } finally {
          await deleteSupportGrants(db)
        }
      })

      it('another centre’s uses stay out', async () => {
        const sever = CENTRE_IDS.sever
        await inCentre(db, sever, async (tx) => {
          const { id: providerId } = await tx.benefitProvider.create({
            data: { centreId: sever, name: 'Sever scheme', mark: 'SS', enabled: true },
          })
          const at = new Date('2026-07-15T10:00:00.000Z')
          const { bookingId } = await ownerBooking(tx, {
            centreId: sever,
            profileId: PEOPLE_IDS.severCustomer,
            activityId: CATALOGUE_IDS.activities.severTennis,
            resourceId: CATALOGUE_IDS.resources.severCourt1,
            startsAt: at,
            endsAt: new Date(at.getTime() + HOUR_MS),
            status: BookingStatus.checked_in,
          })
          await tx.benefitCardUse.create({
            data: {
              centreId: sever,
              bookingId,
              providerId,
              cardsDeclared: 1,
              minutesPerCard: 30,
              cardsUsed: 1,
              coveredMinutes: 30,
              coveredMinor: 1000,
              confirmedAt: at,
            },
          })
        })
        expect(await reportOf('2026-07')).toEqual({ month: '2026-07', unresolved: 0, providers: [] })
        expect(await csvRows('2026-07')).toEqual([])
      })
    })

    describe('Validation', () => {
      it.each(['2026-13', '2026-00', '2026-1', '26-10', '2026-10-01', '0001-01', ''])(
        'month %p is a 400',
        async (month) => {
          for (const url of [REPORT, CSV]) {
            const res = await get(url, month)
            expect({ status: res.status, code: res.body.code }).toEqual({ status: 400, code: 'VALIDATION_FAILED' })
          }
        },
      )

      it('a missing month and an unknown parameter are 400', async () => {
        for (const url of [REPORT, CSV]) {
          const missing = await get(url)
          expect({ status: missing.status, code: missing.body.code }).toEqual({
            status: 400,
            code: 'VALIDATION_FAILED',
          })
          const extra = await request(app.getHttpServer())
            .get(url)
            .query({ month: '2026-10', providerId: multiSport })
            .set(getAuthHeader('test-centre-admin'))
          expect({ status: extra.status, code: extra.body.code }).toEqual({ status: 400, code: 'VALIDATION_FAILED' })
          expect(JSON.stringify(extra.body)).toContain('property providerId should not exist')
        }
      })

      it('a month after the current local one is a 400', async () => {
        for (const url of [REPORT, CSV]) {
          const res = await get(url, '2026-12')
          expect({ status: res.status, body: res.body }).toEqual({
            status: 400,
            body: {
              statusCode: 400,
              code: 'VALIDATION_FAILED',
              message: 'The month must not be after the current one.',
            },
          })
        }
      })

      it('the current month follows the centre’s calendar, not UTC', async () => {
        // 23:30 UTC on 30 November is already 00:30 on 1 December at jih.
        freezeDate('2026-11-30T23:30:00.000Z')
        expect(await reportOf('2026-12')).toEqual({ month: '2026-12', unresolved: 0, providers: [] })
        // 22:30 UTC is still 23:30 on 30 November.
        freezeDate('2026-11-30T22:30:00.000Z')
        await get(REPORT, '2026-12').expect(400)
      })

      it('a month long past answers empty', async () => {
        expect(await reportOf('1000-01')).toEqual({ month: '1000-01', unresolved: 0, providers: [] })
        expect(await reportOf('2001-02')).toEqual({ month: '2001-02', unresolved: 0, providers: [] })
      })
    })

    describe('The month', () => {
      it('is the local date of play across the autumn clock change, whenever the desk confirmed', async () => {
        const inSeptember = jihAt('2026-09-30', '23:30')
        const first = jihAt('2026-10-01', '00:30')
        const last = jihAt('2026-10-31', '23:30')
        const inNovember = jihAt('2026-11-01', '00:30')
        // In UTC, the first two are both 30 September and the last two both 31 October.
        expect(first.toISOString().slice(0, 10)).toBe('2026-09-30')
        expect(inNovember.toISOString().slice(0, 10)).toBe('2026-10-31')
        await visit({ providerId: multiSport, at: inSeptember, confirmed: full })
        await visit({ providerId: multiSport, at: first, confirmed: full })
        // A late check-in in the next month still belongs to the month of play (design §13.10).
        await visit({ providerId: multiSport, at: last, confirmed: { ...full, at: jihAt('2026-11-03', '09:00') } })
        await visit({ providerId: multiSport, at: inNovember, confirmed: full })

        const visitsIn = async (month: string) => (await reportOf(month)).providers.map((row) => row.visits)
        expect(await visitsIn('2026-09')).toEqual([1])
        expect(await visitsIn('2026-10')).toEqual([2])
        expect(await visitsIn('2026-11')).toEqual([1])
        expect(await csvRows('2026-10')).toEqual([
          '2026-10-01;00:30;Squash;Kurt 4;MultiSport;2;60;0,00',
          '2026-10-31;23:30;Squash;Kurt 4;MultiSport;2;60;0,00',
        ])
      })

      it('is the local date of play across the spring clock change', async () => {
        await visit({ providerId: multiSport, at: jihAt('2026-02-28', '23:30'), confirmed: full })
        await visit({ providerId: multiSport, at: jihAt('2026-03-01', '00:30'), confirmed: full })
        await visit({ providerId: multiSport, at: jihAt('2026-03-31', '23:30'), confirmed: full })
        await visit({ providerId: multiSport, at: jihAt('2026-04-01', '00:30'), confirmed: full })

        expect((await reportOf('2026-03')).providers.map((row) => row.visits)).toEqual([2])
        expect((await csvRows('2026-03')).map((row) => row.slice(0, 16))).toEqual([
          '2026-03-01;00:30',
          '2026-03-31;23:30',
        ])
      })
    })

    describe('The figures', () => {
      const MAY = '2026-05'
      const may = (day: number, time: string) => jihAt(`2026-05-${String(day).padStart(2, '0')}`, time)

      beforeAll(async () => {
        // Two visits: fully covered, and one card with an add-on left to pay.
        await visit({ providerId: multiSport, at: may(4, '10:00'), confirmed: full })
        await visit({
          providerId: multiSport,
          at: may(4, '12:00'),
          status: BookingStatus.completed,
          lines: [
            { kind: OrderLineKind.court_time, amountMinor: 30_000 },
            { kind: OrderLineKind.add_on, amountMinor: 5_000 },
          ],
          confirmed: { cardsUsed: 1, coveredMinutes: 30, coveredMinor: 15_000 },
        })
        // A two-court order is two visits, each with its own activity row.
        const { orderId } = await visit({ providerId: multiSport, at: may(5, '10:00'), confirmed: full })
        await visit({
          providerId: multiSport,
          at: may(5, '10:00'),
          court: NOHEJBAL,
          orderId,
          confirmed: { cardsUsed: 1, coveredMinutes: 30, coveredMinor: 15_000 },
        })
        // A moved booking's remainder is on the current revision; a fee is never part of the total.
        await visit({
          providerId: multiSport,
          at: may(6, '10:00'),
          lines: [
            { kind: OrderLineKind.court_time, amountMinor: 30_000 },
            { kind: OrderLineKind.reversal, amountMinor: -30_000, revision: 1 },
            { kind: OrderLineKind.court_time, amountMinor: 45_000, revision: 1 },
            { kind: OrderLineKind.cancellation_fee, amountMinor: 9_900 },
          ],
          confirmed: full,
        })
        // 0 used: a confirmed row, no visit, and no remainder in the sum.
        await visit({
          providerId: multiSport,
          at: may(7, '10:00'),
          confirmed: { cardsUsed: 0, coveredMinutes: 0, coveredMinor: 0 },
        })
        // Undone: pending again, so no visit; it has ended, so it is unresolved.
        await visit({ providerId: multiSport, at: may(8, '10:00'), status: BookingStatus.confirmed_unpaid })
        await visit({ providerId: student, at: may(8, '12:00'), status: BookingStatus.confirmed_paid })
        // No-shows: two providers, the second on Nohejbal.
        await visit({ providerId: multiSport, at: may(9, '10:00'), status: BookingStatus.no_show })
        await visit({ providerId: student, at: may(9, '10:00'), court: NOHEJBAL, status: BookingStatus.no_show })
        // A cancelled court leaves every count.
        await visit({ providerId: multiSport, at: may(10, '10:00'), status: BookingStatus.cancelled })
        // A provider turned off still shows what it had.
        await visit({ providerId: off, at: may(11, '10:00'), confirmed: full })
        // A provider with only a cancelled court has no row.
        await visit({ providerId: formula, at: may(12, '10:00'), status: BookingStatus.cancelled })
      })

      it('per provider and activity, exactly', async () => {
        expect(await reportOf(MAY)).toEqual({
          month: MAY,
          unresolved: 2,
          providers: [
            {
              providerId: multiSport,
              name: 'MultiSport',
              // 0 + 200 + 0 + 150 + 150
              visits: 5,
              cards: 8,
              noShows: 1,
              remainderMinor: 50_000,
              activities: [
                {
                  activityId: SQUASH.activityId,
                  name: 'Squash',
                  visits: 4,
                  cards: 7,
                  noShows: 1,
                  remainderMinor: 35_000,
                },
                {
                  activityId: NOHEJBAL.activityId,
                  name: 'Nohejbal',
                  visits: 1,
                  cards: 1,
                  noShows: 0,
                  remainderMinor: 15_000,
                },
              ],
            },
            {
              providerId: student,
              name: 'Studentská potvrzení',
              visits: 0,
              cards: 0,
              noShows: 1,
              remainderMinor: 0,
              activities: [
                {
                  activityId: SQUASH.activityId,
                  name: 'Squash',
                  visits: 0,
                  cards: 0,
                  noShows: 0,
                  remainderMinor: 0,
                },
                {
                  activityId: NOHEJBAL.activityId,
                  name: 'Nohejbal',
                  visits: 0,
                  cards: 0,
                  noShows: 1,
                  remainderMinor: 0,
                },
              ],
            },
            {
              providerId: off,
              name: 'Vypnutý',
              visits: 1,
              cards: 2,
              noShows: 0,
              remainderMinor: 0,
              activities: [
                {
                  activityId: SQUASH.activityId,
                  name: 'Squash',
                  visits: 1,
                  cards: 2,
                  noShows: 0,
                  remainderMinor: 0,
                },
              ],
            },
          ],
        })
      })

      it('the file has one row per visit, in the order of play', async () => {
        expect(await csvRows(MAY)).toEqual([
          '2026-05-04;10:00;Squash;Kurt 4;MultiSport;2;60;0,00',
          '2026-05-04;12:00;Squash;Kurt 4;MultiSport;1;30;200,00',
          '2026-05-05;10:00;Squash;Kurt 4;MultiSport;2;60;0,00',
          '2026-05-05;10:00;Nohejbal;Kurt 5;MultiSport;1;30;150,00',
          '2026-05-06;10:00;Squash;Kurt 4;MultiSport;2;60;150,00',
          '2026-05-11;10:00;Squash;Kurt 4;Vypnutý;2;60;0,00',
        ])
      })

      it('neither answer holds customer data', async () => {
        const report = JSON.stringify(await reportOf(MAY))
        const file = (await get(CSV, MAY)).text
        const { person, contact } = await onJih(async (tx) => ({
          person: await tx.person.findFirstOrThrow({
            where: { customerProfileId: EVA, relation: 'self' },
            select: { firstName: true, lastName: true },
          }),
          contact: await tx.customerProfile.findUniqueOrThrow({
            where: { id: EVA },
            select: { emailNormalized: true, phoneE164: true },
          }),
        }))
        const personal = [EVA, person.firstName, person.lastName, contact.emailNormalized, contact.phoneE164]
        for (const value of personal.filter((part) => part !== null)) {
          expect(report).not.toContain(value)
          expect(file).not.toContain(value)
        }
        // Nothing but figures and catalogue names: the keys are the design's.
        expect(Object.keys((await reportOf(MAY)).providers[0] ?? {}).sort()).toEqual(
          ['activities', 'cards', 'name', 'noShows', 'providerId', 'remainderMinor', 'visits'].sort(),
        )
      })
    })

    it('a future booking in the current month is not unresolved; an ended one is', async () => {
      const before = (await reportOf('2026-11')).unresolved
      await visit({ providerId: multiSport, at: jihAt('2026-11-20', '10:00'), status: BookingStatus.confirmed_unpaid })
      expect((await reportOf('2026-11')).unresolved).toBe(before)
      // Ends exactly at NOW (10:00 at jih): over.
      await visit({ providerId: multiSport, at: jihAt('2026-11-10', '09:00'), status: BookingStatus.confirmed_unpaid })
      expect((await reportOf('2026-11')).unresolved).toBe(before + 1)
      // Ends after NOW.
      await visit({
        providerId: multiSport,
        at: jihAt('2026-11-10', '09:30'),
        court: NOHEJBAL,
        status: BookingStatus.confirmed_paid,
      })
      expect((await reportOf('2026-11')).unresolved).toBe(before + 1)
    })

    it('an empty month answers an empty report', async () => {
      expect(await reportOf('2026-06')).toEqual({ month: '2026-06', unresolved: 0, providers: [] })
    })

    it('never cached', async () => {
      const res = await get(REPORT, '2026-06').expect(200)
      expect(res.headers['cache-control']).toBe('no-store')
    })
  })

  describe('[GET] /benefit-report/visits.csv', () => {
    it('answers UTF-8 text with a BOM, named for the month, never cached', async () => {
      const res = await get(CSV, '2026-06').expect(200)
      expect(res.headers['content-type']).toBe('text/csv; charset=utf-8')
      expect(res.headers['content-disposition']).toBe('attachment; filename="benefit-visits-2026-06.csv"')
      expect(res.headers['cache-control']).toBe('no-store')
      expect(res.text).toBe(`${BOM}${CSV_HEADER}\r\n`)
    })

    it('neutralises a provider named as a formula', async () => {
      await visit({ providerId: formula, at: jihAt('2026-08-03', '10:00'), confirmed: full })
      expect(await csvRows('2026-08')).toEqual(['2026-08-03;10:00;Squash;Kurt 4;"\'=SUM(A1)";2;60;0,00'])
    })

    it('reads an imported line as the total, and a fee on it never (data migration design §7.3)', async () => {
      await visit({
        providerId: multiSport,
        at: jihAt('2025-11-03', '10:00'),
        lines: [
          { kind: OrderLineKind.imported, amountMinor: 40_000 },
          { kind: OrderLineKind.cancellation_fee, amountMinor: 9_900 },
        ],
        confirmed: full,
      })
      expect(await csvRows('2025-11')).toEqual(['2025-11-03;10:00;Squash;Kurt 4;MultiSport;2;60;100,00'])
    })

    describe('toVisitsCsv', () => {
      const row = (over: Partial<VisitRow> = {}): VisitRow => ({
        date: '2026-10-31',
        start: '09:05',
        activityName: 'Squash',
        courtName: 'Kurt 1',
        providerName: 'MultiSport',
        cards: 2,
        minutes: 60,
        remainderMinor: 15_050,
        ...over,
      })
      const cellsOf = (over: Partial<VisitRow>) => toVisitsCsv([row(over)], 'cs').split('\r\n')[1]

      it('has the BOM, the header, `;`, CRLF and a decimal comma', () => {
        expect(toVisitsCsv([row()], 'cs')).toBe(
          `${BOM}${CSV_HEADER}\r\n2026-10-31;09:05;Squash;Kurt 1;MultiSport;2;60;150,50\r\n`,
        )
      })

      it('heads the file in English for an English centre', () => {
        expect(toVisitsCsv([], 'en')).toBe(`${BOM}Date;Start;Activity;Court;Provider;Cards;Minutes;Left to pay\r\n`)
      })

      it.each([
        ['=SUM(A1)', `"'=SUM(A1)"`],
        ['+420', `"'+420"`],
        ['-1', `"'-1"`],
        ['@cmd', `"'@cmd"`],
        ['  =1+1', `"'  =1+1"`],
        ['\t=1+1', `"'\t=1+1"`],
        ['\tTab', `"'\tTab"`],
        ['\r=1', `"'\r=1"`],
        ['=a;b"c', `"'=a;b""c"`],
      ])('neutralises %j in every text cell', (value, cell) => {
        for (const field of ['activityName', 'courtName', 'providerName'] as const)
          expect(
            toVisitsCsv([row({ [field]: value })], 'cs')
              .split('\r\n')
              .slice(1, -1)
              .join('\r\n'),
          ).toContain(cell)
      })

      it.each([
        ['a;b', `"a;b"`],
        ['say "hi"', `"say ""hi"""`],
        ['two\nlines', `"two\nlines"`],
      ])('quotes %j without an apostrophe', (value, cell) => {
        expect(cellsOf({ courtName: value })).toContain(`;${cell};`)
      })

      it('leaves a harmless name, also with a dash inside, as it is', () => {
        expect(cellsOf({ courtName: 'Kurt - A=1' })).toContain(';Kurt - A=1;')
      })
    })
  })
})
