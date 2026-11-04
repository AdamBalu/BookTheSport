import { INestApplication } from '@nestjs/common'
import { randomUUID } from 'node:crypto'
import request from 'supertest'

import { Tender } from '../../generated/prisma'
import { seedDefaultNumberSeries } from '../../prisma/seed/billing.seed'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { TestUsername } from '../../prisma/seed/identities.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { StaffRoleEnum } from '../../src/auth/authorization/staff-role.enum'
import { BookingSettlementService } from '../../src/booking/settlement/booking-settlement.service'
import {
  DUE_PARTS_PATH,
  OPEN_ITEMS_PATH,
  PAYMENT_DUE_PATH,
  PAYMENT_INVOICE_PATH,
  PAYMENT_PREVIEW_PATH,
  RECEPTION_PAYMENTS_PATH,
  WRITE_OFF_PATH,
} from '../../src/payments/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { BillingService } from '../../src/sales/billing/billing.service'
import { tenderPosting } from '../../src/sales/ledger/posting'
import { lineOf, OrderFixtures, orderFixtures } from '../sales/order-fixtures'
import { anonymiseProfile } from '../utils/anonymised.utils'
import { getAuthHeader } from '../utils/auth.utils'
import { centreUrl, inCentre, OwnerTx } from '../utils/centre.utils'
import { postFixtureDebt } from '../utils/ledger.utils'
import { expectForeignCentre404, expectStaffProtected } from '../utils/security.utils'

const JIH = CENTRE_IDS.jih
const SEVER = CENTRE_IDS.sever
const PAYMENTS = centreUrl('jih', `/${RECEPTION_PAYMENTS_PATH}`)
const DUE = `${PAYMENTS}/${PAYMENT_DUE_PATH}`
const PREVIEW = `${PAYMENTS}/${PAYMENT_PREVIEW_PATH}`
const OPEN = `${PAYMENTS}/${OPEN_ITEMS_PATH}`
const writeOffUrl = (id: string) => centreUrl('jih', `/${DUE_PARTS_PATH}/${id}/${WRITE_OFF_PATH}`)
const invoiceUrl = (id: string) => `${PAYMENTS}/${id}/${PAYMENT_INVOICE_PATH}`
const NIL = '00000000-0000-4000-8000-000000000000'
const BUYER = { companyName: 'Firma s.r.o.', ico: '12345678', dic: 'CZ12345678', addressLines: ['Dlouhá 1', 'Brno'] }
const NOTHING_DUE = {
  statusCode: 409,
  code: 'NOTHING_DUE',
  message: 'This is more than is outstanding. It may have been paid in the meantime.',
}

interface Fixture {
  orderId: string
  bookingId: string
  duePartId: string
}

describe('DeskPaymentsController', () => {
  let fixtures: OrderFixtures
  let app: INestApplication
  let db: ExtendedPrismaClient
  let hour = 0

  const onJih = <T>(fn: (tx: OwnerTx) => Promise<T>) => inCentre(db, JIH, fn)

  /** A confirmed booking with its charge posted, in a free hour of the far-future fixture month. */
  const booking = async (totalMinor = 37000, profileId: string = PEOPLE_IDS.jihCustomer): Promise<Fixture> => {
    hour += 1
    const { orderId, bookingId } = await fixtures.confirmedBooking(1 + Math.floor(hour / 12), hour % 12, (id) => [
      lineOf(id, 'court_time', totalMinor),
    ])
    return onJih(async (tx) => {
      await tx.order.update({ where: { id: orderId }, data: { customerProfileId: profileId } })
      await tx.booking.update({ where: { id: bookingId }, data: { bookerProfileId: profileId } })
      const part = await tx.orderDuePart.findFirstOrThrow({ where: { orderId }, select: { id: true } })
      return { orderId, bookingId, duePartId: part.id }
    })
  }

  const item = (fixture: Fixture, amountMinor: number) => ({
    duePartId: fixture.duePartId,
    bookingId: fixture.bookingId,
    amountMinor,
  })
  const cash = (amountMinor: number, tenderedMinor?: number) => ({
    tender: 'cash',
    amountMinor,
    ...(tenderedMinor === undefined ? {} : { tenderedMinor }),
  })
  const terminal = (amountMinor: number) => ({ tender: 'card_terminal', amountMinor })
  const record = (
    items: object[],
    tenders: object[],
    clientRequestId: string = randomUUID(),
    identity: TestUsername = 'test-reception',
  ) =>
    request(app.getHttpServer()).post(PAYMENTS).set(getAuthHeader(identity)).send({ clientRequestId, items, tenders })
  const get = (url: string, identity: TestUsername = 'test-reception') =>
    request(app.getHttpServer()).get(url).set(getAuthHeader(identity))

  /** The money as entries: Σ per booking on the order account, and the centre's whole ledger. */
  const orderBalance = (orderId: string) =>
    onJih(async (tx) => {
      const { _sum } = await tx.ledgerEntry.aggregate({
        where: { centreId: JIH, account: { kind: 'order', orderId } },
        _sum: { amountMinor: true },
      })
      return Number(_sum.amountMinor ?? 0n)
    })
  const ledgerSum = (centreId: string = JIH) =>
    inCentre(db, centreId, async (tx) => {
      const { _sum } = await tx.ledgerEntry.aggregate({ where: { centreId }, _sum: { amountMinor: true } })
      return Number(_sum.amountMinor ?? 0n)
    })
  const systemBalance = (kind: 'cash' | 'card_terminal' | 'cash_rounding' | 'write_off') =>
    onJih(async (tx) => {
      const { _sum } = await tx.ledgerEntry.aggregate({
        where: { centreId: JIH, account: { kind } },
        _sum: { amountMinor: true },
      })
      return Number(_sum.amountMinor ?? 0n)
    })
  const statusOf = (bookingId: string) =>
    onJih(async (tx) => (await tx.booking.findUniqueOrThrow({ where: { id: bookingId } })).status)
  const nextReceipt = () =>
    onJih(
      async (tx) => (await tx.numberSeries.findFirstOrThrow({ where: { centreId: JIH, kind: 'receipt' } })).nextNumber,
    )
  const completeCompany = (centreId: string) =>
    inCentre(db, centreId, async (tx) => {
      const fields = {
        legalName: 'Sportcentrum s.r.o.',
        ico: '87654321',
        addressLines: ['Hlavní 1'],
        country: 'CZ' as const,
        vatPayer: true,
      }
      await tx.centreCompany.upsert({ where: { centreId }, create: { centreId, ...fields }, update: fields })
    })

  beforeAll(async () => {
    fixtures = await orderFixtures()
    ;({ app, db } = fixtures)
    await seedDefaultNumberSeries(db)
    await completeCompany(JIH)
    await completeCompany(SEVER)
  })

  afterAll(async () => {
    await app.close()
  })

  describe('security', () => {
    it('every route is staff-only, and the write-off is the centre admin alone', async () => {
      await expectStaffProtected(app, 'get', DUE, { minRole: StaffRoleEnum.RECEPTION })
      await expectStaffProtected(app, 'post', PREVIEW, { minRole: StaffRoleEnum.RECEPTION })
      await expectStaffProtected(app, 'post', PAYMENTS, { minRole: StaffRoleEnum.RECEPTION })
      await expectStaffProtected(app, 'get', OPEN, { minRole: StaffRoleEnum.RECEPTION })
      await expectStaffProtected(app, 'get', `${PAYMENTS}/${NIL}`, { minRole: StaffRoleEnum.RECEPTION })
      await expectStaffProtected(app, 'post', invoiceUrl(NIL), { minRole: StaffRoleEnum.RECEPTION })
      await expectStaffProtected(app, 'post', writeOffUrl(NIL), { minRole: StaffRoleEnum.CENTRE_ADMIN })
    })

    it('sever cannot see or pay for what is jih, and jih cannot reach sever', async () => {
      const part = await inCentre(db, SEVER, async (tx) => {
        const order = await tx.order.create({
          data: { centreId: SEVER, customerProfileId: PEOPLE_IDS.severCustomer, currency: 'EUR' },
        })
        const due = await tx.orderDuePart.create({
          data: {
            centreId: SEVER,
            orderId: order.id,
            seq: 1,
            purpose: 'fee',
            amountMinor: 1000,
            dueAt: new Date('2020-01-01T00:00:00Z'),
          },
        })
        await postFixtureDebt(tx, { id: due.id, orderId: order.id, amountMinor: 1000 })
        return due
      })
      const body = {
        clientRequestId: randomUUID(),
        items: [{ duePartId: part.id, bookingId: null, amountMinor: 1000 }],
        tenders: [cash(1000)],
      }
      await expectForeignCentre404(app, 'get', `${DUE}?orderId=${part.orderId}`)
      await expectForeignCentre404(app, 'get', `${DUE}?customerId=${PEOPLE_IDS.severCustomer}`)
      await expectForeignCentre404(app, 'post', PAYMENTS, body)
      await expectForeignCentre404(app, 'post', writeOffUrl(part.id), { reason: 'bad_debt' })

      const severPaid = await request(app.getHttpServer())
        .post(centreUrl('sever', `/${RECEPTION_PAYMENTS_PATH}`))
        .set(getAuthHeader('test-sever-reception'))
        .send(body)
        .expect(201)
      const paymentId = severPaid.body.payments[0].id as string
      await expectForeignCentre404(app, 'get', `${PAYMENTS}/${paymentId}`)
      await expectForeignCentre404(app, 'post', invoiceUrl(paymentId), BUYER)
      const open = await get(`${OPEN}?pageSize=1000`).expect(200)
      expect(open.body.data.map((row: { duePartId: string }) => row.duePartId)).not.toContain(part.id)
      // EUR takes no rounding, to the cent (payments design §2.11).
      expect(severPaid.body.payments[0]).toMatchObject({ tender: 'cash', amountMinor: 1000, roundingMinor: 0 })
    })
  })

  describe(`[GET] /${RECEPTION_PAYMENTS_PATH}/${PAYMENT_DUE_PATH}`, () => {
    it('answers by booking, with the booking asked about and the customer', async () => {
      const fixture = await booking(40000)
      const res = await get(`${DUE}?bookingId=${fixture.bookingId}`).expect(200)
      expect(res.headers['cache-control']).toContain('no-store')
      expect(res.body.customer).toEqual({ id: PEOPLE_IDS.jihCustomer, name: expect.any(String), anonymised: false })
      expect(res.body.currency).toBe('CZK')
      expect(res.body.items).toContainEqual({
        duePartId: fixture.duePartId,
        bookingId: fixture.bookingId,
        orderId: fixture.orderId,
        kind: 'charge',
        activityName: expect.any(String),
        resourceName: 'Kurt 4',
        startsAt: expect.any(String),
        outstandingMinor: 40000,
      })
    })

    it('by customer holds today and earlier and fees, not a later booking', async () => {
      const later = await booking(10000, PEOPLE_IDS.jihLimited)
      const earlier = await booking(20000, PEOPLE_IDS.jihLimited)
      await onJih((tx) =>
        tx.booking.update({
          where: { id: earlier.bookingId },
          data: { startsAt: new Date('2021-03-01T10:00:00Z'), endsAt: new Date('2021-03-01T11:00:00Z') },
        }),
      )
      const res = await get(`${DUE}?customerId=${PEOPLE_IDS.jihLimited}`).expect(200)
      const bookingIds = res.body.items.map((row: { bookingId: string }) => row.bookingId)
      expect(bookingIds).toContain(earlier.bookingId)
      expect(bookingIds).not.toContain(later.bookingId)
    })

    it('asks about exactly one thing', async () => {
      const none = await get(DUE).expect(400)
      expect(none.body.code).toBe('VALIDATION_FAILED')
      await get(`${DUE}?customerId=${NIL}&orderId=${NIL}`).expect(400)
    })
  })

  describe(`[POST] /${RECEPTION_PAYMENTS_PATH}/${PAYMENT_PREVIEW_PATH}`, () => {
    it('answers the rounded figure and the change, and writes nothing', async () => {
      const fixture = await booking(37049)
      const before = await ledgerSum()
      const res = await request(app.getHttpServer())
        .post(PREVIEW)
        .set(getAuthHeader('test-reception'))
        .send({ items: [item(fixture, 37049)], tenders: [cash(37049, 50000)] })
        .expect(200)
      expect(res.body).toEqual({
        totalMinor: 37049,
        tenders: [{ tender: 'cash', dueMinor: 37049, amountMinor: 37000, roundingMinor: -49, changeMinor: 13000 }],
      })
      expect(await orderBalance(fixture.orderId)).toBe(37049)
      expect(await ledgerSum()).toBe(before)
    })

    it('refuses above what is outstanding with 409 NOTHING_DUE, as the payment would (breaker S3)', async () => {
      const fixture = await booking(30000)
      const preview = (amountMinor: number) =>
        request(app.getHttpServer())
          .post(PREVIEW)
          .set(getAuthHeader('test-reception'))
          .send({ items: [item(fixture, amountMinor)], tenders: [terminal(amountMinor)] })
      const above = await preview(90000)
      expect({ status: above.status, body: above.body }).toEqual({ status: 409, body: NOTHING_DUE })
      await preview(30000).expect(200)
      // A sale previews before its due part exists: the product's id stands in, and only the sum counts.
      const product = await onJih((tx) =>
        tx.product.create({
          data: {
            centreId: JIH,
            updatedBy: 'seed',
            kind: 'gift_voucher',
            name: 'Poukaz náhledu',
            priceMinor: 50000,
            vatRateBp: 0,
            voucherValueMinor: 50000,
          },
          select: { id: true },
        }),
      )
      const salePreview = (duePartId: string) =>
        request(app.getHttpServer())
          .post(PREVIEW)
          .set(getAuthHeader('test-reception'))
          .send({ items: [{ duePartId, bookingId: null, amountMinor: 50000 }], tenders: [terminal(50000)] })
      const sale = await salePreview(product.id)
      expect({ status: sale.status, total: sale.body.totalMinor }).toEqual({ status: 200, total: 50000 })
    })

    it('refuses an id that is neither a due part nor a product with 404, as the payment would', async () => {
      const res = await request(app.getHttpServer())
        .post(PREVIEW)
        .set(getAuthHeader('test-reception'))
        .send({ items: [{ duePartId: randomUUID(), bookingId: null, amountMinor: 50000 }], tenders: [terminal(50000)] })
      expect({ status: res.status, body: res.body }).toEqual({
        status: 404,
        body: { statusCode: 404, code: 'NOT_FOUND', message: 'A due part was not found.' },
      })
    })
  })

  describe(`[POST] /${RECEPTION_PAYMENTS_PATH}`, () => {
    it('a single cash payment: one payment, one receipt, the booking paid, a number taken', async () => {
      const fixture = await booking(37000)
      const nextBefore = await nextReceipt()
      const res = await record([item(fixture, 37000)], [cash(37000, 50000)]).expect(201)
      expect(res.body).toEqual({
        payments: [
          {
            id: expect.any(String),
            tender: 'cash',
            amountMinor: 37000,
            roundingMinor: 0,
            tenderedMinor: 50000,
            changeMinor: 13000,
            receipt: {
              id: expect.any(String),
              number: expect.stringMatching(/^D\d{4}-\d{5}$/),
              kind: 'receipt',
              issuedAt: expect.any(String),
              totalMinor: 37000,
              currency: 'CZK',
              testMode: false,
              ready: true,
            },
          },
        ],
      })
      expect(await nextReceipt()).toBe(nextBefore + 1)
      expect(await orderBalance(fixture.orderId)).toBe(0)
      expect(await statusOf(fixture.bookingId)).toBe('confirmed_paid')
      expect(await ledgerSum()).toBe(0)
    })

    it('a split: two payments and two receipts in one request, each with its own posting', async () => {
      const fixture = await booking(70000)
      const cashBefore = await systemBalance('cash')
      const terminalBefore = await systemBalance('card_terminal')
      const nextBefore = await nextReceipt()
      const res = await record([item(fixture, 70000)], [cash(30000), terminal(40000)]).expect(201)
      expect(res.body.payments).toHaveLength(2)
      expect(new Set(res.body.payments.map((row: { receipt: { number: string } }) => row.receipt.number)).size).toBe(2)
      expect(await nextReceipt()).toBe(nextBefore + 2)
      expect(await systemBalance('cash')).toBe(cashBefore + 30000)
      expect(await systemBalance('card_terminal')).toBe(terminalBefore + 40000)
      expect(await statusOf(fixture.bookingId)).toBe('confirmed_paid')
      const rows = await onJih((tx) =>
        tx.payment.findMany({
          where: { centreId: JIH, id: { in: res.body.payments.map((row: { id: string }) => row.id) } },
          select: { ledgerTransactionId: true, parts: { select: { amountMinor: true, bookingId: true } } },
        }),
      )
      expect(new Set(rows.map((row) => row.ledgerTransactionId)).size).toBe(2)
      expect(rows.flatMap((row) => row.parts.map((part) => part.amountMinor)).sort()).toEqual([30000, 40000])
    })

    it('two tenders of one kind in one request are refused', async () => {
      const fixture = await booking(20000)
      const res = await record([item(fixture, 20000)], [cash(10000), cash(10000)]).expect(400)
      expect(res.body.code).toBe('VALIDATION_FAILED')
    })

    it('a partial payment leaves the rest outstanding and the booking unpaid', async () => {
      const fixture = await booking(30000)
      await record([item(fixture, 10000)], [terminal(10000)]).expect(201)
      expect(await orderBalance(fixture.orderId)).toBe(20000)
      expect(await statusOf(fixture.bookingId)).toBe('confirmed_unpaid')
      const due = await get(`${DUE}?bookingId=${fixture.bookingId}`).expect(200)
      expect(
        due.body.items.find((row: { bookingId: string }) => row.bookingId === fixture.bookingId).outstandingMinor,
      ).toBe(20000)
    })

    it('one sum over several orders credits each, and a debt on another order with it', async () => {
      const a = await booking(10000, PEOPLE_IDS.jihDebt)
      const b = await booking(25000, PEOPLE_IDS.jihDebt)
      const fee = await onJih(async (tx) => {
        const part = await tx.orderDuePart.create({
          data: {
            centreId: JIH,
            orderId: b.orderId,
            seq: 2,
            purpose: 'fee',
            amountMinor: 5000,
            dueAt: new Date('2020-01-01T00:00:00Z'),
          },
        })
        await postFixtureDebt(tx, { id: part.id, orderId: b.orderId, amountMinor: 5000 }, b.bookingId)
        return part
      })
      const res = await record(
        [item(a, 10000), item(b, 25000), { duePartId: fee.id, bookingId: b.bookingId, amountMinor: 5000 }],
        [cash(40000)],
      ).expect(201)
      expect(res.body.payments).toHaveLength(1)
      expect(await orderBalance(a.orderId)).toBe(0)
      expect(await orderBalance(b.orderId)).toBe(0)
      expect(await statusOf(a.bookingId)).toBe('confirmed_paid')
      expect(await statusOf(b.bookingId)).toBe('confirmed_paid')
      const entries = await onJih((tx) =>
        tx.ledgerEntry.findMany({
          where: { centreId: JIH, orderDuePartId: fee.id, transaction: { kind: 'payment' } },
          select: { amountMinor: true, bookingId: true },
        }),
      )
      expect(entries).toEqual([{ amountMinor: -5000n, bookingId: b.bookingId }])
    })

    it('an item with no booking walks the part in display order, each court up to its outstanding', async () => {
      const first = await booking(10000)
      const second = await fixtures.inJih(async (tx) => {
        const created = await tx.booking.create({
          data: {
            ...(await tx.booking.findUniqueOrThrow({
              where: { id: first.bookingId },
              select: {
                centreId: true,
                resourceId: true,
                activityId: true,
                orderId: true,
                bookerProfileId: true,
                cancellationPolicyId: true,
                source: true,
              },
            })),
            status: 'confirmed_unpaid',
            startsAt: new Date('2042-06-01T12:00:00Z'),
            endsAt: new Date('2042-06-01T13:00:00Z'),
            qrToken: randomUUID(),
          },
          select: { id: true },
        })
        await postFixtureDebt(tx, { id: first.duePartId, orderId: first.orderId, amountMinor: 8000 }, created.id)
        return created.id
      })
      await record([{ duePartId: first.duePartId, bookingId: null, amountMinor: 15000 }], [terminal(15000)]).expect(201)
      const shares = await onJih(async (tx) =>
        tx.paymentPart.findMany({
          where: { centreId: JIH, orderDuePartId: first.duePartId },
          select: { bookingId: true, amountMinor: true },
          orderBy: { id: 'asc' },
        }),
      )
      expect(shares).toEqual([
        { bookingId: first.bookingId, amountMinor: 10000 },
        { bookingId: second, amountMinor: 5000 },
      ])
    })

    it('a replay of the clientRequestId answers the first answer and posts one transaction', async () => {
      const fixture = await booking(20000)
      const clientRequestId = randomUUID()
      const count = () =>
        onJih((tx) =>
          tx.ledgerTransaction.count({
            where: { centreId: JIH, entries: { some: { account: { orderId: fixture.orderId } } }, kind: 'payment' },
          }),
        )
      const first = await record([item(fixture, 20000)], [cash(5000), terminal(15000)], clientRequestId).expect(201)
      const nextBefore = await nextReceipt()
      const second = await record([item(fixture, 20000)], [cash(5000), terminal(15000)], clientRequestId).expect(201)
      expect(second.body).toEqual(first.body)
      expect(await count()).toBe(2)
      expect(await nextReceipt()).toBe(nextBefore)
    })

    it('an id already used for another booking is 409, so the desk never reads it as paid', async () => {
      const paid = await booking(20000)
      const unpaid = await booking(15000, PEOPLE_IDS.jihWatch)
      const clientRequestId = randomUUID()
      const first = await record([item(paid, 20000)], [terminal(20000)], clientRequestId).expect(201)
      const res = await record([item(unpaid, 15000)], [cash(15000)], clientRequestId)
      expect([res.status, (res.body as { code: string }).code]).toEqual([409, 'CONFLICT'])
      expect(await orderBalance(unpaid.orderId)).toBe(15000)
      expect((await record([item(paid, 20000)], [terminal(20000)], clientRequestId).expect(201)).body).toEqual(
        first.body,
      )
    })

    it('above what is outstanding is 409 NOTHING_DUE, and nothing is written', async () => {
      const fixture = await booking(20000)
      const res = await record([item(fixture, 20001)], [terminal(20001)]).expect(409)
      expect(res.body).toEqual(NOTHING_DUE)
      expect(await orderBalance(fixture.orderId)).toBe(20000)
      await record([item(fixture, 20000)], [terminal(20000)]).expect(201)
      const again = await record([item(fixture, 1)], [terminal(1)]).expect(409)
      expect(again.body).toEqual(NOTHING_DUE)
    })

    it('Σ items ≠ Σ tenders is 400 PAYMENT_AMOUNT_MISMATCH', async () => {
      const fixture = await booking(20000)
      const res = await record([item(fixture, 20000)], [terminal(19999)]).expect(400)
      expect(res.body).toEqual({
        statusCode: 400,
        code: 'PAYMENT_AMOUNT_MISMATCH',
        message: 'The tenders do not add up to the items being paid.',
      })
    })

    it('what is tendered must cover the sum, and only cash is tendered', async () => {
      const fixture = await booking(20000)
      await record([item(fixture, 20000)], [cash(20000, 19900)]).expect(400)
      await record([item(fixture, 20000)], [{ ...terminal(20000), tenderedMinor: 30000 }]).expect(400)
    })

    it('a client sending tender gateway gets 400, as it does for an undeclared property', async () => {
      const fixture = await booking(20000)
      const res = await record([item(fixture, 20000)], [{ tender: Tender.gateway, amountMinor: 20000 }]).expect(400)
      expect(res.body.code).toBe('VALIDATION_FAILED')
      expect(res.body.details).toEqual([
        'tenders.0.tender must be one of the following values: cash, card_terminal, credit, voucher',
      ])
      const extra = await request(app.getHttpServer())
        .post(PAYMENTS)
        .set(getAuthHeader('test-reception'))
        .send({ clientRequestId: randomUUID(), items: [item(fixture, 1)], tenders: [terminal(1)], cardNumber: '4' })
        .expect(400)
      expect(extra.body.details).toEqual(['property cardNumber should not exist'])
    })

    it.each([
      ['down', 37049, 37000, -49],
      ['up', 37050, 37100, 50],
    ])(
      'cash rounds %s at CZK: the order settles to the haléř and the zero sum holds',
      async (_way, due, drawn, rounding) => {
        const fixture = await booking(due)
        const cashBefore = await systemBalance('cash')
        const roundingBefore = await systemBalance('cash_rounding')
        const res = await record([item(fixture, due)], [cash(due)]).expect(201)
        expect(res.body.payments[0]).toMatchObject({ amountMinor: drawn, roundingMinor: rounding })
        expect(res.body.payments[0].receipt.totalMinor).toBe(drawn)
        expect(await orderBalance(fixture.orderId)).toBe(0)
        expect(await systemBalance('cash')).toBe(cashBefore + drawn)
        expect(await systemBalance('cash_rounding')).toBe(roundingBefore - rounding)
        expect(await statusOf(fixture.bookingId)).toBe('confirmed_paid')
        expect(await ledgerSum()).toBe(0)
      },
    )

    it('a sum that rounds to nothing in cash is refused, and goes through on the terminal', async () => {
      const fixture = await booking(40)
      const res = await record([item(fixture, 40)], [cash(40)]).expect(400)
      expect(res.body.code).toBe('PAYMENT_AMOUNT_MISMATCH')
      await record([item(fixture, 40)], [terminal(40)]).expect(201)
    })

    it('an incomplete company is 409 COMPANY_INCOMPLETE', async () => {
      const fixture = await booking(20000)
      await onJih((tx) => tx.centreCompany.update({ where: { centreId: JIH }, data: { ico: null } }))
      try {
        const res = await record([item(fixture, 20000)], [cash(20000)]).expect(409)
        expect(res.body.code).toBe('COMPANY_INCOMPLETE')
      } finally {
        await completeCompany(JIH)
      }
    })

    it('an anonymised profile pays by orderId with no profile rule, and the receipt holds no name', async () => {
      const fixture = await booking(20000, PEOPLE_IDS.jihWatch)
      const person = await onJih((tx) =>
        tx.person.findFirstOrThrow({ where: { customerProfileId: PEOPLE_IDS.jihWatch, relation: 'self' } }),
      )
      await onJih((tx) => anonymiseProfile(tx, PEOPLE_IDS.jihWatch, new Date()))
      const due = await get(`${DUE}?orderId=${fixture.orderId}`).expect(200)
      expect(due.body.customer).toEqual({
        id: PEOPLE_IDS.jihWatch,
        name: 'Anonymizovaný profil',
        anonymised: true,
      })
      const res = await record([item(fixture, 20000)], [cash(20000)]).expect(201)
      const document = await onJih((tx) =>
        tx.billingDocument.findUniqueOrThrow({ where: { id: res.body.payments[0].receipt.id } }),
      )
      expect(document.buyer).toBeNull()
      expect(document.subjectProfileId).toBeNull()
      const printed = JSON.stringify(document)
      expect(printed).not.toContain(person.lastName)
      expect(printed).not.toContain('Anonymizovan')
      const open = await onJih((tx) => tx.payment.findUniqueOrThrow({ where: { id: res.body.payments[0].id } }))
      expect(open.customerProfileId).toBe(PEOPLE_IDS.jihWatch)
    })

    it('a survivor and its merged duplicate count as one payer; anybody else is 400', async () => {
      const survivor = await booking(10000, PEOPLE_IDS.jihTrusted)
      const duplicate = await booking(10000, PEOPLE_IDS.jihDebt)
      const stranger = await booking(10000, PEOPLE_IDS.jihLimited)
      const refused = await record([item(survivor, 10000), item(stranger, 10000)], [cash(20000)]).expect(400)
      expect(refused.body.code).toBe('VALIDATION_FAILED')
      await onJih((tx) =>
        tx.customerProfile.update({
          where: { id: PEOPLE_IDS.jihDebt },
          data: {
            mergedIntoId: PEOPLE_IDS.jihTrusted,
            mergedAt: new Date(),
            emailNormalized: null,
            phoneE164: null,
            userAccountId: null,
          },
        }),
      )
      const res = await record([item(survivor, 10000), item(duplicate, 10000)], [cash(20000)]).expect(201)
      const payment = await onJih((tx) => tx.payment.findUniqueOrThrow({ where: { id: res.body.payments[0].id } }))
      expect(payment.customerProfileId).toBe(PEOPLE_IDS.jihTrusted)
    })

    it('audits tender, sum and ids under money, with no personal value', async () => {
      const fixture = await booking(11100)
      const res = await record([item(fixture, 11100)], [cash(11100)]).expect(201)
      const paymentId = res.body.payments[0].id as string
      const entry = await onJih((tx) =>
        tx.auditLogEntry.findFirstOrThrow({ where: { centreId: JIH, entityType: 'Payment', entityId: paymentId } }),
      )
      expect(entry.actorKind).toBe('staff')
      expect(entry.newValues).toEqual({
        tender: 'cash',
        amountMinor: 11100,
        roundingMinor: 0,
        orderIds: [fixture.orderId],
        bookingIds: [fixture.bookingId],
        customerProfileId: PEOPLE_IDS.jihCustomer,
      })
    })
  })

  describe('syncPaid', () => {
    it('follows the money both ways, with an event per change', async () => {
      const fixture = await booking(10000)
      await record([item(fixture, 10000)], [terminal(10000)]).expect(201)
      expect(await statusOf(fixture.bookingId)).toBe('confirmed_paid')
      const versionPaid = await onJih(
        async (tx) => (await tx.booking.findUniqueOrThrow({ where: { id: fixture.bookingId } })).version,
      )
      await onJih(async (tx) => {
        await tx.orderLine.create({
          data: { ...lineOf(fixture.bookingId, 'surcharge', 2000), centreId: JIH, orderId: fixture.orderId },
        })
        await app
          .get(BookingSettlementService)
          .syncPaid(tx, [fixture.bookingId], { kind: 'system', accountId: null }, new Date())
      })
      expect(await statusOf(fixture.bookingId)).toBe('confirmed_unpaid')
      const row = await onJih((tx) => tx.booking.findUniqueOrThrow({ where: { id: fixture.bookingId } }))
      expect(row.version).toBe(versionPaid + 1)
      const events = await onJih((tx) =>
        tx.bookingEvent.findMany({
          where: { centreId: JIH, bookingId: fixture.bookingId, kind: 'status_changed' },
          select: { fromStatus: true, toStatus: true, actorKind: true },
          orderBy: { id: 'asc' },
        }),
      )
      expect(events).toEqual([
        { fromStatus: 'confirmed_unpaid', toStatus: 'confirmed_paid', actorKind: 'staff' },
        { fromStatus: 'confirmed_paid', toStatus: 'confirmed_unpaid', actorKind: 'system' },
      ])
    })

    it('completes a played booking the money was holding open, and leaves one still owing', async () => {
      const played = await booking(10000)
      const short = await booking(10000)
      await onJih(async (tx) => {
        await tx.centreSettings.update({ where: { centreId: JIH }, data: { checkInMode: 'when_needed' } })
        for (const [index, { bookingId }] of [played, short].entries())
          await tx.booking.update({
            where: { id: bookingId },
            data: {
              startsAt: new Date(Date.UTC(2021, 3, 1 + index, 10)),
              endsAt: new Date(Date.UTC(2021, 3, 1 + index, 11)),
            },
          })
      })
      await record([item(played, 10000)], [terminal(10000)]).expect(201)
      await record([item(short, 5000)], [terminal(5000)]).expect(201)
      expect(await statusOf(played.bookingId)).toBe('completed')
      expect(await statusOf(short.bookingId)).toBe('confirmed_unpaid')
    })
  })

  describe(`[GET] /${RECEPTION_PAYMENTS_PATH}/:paymentId`, () => {
    it('answers the refundable amount, the documents and who recorded it', async () => {
      const fixture = await booking(37049)
      const res = await record([item(fixture, 37049)], [cash(37049, 40000)]).expect(201)
      const paymentId = res.body.payments[0].id as string
      const detail = await get(`${PAYMENTS}/${paymentId}`).expect(200)
      expect(detail.body).toMatchObject({
        id: paymentId,
        tender: 'cash',
        status: 'paid',
        amountMinor: 37000,
        roundingMinor: -49,
        tenderedMinor: 40000,
        refundableMinor: 37049,
        refunds: [],
        parts: [
          {
            duePartId: fixture.duePartId,
            bookingId: fixture.bookingId,
            orderId: fixture.orderId,
            amountMinor: 37049,
          },
        ],
      })
      expect(detail.body.documents.map((row: { kind: string }) => row.kind)).toEqual(['receipt'])
      await get(`${PAYMENTS}/${NIL}`).expect(404)
    })
  })

  describe(`[POST] /${RECEPTION_PAYMENTS_PATH}/:paymentId/${PAYMENT_INVOICE_PATH}`, () => {
    const invoice = (paymentId: string, body: object = BUYER) =>
      request(app.getHttpServer()).post(invoiceUrl(paymentId)).set(getAuthHeader('test-reception')).send(body)

    it('issues one with the buyer, its own number, and audits no buyer; a second is 409', async () => {
      const fixture = await booking(24200)
      const paid = await record([item(fixture, 24200)], [terminal(24200)]).expect(201)
      const paymentId = paid.body.payments[0].id as string
      const receipt = await onJih((tx) =>
        tx.billingDocument.findFirstOrThrow({ where: { centreId: JIH, paymentId, kind: 'receipt' } }),
      )
      expect(receipt.buyer).toBeNull()
      expect(receipt.retainUntil?.getUTCMonth()).toBe(11)

      const res = await invoice(paymentId).expect(201)
      expect(res.body).toMatchObject({ kind: 'invoice', totalMinor: 24200, number: expect.stringMatching(/^F\d{4}-/) })
      const row = await onJih((tx) => tx.billingDocument.findUniqueOrThrow({ where: { id: res.body.id } }))
      expect(row.buyer).toEqual(BUYER)
      expect(row.subjectProfileId).toBe(PEOPLE_IDS.jihCustomer)
      expect(row.vatBreakdown).toEqual([{ rateBp: 2100, grossMinor: 24200, vatMinor: 4200 }])
      const entry = await onJih((tx) =>
        tx.auditLogEntry.findFirstOrThrow({
          where: { centreId: JIH, entityType: 'BillingDocument', entityId: row.id },
        }),
      )
      expect(JSON.stringify(entry.newValues)).not.toContain(BUYER.companyName)
      expect(JSON.stringify(entry.newValues)).not.toContain(BUYER.ico)

      const again = await invoice(paymentId).expect(409)
      expect(again.body.code).toBe('INVOICE_EXISTS')
    })

    it('checks only the shape of the buyer', async () => {
      const res = await invoice(NIL, { companyName: '', ico: '123', dic: 'x', addressLines: [] }).expect(400)
      expect(res.body.code).toBe('VALIDATION_FAILED')
    })
  })

  describe(`[GET] /${RECEPTION_PAYMENTS_PATH}/${OPEN_ITEMS_PATH}`, () => {
    it('lists every past-due item oldest first, in a page, with the anonymised label', async () => {
      const newer = await booking(10000, PEOPLE_IDS.jihWatch)
      const older = await booking(20000, PEOPLE_IDS.jihLimited)
      const future = await booking(30000)
      await onJih(async (tx) => {
        await tx.orderDuePart.update({
          where: { id: newer.duePartId },
          data: { dueAt: new Date('2019-02-02T00:00:00Z') },
        })
        await tx.orderDuePart.update({
          where: { id: older.duePartId },
          data: { dueAt: new Date('2019-01-01T00:00:00Z') },
        })
      })
      const res = await get(`${OPEN}?pageSize=1000`).expect(200)
      const ids = res.body.data.map((row: { duePartId: string }) => row.duePartId)
      expect(ids).not.toContain(future.duePartId)
      expect(ids.indexOf(older.duePartId)).toBeLessThan(ids.indexOf(newer.duePartId))
      const row = res.body.data.find((open: { duePartId: string }) => open.duePartId === newer.duePartId)
      expect(row).toMatchObject({
        orderId: newer.orderId,
        kind: 'charge',
        outstandingMinor: 10000,
        dueAt: '2019-02-02T00:00:00.000Z',
        customer: { id: PEOPLE_IDS.jihWatch, name: 'Anonymizovaný profil', anonymised: true },
      })
      const page = await get(`${OPEN}?pageSize=1&pageNumber=0`).expect(200)
      expect(page.body).toMatchObject({ pageSize: 1, pageNumber: 0, total: res.body.total })
      expect(page.body.data).toHaveLength(1)
    })
  })

  describe(`[POST] /${DUE_PARTS_PATH}/:duePartId/${WRITE_OFF_PATH}`, () => {
    const writeOff = (id: string, body: object, identity: TestUsername = 'test-centre-admin') =>
      request(app.getHttpServer()).post(writeOffUrl(id)).set(getAuthHeader(identity)).send(body)

    it('posts fee_waiver and a fee_waived event, audited with no note, and the debt is gone', async () => {
      const fixture = await booking(20500)
      await onJih((tx) =>
        tx.orderDuePart.update({ where: { id: fixture.duePartId }, data: { dueAt: new Date('2019-03-03T00:00:00Z') } }),
      )
      const before = await systemBalance('write_off')
      await writeOff(fixture.duePartId, { reason: 'other' }).expect(204)
      expect(await orderBalance(fixture.orderId)).toBe(0)
      expect(await systemBalance('write_off')).toBe(before + 20500)
      expect(await ledgerSum()).toBe(0)
      const transaction = await onJih((tx) =>
        tx.ledgerTransaction.findFirstOrThrow({
          where: { centreId: JIH, kind: 'fee_waiver', entries: { some: { orderDuePartId: fixture.duePartId } } },
        }),
      )
      expect(transaction.actorKind).toBe('staff')
      const event = await onJih((tx) =>
        tx.bookingEvent.findFirstOrThrow({
          where: { centreId: JIH, bookingId: fixture.bookingId, kind: 'fee_waived' },
        }),
      )
      expect(event.details).toEqual({ waivedFeeMinor: 20500, reason: 'other' })
      const entry = await onJih((tx) =>
        tx.auditLogEntry.findFirstOrThrow({
          where: { centreId: JIH, entityType: 'DuePartWriteOff', entityId: fixture.duePartId },
        }),
      )
      expect(entry.newValues).toEqual({
        reason: 'other',
        amountMinor: 20500,
        orderId: fixture.orderId,
      })
      const again = await writeOff(fixture.duePartId, { reason: 'bad_debt' }).expect(409)
      expect(again.body.code).toBe('NOTHING_DUE')
    })

    it('takes no free text, and a played booking written off stops needing the desk', async () => {
      const fixture = await booking(12000)
      await onJih(async (tx) => {
        await tx.centreSettings.update({ where: { centreId: JIH }, data: { checkInMode: 'when_needed' } })
        await tx.booking.update({
          where: { id: fixture.bookingId },
          data: { startsAt: new Date('2021-05-05T10:00:00Z'), endsAt: new Date('2021-05-05T11:00:00Z') },
        })
      })
      const refused = await writeOff(fixture.duePartId, { reason: 'other', note: 'Dohoda s panem Novákem' }).expect(400)
      expect(refused.body.code).toBe('VALIDATION_FAILED')
      await writeOff(fixture.duePartId, { reason: 'goodwill' }).expect(204)
      expect(await statusOf(fixture.bookingId)).toBe('completed')
    })

    it('reception is 403 and a missing part 404', async () => {
      const fixture = await booking(12000)
      const res = await writeOff(fixture.duePartId, { reason: 'bad_debt' }, 'test-reception').expect(403)
      expect(res.body.code).toBe('FORBIDDEN')
      expect(await orderBalance(fixture.orderId)).toBe(12000)
      await writeOff(NIL, { reason: 'bad_debt' }).expect(404)
    })
  })

  describe('seams for the credit card (credit design §8.1)', () => {
    it('tenderPosting names the debit account and the kind of every tender', () => {
      const money = [Tender.gateway, Tender.cash, Tender.card_terminal]
      expect(money.map((tender) => [tender, tenderPosting(tender)])).toEqual([
        ['gateway', { account: 'gateway_clearing', kind: 'payment' }],
        ['cash', { account: 'cash', kind: 'payment' }],
        ['card_terminal', { account: 'card_terminal', kind: 'payment' }],
      ])
    })

    it('an order with no booking pays by its due part, and a credit note works with no payment or original', async () => {
      const { orderId, duePartId } = await onJih(async (tx) => {
        const order = await tx.order.create({
          data: { centreId: JIH, customerProfileId: PEOPLE_IDS.jihCustomer, currency: 'CZK' },
        })
        const part = await tx.orderDuePart.create({
          data: {
            centreId: JIH,
            orderId: order.id,
            seq: 1,
            purpose: 'charge',
            amountMinor: 50000,
            dueAt: new Date('2019-01-01T00:00:00Z'),
          },
        })
        await tx.orderLine.create({
          data: {
            centreId: JIH,
            orderId: order.id,
            bookingId: null,
            kind: 'product',
            label: 'Permanentka',
            quantity: 1,
            unitPriceMinor: 50000,
            amountMinor: 50000,
            vatRateBp: 2100,
          },
        })
        await postFixtureDebt(tx, { id: part.id, orderId: order.id, amountMinor: 50000 })
        return { orderId: order.id, duePartId: part.id }
      })
      const paid = await record([{ duePartId, bookingId: null, amountMinor: 50000 }], [terminal(50000)]).expect(201)
      expect(await orderBalance(orderId)).toBe(0)
      const receipt = await onJih((tx) =>
        tx.billingDocument.findUniqueOrThrow({ where: { id: paid.body.payments[0].receipt.id } }),
      )
      expect(receipt.snapshot).toMatchObject({
        lines: [{ kind: 'product', label: 'Permanentka', amountMinor: 50000, vatRateBp: 2100, bookingId: null }],
      })

      const note = await inCentre(db, JIH, async (tx) => {
        const transaction = await tx.ledgerTransaction.create({
          data: {
            centreId: JIH,
            kind: 'refund',
            actorKind: 'system',
            currency: 'CZK',
            occurredAt: new Date(),
          },
        })
        const refund = await tx.refund.create({
          data: {
            centreId: JIH,
            orderId,
            ledgerTransactionId: transaction.id,
            actorKind: 'system',
            target: 'credit',
            status: 'accepted',
            reason: 'closure',
            amountMinor: 20000,
            acceptedAt: new Date(),
          },
        })
        return app.get(BillingService).issueCreditNote(tx, refund)
      })
      expect(note).toMatchObject({
        kind: 'credit_note',
        paymentId: null,
        originalDocumentId: null,
        subjectProfileId: null,
        totalMinor: 20000,
        number: expect.stringMatching(/^O\d{4}-/),
      })
      expect(note.snapshot).toMatchObject({ lines: [{ kind: 'product', amountMinor: 20000, bookingId: null }] })
    })

    it('a credit note references the receipt, or the invoice with its buyer, and takes the refund rounding', async () => {
      const fixture = await booking(10000)
      const paid = await record([item(fixture, 10000)], [cash(10000)]).expect(201)
      const paymentId = paid.body.payments[0].id as string
      await request(app.getHttpServer())
        .post(invoiceUrl(paymentId))
        .set(getAuthHeader('test-reception'))
        .send(BUYER)
        .expect(201)
      const note = await inCentre(db, JIH, async (tx) => {
        const transaction = await tx.ledgerTransaction.create({
          data: {
            centreId: JIH,
            kind: 'refund',
            actorKind: 'staff',
            currency: 'CZK',
            occurredAt: new Date(),
          },
        })
        const refund = await tx.refund.create({
          data: {
            centreId: JIH,
            orderId: fixture.orderId,
            paymentId,
            bookingId: fixture.bookingId,
            ledgerTransactionId: transaction.id,
            actorKind: 'staff',
            target: 'original_method',
            tender: 'cash',
            status: 'accepted',
            reason: 'recording_error',
            amountMinor: 3049,
            roundingMinor: -49,
            acceptedAt: new Date(),
          },
        })
        return app.get(BillingService).issueCreditNote(tx, refund)
      })
      const invoice = await onJih((tx) =>
        tx.billingDocument.findFirstOrThrow({ where: { centreId: JIH, paymentId, kind: 'invoice' } }),
      )
      expect(note.originalDocumentId).toBe(invoice.id)
      expect(note.buyer).toEqual(BUYER)
      expect(note.subjectProfileId).toBe(PEOPLE_IDS.jihCustomer)
      expect(note.totalMinor).toBe(3000)
      expect(note.snapshot).toMatchObject({ roundingMinor: -49, lines: [{ amountMinor: 3049 }] })
    })
  })
})
