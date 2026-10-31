import { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { TestUsername } from '../../prisma/seed/identities.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { CALENDAR_PATH, MY_BOOKINGS_PATH, MY_ORDERS_PATH } from '../../src/booking/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { getAuthHeader } from '../utils/auth.utils'
import { jihAt } from '../utils/booking.utils'
import { centreUrl, inCentre, OwnerTx } from '../utils/centre.utils'
import { freezeDate } from '../utils/clock.utils'
import {
  bookingSpecApp,
  bookViaApi,
  court,
  expectNotFound,
  freeTheCourts,
  JIH,
  ownerOrder,
  squashAt,
  UNKNOWN_BOOKING,
} from '../utils/my-bookings.utils'
import { expectSignedIn } from '../utils/security.utils'

const calendarOf = (id: string) => `/${MY_BOOKINGS_PATH}/${id}/${CALENDAR_PATH}`
const orderCalendarOf = (id: string) => `/${MY_ORDERS_PATH}/${id}/${CALENDAR_PATH}`
/** Tuesday 10 November 2026, 10:00 at jih (CET). */
const NOW = '2026-11-10T09:00:00.000Z'
const D = '2026-11-12'
const ADDRESS = {
  addressStreet: 'Sportovní 12, areál B',
  addressPostalCode: '602 00',
  addressCity: 'Brno; jih',
  addressNote: 'Vchod z\\zadu\nu parkoviště',
}

describe('MyBookingsController — calendar export', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let saved: Record<keyof typeof ADDRESS, string | null>

  const onJih = <T>(fn: (tx: OwnerTx) => Promise<T>): Promise<T> => inCentre(db, JIH, fn)
  const ics = (identity: TestUsername, id: string, slug = 'jih') =>
    request(app.getHttpServer())
      .get(centreUrl(slug, calendarOf(id)))
      .set(getAuthHeader(identity))

  beforeAll(async () => {
    ;({ app, db } = await bookingSpecApp())
    saved = await onJih((tx) =>
      tx.centreSite.findFirstOrThrow({
        where: { centreId: JIH },
        select: { addressStreet: true, addressPostalCode: true, addressCity: true, addressNote: true },
      }),
    )
    await onJih((tx) => tx.centreSite.updateMany({ where: { centreId: JIH }, data: ADDRESS }))
  })

  beforeEach(() => {
    freezeDate(NOW)
  })

  afterEach(async () => {
    jest.useRealTimers()
    await onJih(freeTheCourts)
  })

  afterAll(async () => {
    await onJih((tx) => tx.centreSite.updateMany({ where: { centreId: JIH }, data: saved }))
    await app.close()
  })

  it('401 without a token and with a garbage token', async () => {
    await expectSignedIn(app, 'get', centreUrl('jih', calendarOf(UNKNOWN_BOOKING)))
    await expectSignedIn(app, 'get', centreUrl('jih', orderCalendarOf(UNKNOWN_BOOKING)))
  })

  it('exports an upcoming booking: one VEVENT in UTC, RFC 5545 escaped, folded, no QR token (BKG-11)', async () => {
    const id = await bookViaApi(app, 'test-customer', squashAt(1, D, '19:00'))
    await onJih((tx) => tx.resource.update({ where: { id: court(1) }, data: { name: 'Kurt 1; venku, A\\B' } }))
    try {
      const res = await ics('test-customer', id).expect(200)
      expect(res.headers['content-type']).toBe('text/calendar; charset=utf-8')
      expect(res.headers['content-disposition']).toBe('attachment; filename="booking.ics"')
      const location = 'LOCATION:Sportovní 12\\, areál B\\, 602 00 Brno\\; jih\\, Vchod z\\\\zadu\\nu pa\r\n rkoviště'
      expect(res.text).toBe(
        [
          'BEGIN:VCALENDAR',
          'VERSION:2.0',
          'PRODID:-//BookTheSport//Booking//EN',
          'CALSCALE:GREGORIAN',
          'METHOD:PUBLISH',
          'BEGIN:VEVENT',
          `UID:${id}@jih`,
          'DTSTAMP:20261110T090000Z',
          'SEQUENCE:0',
          'DTSTART:20261112T180000Z',
          'DTEND:20261112T190000Z',
          'SUMMARY:Squash · Kurt 1\\; venku\\, A\\\\B',
          location,
          'END:VEVENT',
          'END:VCALENDAR',
          '',
        ].join('\r\n'),
      )
      const qrToken = await onJih((tx) => tx.booking.findUniqueOrThrow({ where: { id }, select: { qrToken: true } }))
      expect(res.text).not.toContain(qrToken.qrToken)
      for (const line of res.text.split('\r\n')) expect(Buffer.byteLength(line, 'utf8')).toBeLessThanOrEqual(75)
    } finally {
      await onJih((tx) => tx.resource.update({ where: { id: court(1) }, data: { name: 'Kurt 1' } }))
    }
  })

  it('numbers the event by the revision, and keeps the UID, so a calendar replaces a moved booking (RFC 5546)', async () => {
    const id = await bookViaApi(app, 'test-customer', squashAt(2, D, '18:00'))
    const sequence = async () => {
      const { text } = await ics('test-customer', id).expect(200)
      expect(text).toContain(`UID:${id}@jih`)
      return text.split('\r\n').filter((line) => line.startsWith('SEQUENCE:'))
    }
    expect(await sequence()).toEqual(['SEQUENCE:0'])

    const { orderId } = await onJih((tx) => tx.booking.findUniqueOrThrow({ where: { id }, select: { orderId: true } }))
    await onJih((tx) =>
      tx.orderLine.create({
        data: {
          centreId: JIH,
          orderId,
          bookingId: id,
          kind: 'court_time',
          revision: 1,
          quantity: 1,
          unitPriceMinor: 32000,
          amountMinor: 32000,
          vatRateBp: 0,
        },
      }),
    )
    expect(await sequence()).toEqual(['SEQUENCE:1'])
  })

  it('answers 404 for a past or cancelled booking, another customer, an unknown id and a foreign host (XC-3)', async () => {
    const id = await bookViaApi(app, 'test-customer', squashAt(2, D, '19:00'))
    await expectNotFound(
      [
        () => ics('test-customer-trusted', id),
        () => ics('test-customer', UNKNOWN_BOOKING),
        () => ics('test-customer', id, 'sever'),
      ],
      'The booking was not found.',
    )
    freezeDate('2026-11-12T19:00:00.000Z')
    await ics('test-customer', id).expect(404)
    freezeDate(NOW)
    await onJih((tx) => tx.booking.update({ where: { id }, data: { status: 'cancelled' } }))
    await ics('test-customer', id).expect(404)
  })
  it('exports a multi-court order as one file, one VEVENT per upcoming court (design §18.6)', async () => {
    const { orderId, bookingIds } = await onJih((tx) =>
      ownerOrder(tx, {
        profileId: PEOPLE_IDS.jihCustomer,
        courts: [4, 3],
        startsAt: jihAt(D, '19:00'),
        endsAt: jihAt(D, '20:00'),
        lineMinor: 32000,
      }),
    )
    const [kurt4, kurt3] = bookingIds as [string, string]
    const orderIcs = (identity: TestUsername) =>
      request(app.getHttpServer())
        .get(centreUrl('jih', orderCalendarOf(orderId)))
        .set(getAuthHeader(identity))
    const events = (text: string) => text.split('\r\n').filter((line) => /^(UID|SUMMARY):/.test(line))
    const res = await orderIcs('test-customer').expect(200)
    expect(res.headers['content-type']).toBe('text/calendar; charset=utf-8')
    expect(events(res.text)).toEqual([
      `UID:${kurt3}@jih`,
      'SUMMARY:Squash · Kurt 3',
      `UID:${kurt4}@jih`,
      'SUMMARY:Squash · Kurt 4',
    ])
    expect(res.text.match(/BEGIN:VCALENDAR/g)).toHaveLength(1)
    await onJih((tx) => tx.booking.update({ where: { id: kurt3 }, data: { status: 'cancelled' } }))
    expect(events((await orderIcs('test-customer').expect(200)).text)).toEqual([
      `UID:${kurt4}@jih`,
      'SUMMARY:Squash · Kurt 4',
    ])
    await expectNotFound(
      [
        () => orderIcs('test-customer-trusted'),
        () =>
          request(app.getHttpServer())
            .get(centreUrl('jih', orderCalendarOf(UNKNOWN_BOOKING)))
            .set(getAuthHeader('test-customer')),
      ],
      'The order was not found.',
    )
    await onJih((tx) => tx.booking.update({ where: { id: kurt4 }, data: { status: 'cancelled' } }))
    await orderIcs('test-customer').expect(404)
  })
})
