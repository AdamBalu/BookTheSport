import { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { CATALOGUE_IDS } from '../../prisma/seed/catalogue.seed'
import { BENEFIT_REPORT_PATH, VISITS_CSV_PATH } from '../../src/benefit-cards/config'
import { DAY_PATH, RECEPTION_CALENDAR_PATH, RECEPTION_PATH } from '../../src/booking/config'
import { ANONYMISE_PATH } from '../../src/customer-data/config'
import { BOOKINGS_PATH as CUSTOMER_BOOKINGS_PATH, CARD_PATH } from '../../src/customer-desk/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { SETTLEMENT, Settlement } from '../../src/sales/settlement/settlement.port'
import { createCardTestApp } from '../customer-desk/card-fixtures'
import { customerUrl, jihStaffId } from '../customer-desk/desk-fixtures'
import { plantCredit } from '../sales/credit-fixtures'
import { getAuthHeader } from '../utils/auth.utils'
import { centreUrl, inCentre } from '../utils/centre.utils'
import { AFTER_THEM, inTenant, JIH, RichProfile, richProfile, SURVIVOR } from './erasure-fixtures'

/** A row of these tables may lose only these columns' values in an erasure, whichever column its account sits in. */
const TOUCHABLE: Readonly<Record<string, readonly string[]>> = {
  booking: ['updated_by', 'updated_at'],
  booking_participant: ['updated_by', 'updated_at'],
  booking_event: ['actor_account_id'],
  sales_order: ['updated_by', 'updated_at'],
  sales_order_line: ['updated_by', 'updated_at'],
  sales_order_due_part: ['updated_by', 'updated_at'],
  checkin_attendance: ['updated_by', 'updated_at'],
  benefit_card_use: ['updated_by', 'updated_at'],
  customer_consent: [],
  audit_personal_data_access: [],
}

/** Keeps what is a figure or a fact of a booking, deep: money, statuses, instants, counts. Names and contacts drop out. */
const FIGURE = /minor|status|state|startsAt|endsAt|version|count|total|cards|minutes|visits|kind|payLater/i
const figuresOf = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(figuresOf)
  if (typeof value !== 'object' || value === null) return value
  const kept = Object.entries(value).flatMap(([key, child]): [string, unknown][] => {
    if (typeof child === 'object' && child !== null) return [[key, figuresOf(child)]]
    return FIGURE.test(key) ? [[key, child]] : []
  })
  return Object.fromEntries(kept)
}

/**
 * Customer-data design §2.7, §11 T2: the centre's figures are the same before and after, on a profile with a fee, a benefit
 * use and a multi-court order: nothing but the customer's name and contacts changes in any view, and the money, history and
 * benefit rows differ at most in the columns that held the customer's account.
 */
describe('Figures across an erasure', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let rich: RichProfile

  const get = async (url: string, query: object = {}) => {
    const res = await request(app.getHttpServer()).get(url).query(query).set(getAuthHeader('test-centre-admin'))
    expect({ url, status: res.status, body: res.status === 200 ? null : (res.body as unknown) }).toEqual({
      url,
      status: 200,
      body: null,
    })
    return res
  }

  const settlement = async () => {
    const port = app.get<Settlement>(SETTLEMENT, { strict: false })
    const orderIds = [rich.benefitOrderId, rich.multiCourtOrderId, rich.feeOrderId]
    const bookingIds = [rich.benefitBookingId, ...rich.multiCourtBookingIds, rich.feeBookingId]
    return inTenant(app, JIH, async (tx) => ({
      settled: [...(await port.settled(tx, orderIds)).entries()],
      settledByBooking: [...(await port.settledByBooking(tx, bookingIds)).entries()],
      owedPastDue: await port.owedPastDue(tx, SURVIVOR, new Date(AFTER_THEM)),
      outstanding: await port.outstandingPastDue(tx, SURVIVOR, new Date(AFTER_THEM)),
      credit: [...(await port.creditBalancesOf(tx, [SURVIVOR])).entries()],
    }))
  }

  const views = async () => {
    const day = { activityId: CATALOGUE_IDS.activities.squash, date: '2026-11-12' }
    const calendar = await get(centreUrl('jih', `/${RECEPTION_PATH}/${RECEPTION_CALENDAR_PATH}/${DAY_PATH}`), day)
    const history = await get(customerUrl(CUSTOMER_BOOKINGS_PATH, SURVIVOR), { scope: 'past' })
    const card = await get(customerUrl(CARD_PATH, SURVIVOR))
    const report = centreUrl('jih', `/${BENEFIT_REPORT_PATH}`)
    const reportBody = await get(report, { month: '2026-11' })
    const csv = await get(`${report}/${VISITS_CSV_PATH}`, { month: '2026-11' })
    const { bookings, debt } = card.body as { bookings?: unknown; debt: unknown }
    return {
      calendar: figuresOf(calendar.body),
      history: figuresOf(history.body),
      card: { debt: figuresOf(debt), bookings: figuresOf(bookings) },
      report: reportBody.body as unknown,
      visitsCsv: csv.text,
    }
  }

  const rawRows = async () => {
    const rows: Record<string, string[]> = {}
    for (const [table, columns] of Object.entries(TOUCHABLE)) {
      const without = columns.map((column) => ` - '${column}'`).join('')
      const found = await db.$queryRawUnsafe<{ row: string }[]>(
        `SELECT (to_jsonb(t)${without})::text AS row FROM "${table}" t WHERE t.centre_id = $1::uuid ORDER BY 1`,
        JIH,
      )
      rows[table] = found.map((row) => row.row)
    }
    return rows
  }

  let before: {
    settlement: Awaited<ReturnType<typeof settlement>>
    views: Awaited<ReturnType<typeof views>>
    raw: Awaited<ReturnType<typeof rawRows>>
  }

  beforeAll(async () => {
    ;({ app, db } = await createCardTestApp())
    rich = await richProfile(app, db)
    const staffId = await jihStaffId(db, 'test-reception')
    await inCentre(db, JIH, async (tx) => {
      await tx.booking.update({ where: { id: rich.benefitBookingId }, data: { status: 'completed' } })
      await tx.benefitCardUse.updateMany({
        where: { bookingId: rich.benefitBookingId },
        data: {
          cardsUsed: 1,
          coveredMinutes: 30,
          coveredMinor: 11_000,
          confirmedAt: new Date(AFTER_THEM),
          confirmedByStaffId: staffId,
        },
      })
      await plantCredit(tx, SURVIVOR, 25_000, new Date(AFTER_THEM))
    })
    before = { settlement: await settlement(), views: await views(), raw: await rawRows() }
    const res = await request(app.getHttpServer())
      .post(customerUrl(ANONYMISE_PATH, SURVIVOR))
      .set(getAuthHeader('test-centre-admin'))
      .send({ acceptDebt: true, acceptCredit: true })
    expect(res.status).toBe(200)
  })

  afterAll(async () => {
    await app.close()
  })

  it('compares real figures: a debt, a confirmed benefit visit, bookings in every view', () => {
    expect(before.settlement.credit).toEqual([[SURVIVOR, 25_000]])
    // A played unpaid charge is debt too since the ledger (payments design §2.2): the erased figures stay equal all the same.
    expect(before.settlement.owedPastDue).toBe(15_000 + 66_000)
    expect(before.settlement.outstanding.length).toBeGreaterThan(1)
    expect(JSON.stringify(before.views.report)).toContain('"visits":1')
    expect(before.views.visitsCsv.split('\n').length).toBeGreaterThan(1)
    expect((before.views.history as { total: number }).total).toBeGreaterThan(2)
    expect(JSON.stringify(before.views.calendar)).toContain('outstandingMinor')
    expect(before.raw.booking?.length).toBeGreaterThan(3)
  })

  it('settled, settledByBooking, owedPastDue and the outstanding parts are equal', async () => {
    expect(await settlement()).toEqual(before.settlement)
  })

  it("the calendar's outstanding, the booking history, the card's lines and the benefit report are equal", async () => {
    expect(await views()).toEqual(before.views)
  })

  it('no money row, booking status or version changed: only the columns that can hold the account', async () => {
    expect(await rawRows()).toEqual(before.raw)
  })
})
