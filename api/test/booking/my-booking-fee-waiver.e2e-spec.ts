import { INestApplication } from '@nestjs/common'
import { randomUUID } from 'node:crypto'
import request from 'supertest'

import { seedDefaultNumberSeries } from '../../prisma/seed/billing.seed'
import { TestUsername } from '../../prisma/seed/identities.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { CANCEL_PATH, MY_BOOKINGS_PATH, NO_SHOW_PATH } from '../../src/booking/config'
import { DUE_PARTS_PATH, RECEPTION_PAYMENTS_PATH, WRITE_OFF_PATH } from '../../src/payments/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { LedgerService } from '../../src/sales/ledger/ledger.service'
import { cardBooking, createCardTestApp, JIH, plusHours } from '../customer-desk/card-fixtures'
import { getAuthHeader } from '../utils/auth.utils'
import { centreUrl, inCentre } from '../utils/centre.utils'
import { freezeDate } from '../utils/clock.utils'
import { NOW, RECEPTION_BOOKINGS } from './reception-fixtures'

const FEE_MINOR = 30_000
const MY_BOOKINGS = centreUrl('jih', `/${MY_BOOKINGS_PATH}`)

describe('MyBookingsController: a written-off fee', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let days = 0
  let startsAt = new Date(NOW)

  const onJih = <T>(fn: Parameters<typeof inCentre<T>>[2]) => inCentre(db, JIH, fn)
  const post = (path: string, body: object, identity: TestUsername = 'test-reception') =>
    request(app.getHttpServer()).post(centreUrl('jih', path)).set(getAuthHeader(identity)).send(body)

  /** test-customer's own booking, a day after the last, so the fixtures never overlap on Kurt 4. */
  const booking = (extra: { paid?: boolean } = {}) => {
    days += 1
    startsAt = plusHours(new Date(NOW), days * 24)
    return onJih((tx) =>
      cardBooking(tx, { profileId: PEOPLE_IDS.jihCustomer, startsAt, status: 'confirmed_unpaid', ...extra }),
    )
  }
  const markNoShow = async (bookingId: string) => {
    freezeDate(plusHours(startsAt, 0.5).toISOString())
    const { version } = await onJih((tx) => tx.booking.findUniqueOrThrow({ where: { id: bookingId } }))
    await post(`${RECEPTION_BOOKINGS}/${bookingId}/${NO_SHOW_PATH}`, {
      expectedFeeMinor: FEE_MINOR,
      expectedVersion: version,
    }).expect(200)
  }
  /** A started booking marked a no-show by the desk: the 300 Kč fee, real postings. */
  const noShow = async (extra: { paid?: boolean } = {}) => {
    const ids = await booking(extra)
    await markNoShow(ids.bookingId)
    return ids
  }
  const partOf = (orderId: string, purpose: 'fee' | 'charge') =>
    onJih(async (tx) => (await tx.orderDuePart.findFirstOrThrow({ where: { orderId, purpose } })).id)
  const writeOff = (duePartId: string) =>
    post(`/${DUE_PARTS_PATH}/${duePartId}/${WRITE_OFF_PATH}`, { reason: 'goodwill' }, 'test-centre-admin').expect(204)
  const pay = (duePartId: string, bookingId: string, amountMinor: number) =>
    post(`/${RECEPTION_PAYMENTS_PATH}`, {
      clientRequestId: randomUUID(),
      items: [{ duePartId, bookingId, amountMinor }],
      tenders: [{ tender: 'card_terminal', amountMinor }],
    }).expect(201)
  /** What the route cannot do, as it takes what is outstanding whole: part of a share, on the ledger. */
  const writeOffPart = (orderId: string, duePartId: string, bookingId: string, outstandingMinor: number) =>
    onJih((tx) =>
      app.get(LedgerService).writeOff(tx, orderId, [{ orderId, duePartId, bookingId, outstandingMinor }], {
        actor: { kind: 'system', staffId: null },
        occurredAt: new Date(),
      }),
    )
  const mine = async (id: string) =>
    (await request(app.getHttpServer()).get(`${MY_BOOKINGS}/${id}`).set(getAuthHeader('test-customer')).expect(200))
      .body as { fee: unknown; payment: { outstandingMinor: number } }
  const listed = async (id: string) => {
    const res = await request(app.getHttpServer())
      .get(MY_BOOKINGS)
      .query({ scope: 'past', pageSize: 100 })
      .set(getAuthHeader('test-customer'))
      .expect(200)
    return (res.body.data as { id: string; fee: unknown }[]).find((row) => row.id === id)?.fee
  }

  beforeAll(async () => {
    ;({ app, db } = await createCardTestApp())
    await seedDefaultNumberSeries(db)
    await onJih((tx) =>
      tx.centreCompany.upsert({
        where: { centreId: JIH },
        create: {
          centreId: JIH,
          legalName: 'Sportcentrum s.r.o.',
          ico: '87654321',
          addressLines: ['Hlavní 1'],
          country: 'CZ',
          vatPayer: true,
        },
        update: {},
      }),
    )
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

  it('an unpaid no-show owes its whole fee, and nothing is waived', async () => {
    const { bookingId } = await noShow()
    const dto = await mine(bookingId)
    expect(dto.fee).toEqual({ amountMinor: FEE_MINOR, outstandingMinor: FEE_MINOR, waivedMinor: 0 })
    expect(dto.payment.outstandingMinor).toBe(FEE_MINOR)
  })

  it('a full write-off: nothing is owed, on the detail and in the list, and all of it is waived', async () => {
    const { bookingId, orderId } = await noShow()
    await writeOff(await partOf(orderId, 'fee'))

    const dto = await mine(bookingId)
    const fee = { amountMinor: FEE_MINOR, outstandingMinor: 0, waivedMinor: FEE_MINOR }
    expect(dto.fee).toEqual(fee)
    expect(dto.payment.outstandingMinor).toBe(0)
    expect(await listed(bookingId)).toEqual(fee)
  })

  it('a partial write-off: the remainder is owed', async () => {
    const { bookingId, orderId } = await noShow()
    await writeOffPart(orderId, await partOf(orderId, 'fee'), bookingId, 10_000)

    const dto = await mine(bookingId)
    expect(dto.fee).toEqual({ amountMinor: FEE_MINOR, outstandingMinor: 20_000, waivedMinor: 10_000 })
    expect(dto.payment.outstandingMinor).toBe(20_000)
  })

  it('a partial payment, then a write-off of the rest: nothing is owed, and only the rest is waived', async () => {
    const { bookingId, orderId } = await noShow()
    const part = await partOf(orderId, 'fee')
    await pay(part, bookingId, 10_000)
    expect((await mine(bookingId)).fee).toEqual({ amountMinor: FEE_MINOR, outstandingMinor: 20_000, waivedMinor: 0 })

    await writeOff(part)
    const dto = await mine(bookingId)
    expect(dto.fee).toEqual({ amountMinor: FEE_MINOR, outstandingMinor: 0, waivedMinor: 20_000 })
    expect(dto.payment.outstandingMinor).toBe(0)
  })

  it('a paid fee: nothing is owed and nothing is waived', async () => {
    const { bookingId, orderId } = await noShow()
    await pay(await partOf(orderId, 'fee'), bookingId, FEE_MINOR)
    expect((await mine(bookingId)).fee).toEqual({ amountMinor: FEE_MINOR, outstandingMinor: 0, waivedMinor: 0 })
  })

  it('a fee taken from what was paid: nothing is owed and nothing is waived', async () => {
    const { bookingId } = await noShow({ paid: true })
    expect((await mine(bookingId)).fee).toEqual({ amountMinor: FEE_MINOR, outstandingMinor: 0, waivedMinor: 0 })
  })

  it('a written-off cancellation fee reads the same', async () => {
    const { bookingId, orderId } = await booking()
    freezeDate(plusHours(startsAt, -3).toISOString())
    const feeMinor = 22_500
    await post(`${RECEPTION_BOOKINGS}/${bookingId}/${CANCEL_PATH}`, {
      expectedFeeMinor: feeMinor,
      expectedVersion: 0,
    }).expect(200)
    expect((await mine(bookingId)).fee).toEqual({ amountMinor: feeMinor, outstandingMinor: feeMinor, waivedMinor: 0 })

    await writeOff(await partOf(orderId, 'fee'))
    const dto = await mine(bookingId)
    expect(dto.fee).toEqual({ amountMinor: feeMinor, outstandingMinor: 0, waivedMinor: feeMinor })
    expect(dto.payment.outstandingMinor).toBe(0)
  })

  it('a charge written off is not a fee waived', async () => {
    const { bookingId, orderId } = await booking()
    await writeOff(await partOf(orderId, 'charge'))
    await markNoShow(bookingId)
    expect((await mine(bookingId)).fee).toEqual({ amountMinor: FEE_MINOR, outstandingMinor: FEE_MINOR, waivedMinor: 0 })
  })
})
