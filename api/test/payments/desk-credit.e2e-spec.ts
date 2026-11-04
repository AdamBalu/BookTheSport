import { INestApplication } from '@nestjs/common'
import { randomUUID } from 'node:crypto'
import request from 'supertest'

import { Tender } from '../../generated/prisma'
import { seedDefaultNumberSeries } from '../../prisma/seed/billing.seed'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { StaffRoleEnum } from '../../src/auth/authorization/staff-role.enum'
import { CUSTOMER_CREDIT_PATH, PAYMENT_DUE_PATH, RECEPTION_PAYMENTS_PATH } from '../../src/payments/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { CreditTopUpsService } from '../../src/sales/credit/credit-top-ups.service'
import { creditBalance } from '../../src/sales/ledger/balances'
import { paymentEntries, postLedger, refundEntries, tenderPosting } from '../../src/sales/ledger/posting'
import { SETTLEMENT, Settlement } from '../../src/sales/settlement/settlement.port'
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
const topUpsUrl = (customerId: string, slug: 'jih' | 'sever' = 'jih') =>
  centreUrl(slug, `/reception/${CUSTOMER_CREDIT_PATH.replace(':customerId', `customers/${customerId}`)}/top-ups`)
const creditUrl = (customerId: string) =>
  centreUrl('jih', `/customers/${CUSTOMER_CREDIT_PATH.replace(':customerId', customerId)}`)

interface Fixture {
  orderId: string
  bookingId: string
  duePartId: string
}

describe('Desk credit (CRD-1, CRD-2, credit design §2.3, §2.4)', () => {
  let fixtures: OrderFixtures
  let app: INestApplication
  let db: ExtendedPrismaClient
  let hour = 0

  const onJih = <T>(fn: (tx: OwnerTx) => Promise<T>) => inCentre(db, JIH, fn)

  /** A person of their own, so one test's balance is nobody else's. */
  const newProfile = () =>
    onJih(async (tx) => (await tx.customerProfile.create({ data: { centreId: JIH, language: 'cs' } })).id)

  const plantCredit = (profileId: string, amountMinor: number) =>
    onJih((tx) =>
      postLedger(tx, {
        kind: 'opening_balance',
        actor: { kind: 'import', staffId: null },
        occurredAt: new Date(),
        entries: [
          { account: { kind: 'system', system: 'migration_equity' }, amountMinor },
          { account: { kind: 'customer_credit', profileId }, amountMinor: 0 - amountMinor },
        ],
      }),
    )

  const booking = async (totalMinor: number, profileId: string): Promise<Fixture> => {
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
  const credit = (amountMinor: number) => ({ tender: Tender.credit, amountMinor })
  const cash = (amountMinor: number) => ({ tender: Tender.cash, amountMinor })
  const terminal = (amountMinor: number) => ({ tender: Tender.card_terminal, amountMinor })
  const record = (items: object[], tenders: object[], clientRequestId: string = randomUUID()) =>
    request(app.getHttpServer())
      .post(PAYMENTS)
      .set(getAuthHeader('test-reception'))
      .send({ clientRequestId, items, tenders })
  const topUp = (customerId: string, body: object) =>
    request(app.getHttpServer()).post(topUpsUrl(customerId)).set(getAuthHeader('test-reception')).send(body)
  const topUpBody = (amountMinor: number, tender: string = Tender.cash) => ({
    clientRequestId: randomUUID(),
    amountMinor,
    tender,
  })

  const balanceOf = (profileId: string) => onJih((tx) => creditBalance(tx, profileId))
  const orderBalance = (orderId: string) =>
    onJih(async (tx) => {
      const { _sum } = await tx.ledgerEntry.aggregate({
        where: { centreId: JIH, account: { kind: 'order', orderId } },
        _sum: { amountMinor: true },
      })
      return Number(_sum.amountMinor ?? 0n)
    })
  const ledgerSum = () =>
    onJih(async (tx) => {
      const { _sum } = await tx.ledgerEntry.aggregate({ where: { centreId: JIH }, _sum: { amountMinor: true } })
      return Number(_sum.amountMinor ?? 0n)
    })
  const systemBalance = (kind: 'cash' | 'card_terminal' | 'cash_rounding') =>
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
  const setRules = (data: object) => onJih((tx) => tx.centreSettings.update({ where: { centreId: JIH }, data }))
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

  /** A gateway payment in flight (credit design §2.4): nothing posted, a column reserves. */
  const plantReservation = async (profileId: string, creditReservedMinor: number) =>
    onJih(async (tx) => {
      const account = await tx.paymentGatewayAccount.create({
        data: {
          centreId: JIH,
          provider: 'comgate',
          merchantId: `merchant-${randomUUID()}`,
          secretCiphertext: Buffer.from('not-a-secret'),
          keyRef: 'desk-credit-key',
          archivedAt: new Date(),
        },
      })
      await tx.payment.create({
        data: {
          centreId: JIH,
          customerProfileId: profileId,
          gatewayAccountId: account.id,
          provider: 'comgate',
          tender: Tender.gateway,
          status: 'pending',
          amountMinor: 100,
          currency: 'CZK',
          creditReservedMinor,
        },
      })
    })

  beforeAll(async () => {
    fixtures = await orderFixtures()
    ;({ app, db } = fixtures)
    await seedDefaultNumberSeries(db)
    await completeCompany(JIH)
    await completeCompany(SEVER)
    await setRules({
      creditTopUpPresetsMinor: [50_000, 100_000],
      creditCustomAmountAllowed: true,
      creditCustomMinMinor: 10_000,
      creditCustomMaxMinor: 2_000_000,
    })
  })

  afterAll(async () => {
    await app.close()
  })

  describe('tenderPosting', () => {
    it('credit debits the payer and writes credit_spend', () => {
      expect(tenderPosting(Tender.credit)).toEqual({ account: 'customer_credit', kind: 'credit_spend' })
    })

    it('credit never takes the path of outside money, in or out (Review Focus 5)', () => {
      const payment = { tender: Tender.credit, amountMinor: 100, roundingMinor: 0 }
      expect(() => paymentEntries(payment, [])).toThrow('Credit is posted to its payer')
      const refund = { orderId: 'o', bookingId: null, amountMinor: 100, shares: [] }
      expect(() => refundEntries(refund, { tender: Tender.credit }, 0)).toThrow('Credit is posted to its payer')
    })
  })

  describe('[POST] /reception/payments with credit', () => {
    it('credit alone: a credit_spend, the booking paid, a receipt with VAT rows and a series number', async () => {
      const profileId = await newProfile()
      await plantCredit(profileId, 50_000)
      const fixture = await booking(24_200, profileId)
      const nextBefore = await nextReceipt()

      const res = await record([item(fixture, 24_200)], [credit(24_200)]).expect(201)

      expect(res.body.payments).toEqual([
        {
          id: expect.any(String),
          tender: 'credit',
          amountMinor: 24_200,
          roundingMinor: 0,
          tenderedMinor: null,
          changeMinor: null,
          receipt: expect.objectContaining({ kind: 'receipt', totalMinor: 24_200, testMode: false }),
        },
      ])
      expect(await balanceOf(profileId)).toBe(25_800)
      expect(await orderBalance(fixture.orderId)).toBe(0)
      expect(await statusOf(fixture.bookingId)).toBe('confirmed_paid')
      expect(await nextReceipt()).toBe(nextBefore + 1)
      expect(await ledgerSum()).toBe(0)
      const { payment, receipt, transaction } = await onJih(async (tx) => {
        const row = await tx.payment.findUniqueOrThrow({ where: { id: res.body.payments[0].id } })
        return {
          payment: row,
          receipt: await tx.billingDocument.findUniqueOrThrow({ where: { id: res.body.payments[0].receipt.id } }),
          transaction: await tx.ledgerTransaction.findUniqueOrThrow({ where: { id: row.ledgerTransactionId ?? '' } }),
        }
      })
      expect(payment).toMatchObject({ customerProfileId: profileId, status: 'paid', testMode: false })
      expect(transaction).toMatchObject({ kind: 'credit_spend', actorKind: 'staff' })
      expect(receipt.number).toMatch(/^D\d{4}-\d{5}$/)
      expect(receipt.vatBreakdown).toEqual([{ rateBp: 2100, grossMinor: 24_200, vatMinor: 4_200 }])
      expect(receipt.snapshot).toMatchObject({ tender: 'credit', roundingMinor: 0 })
    })

    it('the settled reads count the spend', async () => {
      const profileId = await newProfile()
      await plantCredit(profileId, 30_000)
      const fixture = await booking(30_000, profileId)
      await record([item(fixture, 30_000)], [credit(30_000)]).expect(201)
      const settlement = app.get<Settlement>(SETTLEMENT)
      const { settled, byBooking } = await onJih(async (tx) => ({
        settled: await settlement.settled(tx, [fixture.orderId]),
        byBooking: await settlement.settledByBooking(tx, [fixture.bookingId]),
      }))
      expect(settled.get(fixture.orderId)).toBe(30_000)
      expect(byBooking.get(fixture.bookingId)).toBe(30_000)
    })

    it('credit and cash: only the cash rounds, each has its receipt and its posting', async () => {
      const profileId = await newProfile()
      await plantCredit(profileId, 10_000)
      const fixture = await booking(40_050, profileId)
      const drawer = await systemBalance('cash')

      const res = await record([item(fixture, 40_050)], [credit(10_000), cash(30_050)]).expect(201)

      const byTender = Object.fromEntries(
        res.body.payments.map((row: { tender: string; amountMinor: number; roundingMinor: number }) => [
          row.tender,
          { amountMinor: row.amountMinor, roundingMinor: row.roundingMinor },
        ]),
      )
      expect(byTender).toEqual({
        credit: { amountMinor: 10_000, roundingMinor: 0 },
        cash: { amountMinor: 30_100, roundingMinor: 50 },
      })
      expect(await balanceOf(profileId)).toBe(0)
      expect(await systemBalance('cash')).toBe(drawer + 30_100)
      expect(await orderBalance(fixture.orderId)).toBe(0)
      expect(await statusOf(fixture.bookingId)).toBe('confirmed_paid')
      expect(await ledgerSum()).toBe(0)
    })

    it('three tenders in one request', async () => {
      const profileId = await newProfile()
      await plantCredit(profileId, 20_000)
      const fixture = await booking(60_000, profileId)
      const res = await record([item(fixture, 60_000)], [credit(20_000), cash(30_000), terminal(10_000)]).expect(201)
      expect(res.body.payments.map((row: { tender: string }) => row.tender).sort()).toEqual([
        'card_terminal',
        'cash',
        'credit',
      ])
      expect(await balanceOf(profileId)).toBe(0)
      expect(await orderBalance(fixture.orderId)).toBe(0)
      expect(await ledgerSum()).toBe(0)
    })

    it('above what is available: 409 with the figure, and nothing is written', async () => {
      const profileId = await newProfile()
      await plantCredit(profileId, 10_000)
      const fixture = await booking(10_100, profileId)
      const nextBefore = await nextReceipt()
      const res = await record([item(fixture, 10_100)], [credit(10_100)]).expect(409)
      expect(res.body).toMatchObject({
        statusCode: 409,
        code: 'CREDIT_INSUFFICIENT',
        message: 'This is more than the credit available.',
        details: ['10000'],
      })
      expect(await balanceOf(profileId)).toBe(10_000)
      expect(await nextReceipt()).toBe(nextBefore)
      expect(await orderBalance(fixture.orderId)).toBe(10_100)
    })

    it('no account at all is the same 409, with 0', async () => {
      const profileId = await newProfile()
      const fixture = await booking(100, profileId)
      const res = await record([item(fixture, 100)], [credit(100)]).expect(409)
      expect(res.body).toMatchObject({ code: 'CREDIT_INSUFFICIENT', details: ['0'] })
    })

    it('a live reservation lowers what the desk can draw (Review Focus 1)', async () => {
      const profileId = await newProfile()
      await plantCredit(profileId, 50_000)
      await plantReservation(profileId, 30_000)
      const fixture = await booking(30_000, profileId)
      const res = await record([item(fixture, 30_000)], [credit(30_000)]).expect(409)
      expect(res.body).toMatchObject({ code: 'CREDIT_INSUFFICIENT', details: ['20000'] })
      await record([item(fixture, 20_000)], [credit(20_000)]).expect(201)
      expect(await balanceOf(profileId)).toBe(30_000)
    })

    it('a client-sent tenderedMinor on credit is 400', async () => {
      const profileId = await newProfile()
      await plantCredit(profileId, 10_000)
      const fixture = await booking(10_000, profileId)
      const res = await record([item(fixture, 10_000)], [{ ...credit(10_000), tenderedMinor: 10_000 }]).expect(400)
      expect(res.body).toMatchObject({
        code: 'PAYMENT_AMOUNT_MISMATCH',
        message: 'Only cash can be tendered above the sum.',
      })
    })

    it('an anonymised person: 400 CREDIT_UNAVAILABLE, and null in the due read', async () => {
      const profileId = await newProfile()
      await plantCredit(profileId, 10_000)
      const fixture = await booking(10_000, profileId)
      await onJih((tx) => anonymiseProfile(tx, profileId, new Date()))
      const res = await record([item(fixture, 10_000)], [credit(10_000)]).expect(400)
      expect(res.body).toMatchObject({
        code: 'CREDIT_UNAVAILABLE',
        message: 'This customer was anonymised, so their credit cannot be used.',
      })
      expect(await balanceOf(profileId)).toBe(10_000)
      const due = await request(app.getHttpServer())
        .get(`${DUE}?bookingId=${fixture.bookingId}`)
        .set(getAuthHeader('test-reception'))
        .expect(200)
      expect(due.body.creditAvailableMinor).toBeNull()
      // Taking outside money for the order stays open (payments design §2.11).
      await record([item(fixture, 10_000)], [cash(10_000)]).expect(201)
    })

    it('a merged duplicate pays from the survivor', async () => {
      const survivor = await newProfile()
      const duplicate = await newProfile()
      await plantCredit(survivor, 15_000)
      const fixture = await booking(15_000, duplicate)
      await onJih((tx) =>
        tx.customerProfile.update({
          where: { id: duplicate },
          data: { mergedIntoId: survivor, mergedAt: new Date() },
        }),
      )
      const due = await request(app.getHttpServer())
        .get(`${DUE}?bookingId=${fixture.bookingId}`)
        .set(getAuthHeader('test-reception'))
        .expect(200)
      expect(due.body).toMatchObject({ customer: { id: survivor }, creditAvailableMinor: 15_000 })

      const res = await record([item(fixture, 15_000)], [credit(15_000)]).expect(201)

      const payment = await onJih((tx) => tx.payment.findUniqueOrThrow({ where: { id: res.body.payments[0].id } }))
      expect(payment.customerProfileId).toBe(survivor)
      expect(await balanceOf(survivor)).toBe(0)
      expect(await orderBalance(fixture.orderId)).toBe(0)
    })

    it('a replay gives the first answer and draws once', async () => {
      const profileId = await newProfile()
      await plantCredit(profileId, 20_000)
      const fixture = await booking(30_000, profileId)
      const id = randomUUID()
      const first = await record([item(fixture, 30_000)], [credit(20_000), cash(10_000)], id).expect(201)
      const second = await record([item(fixture, 30_000)], [credit(20_000), cash(10_000)], id).expect(201)
      expect(second.body).toEqual(first.body)
      expect(await balanceOf(profileId)).toBe(0)
    })

    it('a part spend leaves the booking unpaid until the rest arrives (syncPaid)', async () => {
      const profileId = await newProfile()
      await plantCredit(profileId, 10_000)
      const fixture = await booking(30_000, profileId)
      await record([item(fixture, 10_000)], [credit(10_000)]).expect(201)
      expect(await statusOf(fixture.bookingId)).toBe('confirmed_unpaid')
      await record([item(fixture, 20_000)], [terminal(20_000)]).expect(201)
      expect(await statusOf(fixture.bookingId)).toBe('confirmed_paid')
    })

    it('worked example D at the desk: 100 Kč of credit against a 400 Kč fee', async () => {
      const profileId = await newProfile()
      await plantCredit(profileId, 10_000)
      const { orderId, duePartId } = await onJih(async (tx) => {
        const order = await tx.order.create({ data: { centreId: JIH, customerProfileId: profileId, currency: 'CZK' } })
        const part = await tx.orderDuePart.create({
          data: {
            centreId: JIH,
            orderId: order.id,
            seq: 1,
            purpose: 'fee',
            amountMinor: 40_000,
            dueAt: new Date('2020-01-01T00:00:00Z'),
          },
        })
        await postFixtureDebt(tx, { id: part.id, orderId: order.id, amountMinor: 40_000 })
        return { orderId: order.id, duePartId: part.id }
      })
      const settlement = app.get<Settlement>(SETTLEMENT)

      await record([{ duePartId, bookingId: null, amountMinor: 10_000 }], [credit(10_000)]).expect(201)

      expect(await balanceOf(profileId)).toBe(0)
      expect(await orderBalance(orderId)).toBe(30_000)
      expect(await onJih((tx) => settlement.owedPastDue(tx, profileId, new Date()))).toBe(30_000)
      expect(await ledgerSum()).toBe(0)
    })

    it('audits the spend as Payment.created under money, with no personal value', async () => {
      const profileId = await newProfile()
      await plantCredit(profileId, 11_100)
      const fixture = await booking(11_100, profileId)
      const res = await record([item(fixture, 11_100)], [credit(11_100)]).expect(201)
      const entry = await onJih((tx) =>
        tx.auditLogEntry.findFirstOrThrow({
          where: { centreId: JIH, entityType: 'Payment', entityId: res.body.payments[0].id },
        }),
      )
      expect(entry.newValues).toEqual({
        customerProfileId: profileId,
        tender: 'credit',
        amountMinor: 11_100,
        roundingMinor: 0,
        orderIds: [fixture.orderId],
        bookingIds: [fixture.bookingId],
      })
    })

    it('the preview takes credit and rounds nothing', async () => {
      // A sale previews before its due part exists: the product's id stands in for one.
      const product = await onJih((tx) =>
        tx.product.create({
          data: {
            centreId: JIH,
            updatedBy: 'seed',
            kind: 'gift_voucher',
            name: 'Poukaz náhledu s kreditem',
            priceMinor: 40_050,
            vatRateBp: 0,
            voucherValueMinor: 40_050,
          },
          select: { id: true },
        }),
      )
      const res = await request(app.getHttpServer())
        .post(`${PAYMENTS}/preview`)
        .set(getAuthHeader('test-reception'))
        .send({
          items: [{ duePartId: product.id, bookingId: null, amountMinor: 40_050 }],
          tenders: [credit(10_050), cash(30_000)],
        })
        .expect(200)
      expect(res.body.tenders).toEqual([
        { tender: 'credit', dueMinor: 10_050, amountMinor: 10_050, roundingMinor: 0, changeMinor: null },
        { tender: 'cash', dueMinor: 30_000, amountMinor: 30_000, roundingMinor: 0, changeMinor: null },
      ])
    })
  })

  describe('[GET] /reception/payments/due', () => {
    it('answers what the payer can draw, less a live reservation', async () => {
      const profileId = await newProfile()
      await plantCredit(profileId, 50_000)
      await plantReservation(profileId, 12_000)
      const res = await request(app.getHttpServer())
        .get(`${DUE}?customerId=${profileId}`)
        .set(getAuthHeader('test-reception'))
        .expect(200)
      expect(res.body.creditAvailableMinor).toBe(38_000)
    })
  })

  describe('[POST] /reception/customers/:customerId/credit/top-ups', () => {
    it('is staff-only; sever cannot reach a jih customer, and jih cannot reach sever', async () => {
      const customerId = await newProfile()
      await expectStaffProtected(app, 'post', topUpsUrl(customerId), { minRole: StaffRoleEnum.RECEPTION })
      await expectForeignCentre404(app, 'post', topUpsUrl(customerId, 'sever'), topUpBody(50_000))
      const foreign = await request(app.getHttpServer())
        .post(topUpsUrl(customerId, 'sever'))
        .set(getAuthHeader('test-sever-admin'))
        .send(topUpBody(5_000))
      expect(foreign.status).toBe(404)
      expect(await balanceOf(customerId)).toBe(0)
    })

    it('cash: order T ends at 0, the drawer and the balance move, a receipt with no VAT row for a VAT payer', async () => {
      const customerId = await newProfile()
      const drawer = await systemBalance('cash')
      const rounding = await systemBalance('cash_rounding')
      const nextBefore = await nextReceipt()

      const res = await topUp(customerId, topUpBody(100_000)).expect(201)

      expect(res.headers['cache-control']).toContain('no-store')
      expect(res.body.balanceMinor).toBe(100_000)
      expect(res.body.payment).toMatchObject({
        tender: 'cash',
        status: 'paid',
        amountMinor: 100_000,
        roundingMinor: 0,
        tenderedMinor: null,
        testMode: false,
        recordedByName: expect.any(String),
        parts: [{ bookingId: null, amountMinor: 100_000 }],
        refundableMinor: 100_000,
      })
      expect(res.body.payment.documents).toHaveLength(1)
      const { orderId } = res.body.payment.parts[0] as { orderId: string }
      expect(await orderBalance(orderId)).toBe(0)
      expect(await balanceOf(customerId)).toBe(100_000)
      expect(await systemBalance('cash')).toBe(drawer + 100_000)
      expect(await systemBalance('cash_rounding')).toBe(rounding)
      expect(await nextReceipt()).toBe(nextBefore + 1)
      expect(await ledgerSum()).toBe(0)

      const { line, part, receipt, kinds } = await onJih(async (tx) => ({
        line: await tx.orderLine.findFirstOrThrow({ where: { orderId } }),
        part: await tx.orderDuePart.findFirstOrThrow({ where: { orderId } }),
        receipt: await tx.billingDocument.findUniqueOrThrow({ where: { id: res.body.payment.documents[0].id } }),
        kinds: await tx.ledgerTransaction.findMany({
          where: { entries: { some: { account: { orderId } } } },
          select: { kind: true, actorKind: true },
          orderBy: { id: 'asc' },
        }),
      }))
      expect(line).toMatchObject({ kind: 'credit_top_up', bookingId: null, quantity: 1, vatRateBp: 0 })
      expect(part).toMatchObject({ purpose: 'charge', amountMinor: 100_000 })
      expect(kinds).toEqual([
        { kind: 'credit_top_up', actorKind: 'staff' },
        { kind: 'payment', actorKind: 'staff' },
      ])
      expect(receipt.vatBreakdown).toEqual([])
      expect(receipt.number).toMatch(/^D\d{4}-\d{5}$/)
      expect(receipt.snapshot).toMatchObject({
        tender: 'cash',
        lines: [{ kind: 'credit_top_up', amountMinor: 100_000, bookingId: null, vatRateBp: 0 }],
        vatBreakdown: [],
      })
    })

    it('terminal: the terminal moves and the drawer does not', async () => {
      const customerId = await newProfile()
      const drawer = await systemBalance('cash')
      const card = await systemBalance('card_terminal')
      await topUp(customerId, topUpBody(50_000, Tender.card_terminal)).expect(201)
      expect(await systemBalance('card_terminal')).toBe(card + 50_000)
      expect(await systemBalance('cash')).toBe(drawer)
      expect(await balanceOf(customerId)).toBe(50_000)
    })

    it('shows on the desk read', async () => {
      const customerId = await newProfile()
      await topUp(customerId, topUpBody(50_000, Tender.card_terminal)).expect(201)
      const res = await request(app.getHttpServer())
        .get(creditUrl(customerId))
        .set(getAuthHeader('test-reception'))
        .expect(200)
      expect(res.body).toMatchObject({
        balanceMinor: 50_000,
        availableMinor: 50_000,
        lastTopUp: { amountMinor: 50_000, tender: 'card_terminal' },
      })
    })

    it('worked example A at the desk: 1 000, then 250 and 120 spent, leaves 630', async () => {
      const customerId = await newProfile()
      await topUp(customerId, topUpBody(100_000)).expect(201)
      const first = await booking(25_000, customerId)
      const second = await booking(12_000, customerId)
      await record([item(first, 25_000)], [credit(25_000)]).expect(201)
      await record([item(second, 12_000)], [credit(12_000)]).expect(201)
      expect(await balanceOf(customerId)).toBe(63_000)
      expect(await ledgerSum()).toBe(0)
    })

    it('the top-up order is no due item, and the customer owes nothing', async () => {
      const customerId = await newProfile()
      const res = await topUp(customerId, topUpBody(100_000)).expect(201)
      const due = await request(app.getHttpServer())
        .get(`${DUE}?customerId=${customerId}`)
        .set(getAuthHeader('test-reception'))
        .expect(200)
      expect(due.body.items).toEqual([])
      expect(due.body.creditAvailableMinor).toBe(100_000)
      expect(res.body.payment.parts).toHaveLength(1)
    })

    it('the amount rule: a preset, in the range, out of it and a fraction', async () => {
      const customerId = await newProfile()
      await topUp(customerId, topUpBody(50_000)).expect(201)
      await topUp(customerId, topUpBody(12_300)).expect(201)
      for (const amountMinor of [9_900, 2_000_100, 12_350]) {
        const res = await topUp(customerId, topUpBody(amountMinor)).expect(400)
        expect(res.body).toMatchObject({
          code: 'CREDIT_TOP_UP_AMOUNT_INVALID',
          message: 'This amount cannot be topped up.',
        })
      }
      expect(await balanceOf(customerId)).toBe(62_300)
    })

    it('presets only: an amount outside them is refused; off is 409', async () => {
      const customerId = await newProfile()
      await setRules({ creditCustomAmountAllowed: false })
      try {
        await topUp(customerId, topUpBody(100_000)).expect(201)
        await topUp(customerId, topUpBody(12_300)).expect(400)
        await setRules({ creditTopUpPresetsMinor: [] })
        const off = await topUp(customerId, topUpBody(100_000)).expect(409)
        expect(off.body).toMatchObject({ code: 'CREDIT_TOP_UP_OFF', message: 'This centre offers no top-ups.' })
      } finally {
        await setRules({ creditTopUpPresetsMinor: [50_000, 100_000], creditCustomAmountAllowed: true })
      }
      expect(await balanceOf(customerId)).toBe(100_000)
    })

    it('the company gate: 409 COMPANY_INCOMPLETE, and nothing is written', async () => {
      const customerId = await newProfile()
      await onJih((tx) => tx.centreCompany.update({ where: { centreId: JIH }, data: { ico: null } }))
      try {
        const res = await topUp(customerId, topUpBody(100_000)).expect(409)
        expect(res.body.code).toBe('COMPANY_INCOMPLETE')
      } finally {
        await completeCompany(JIH)
      }
      expect(await balanceOf(customerId)).toBe(0)
      const orders = await onJih((tx) => tx.order.count({ where: { customerProfileId: customerId } }))
      expect(orders).toBe(0)
    })

    it('an anonymised person is 409 CUSTOMER_ANONYMISED; a merged one 409 CUSTOMER_MERGED with the survivor', async () => {
      const anonymised = await newProfile()
      await onJih((tx) => anonymiseProfile(tx, anonymised, new Date()))
      const gone = await topUp(anonymised, topUpBody(100_000)).expect(409)
      expect(gone.body.code).toBe('CUSTOMER_ANONYMISED')

      const survivor = await newProfile()
      const duplicate = await newProfile()
      await onJih((tx) =>
        tx.customerProfile.update({
          where: { id: duplicate },
          data: { mergedIntoId: survivor, mergedAt: new Date() },
        }),
      )
      const merged = await topUp(duplicate, topUpBody(100_000)).expect(409)
      expect(merged.body).toMatchObject({ code: 'CUSTOMER_MERGED', details: [survivor] })
      await topUp(randomUUID(), topUpBody(100_000)).expect(404)
    })

    it('a replay gives the same ids and tops up once, whatever the repeat says', async () => {
      const customerId = await newProfile()
      const body = topUpBody(100_000)
      const nextBefore = await nextReceipt()
      const first = await topUp(customerId, body).expect(201)
      const second = await topUp(customerId, { ...body, amountMinor: 50_000 }).expect(201)
      expect(second.body).toEqual(first.body)
      expect(await balanceOf(customerId)).toBe(100_000)
      expect(await nextReceipt()).toBe(nextBefore + 1)
    })

    it('whitelist: no credit, gateway or tendered sum, no negative or fractional amount', async () => {
      const customerId = await newProfile()
      for (const tender of ['credit', 'gateway', 'voucher']) {
        const res = await topUp(customerId, topUpBody(100_000, tender)).expect(400)
        expect(res.body.details).toEqual(['tender must be one of the following values: cash, card_terminal'])
      }
      const extra = await topUp(customerId, { ...topUpBody(100_000), tenderedMinor: 100_000 }).expect(400)
      expect(extra.body.details).toEqual(['property tenderedMinor should not exist'])
      await topUp(customerId, topUpBody(-100)).expect(400)
      await topUp(customerId, topUpBody(100.5)).expect(400)
      await topUp(customerId, {}).expect(400)
      expect(await balanceOf(customerId)).toBe(0)
    })

    it('audits Payment.created under money, with the amount and no personal value', async () => {
      const customerId = await newProfile()
      const res = await topUp(customerId, topUpBody(100_000)).expect(201)
      const entry = await onJih((tx) =>
        tx.auditLogEntry.findFirstOrThrow({
          where: { centreId: JIH, entityType: 'Payment', entityId: res.body.payment.id },
        }),
      )
      expect(entry.actorKind).toBe('staff')
      expect(entry.newValues).toEqual({
        customerProfileId: customerId,
        tender: 'cash',
        amountMinor: 100_000,
        roundingMinor: 0,
        orderIds: [res.body.payment.parts[0].orderId],
        bookingIds: [],
      })
    })

    it('a charge for a profile merged in the meantime lands on the survivor (Review Focus 6)', async () => {
      const survivor = await newProfile()
      const duplicate = await newProfile()
      const service = app.get(CreditTopUpsService)
      await onJih(async (tx) => {
        const now = new Date()
        const order = await service.create(tx, {
          profileId: duplicate,
          amountMinor: 50_000,
          createdByStaffId: null,
          updatedBy: null,
          now,
        })
        await tx.customerProfile.update({
          where: { id: duplicate },
          data: { mergedIntoId: survivor, mergedAt: now },
        })
        await service.charge(
          tx,
          { ...order, profileId: duplicate, amountMinor: 50_000 },
          { kind: 'customer', staffId: null },
          now,
        )
      })
      expect(await balanceOf(survivor)).toBe(50_000)
      expect(await balanceOf(duplicate)).toBe(0)
    })

    it('a test user profile from the seed tops up too', async () => {
      const res = await topUp(PEOPLE_IDS.jihWatch, topUpBody(50_000)).expect(201)
      expect(res.body.balanceMinor).toBe(50_000)
    })
  })
})
