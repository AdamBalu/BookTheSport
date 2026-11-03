import { INestApplication, INestApplicationContext } from '@nestjs/common'
import { randomUUID } from 'node:crypto'
import request from 'supertest'

import { CATALOGUE_IDS, seedCatalogue } from '../../prisma/seed/catalogue.seed'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { seedIdentities, TestUsername } from '../../prisma/seed/identities.seed'
import { seedPricing } from '../../prisma/seed/pricing.seed'
import { MOVE_PATH, MOVE_PREVIEW_PATH, MY_BOOKINGS_PATH, MY_ORDERS_PATH } from '../../src/booking/config'
import { ImportCliModule } from '../../src/import/cli/import-cli.module'
import {
  COMGATE_NOTIFY_PATH,
  DEBTS_CREDIT_SPEND_PATH,
  DUE_PARTS_PATH,
  ME_PATH,
  MY_DEBT_PAYMENTS_PATH,
  PAYMENT_GATEWAY_PATH,
  PAYMENT_REFUNDS_PATH,
  PAYMENTS_PATH,
  RECEPTION_PAYMENTS_PATH,
  WALLET_PATH,
  WRITE_OFF_PATH,
} from '../../src/payments/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { defaultNumberSeriesRows } from '../../src/sales/billing/default-number-series'
import { DEBT_SEQ_FROM } from '../../src/sales/orders/orders.service'
import { SETTLEMENT, Settlement } from '../../src/sales/settlement/settlement.port'
import { RECEPTION_BOOKINGS } from '../booking/reception-fixtures'
import { createTestApp } from '../create-app'
import { comgateFake } from '../mocks/fake-comgate/comgate.mock'
import { FAKE_COMGATE_ACCOUNTS, FakePayment } from '../mocks/fake-comgate/state'
import { completeCompany } from '../payments/product-desk-fixtures'
import { getAuthHeader } from '../utils/auth.utils'
import { jihAt } from '../utils/booking.utils'
import { centreUrl, inCentre, seedTestCentres } from '../utils/centre.utils'
import { freezeDate } from '../utils/clock.utils'
import { changeManifest } from '../utils/import.utils'
import {
  bookingOf,
  bookingsCsv,
  commitHarness,
  csv,
  customersCsv,
  FreshCentre,
  freshCentre,
  profileOf,
} from '../utils/import-commit.utils'

const NOW = '2030-03-24T08:00:00.000Z'
const ADMIN: TestUsername = 'test-centre-admin'
const CLAIMER = 'test-claimer'
const EMAIL = 'dluznik@example.com'
const [ACCOUNT] = FAKE_COMGATE_ACCOUNTS
const DEBTS = 'id,customer_id,booking_id,amount,currency,due_at,kind,label'
const ACTIVITIES = csv(
  'id,name,sort_order,slot_minutes,min_minutes,max_minutes,offered_minutes,horizon_days,pay_later_allowed',
  'SQ,Squash,1,30,30,120,30;60,14,false',
)
const RESOURCES = csv('id,name,activity_id,sort_order,surface,indoor,floodlights', 'K4,Kurt 4,SQ,1,carpet,true,false')
const PERSON = { id: 'K', first_name: 'Jana', last_name: 'Modelová', email: EMAIL }
const AMOUNT = 20_000

interface Summary {
  status: string
  totalMinor: number
  payment: { state: string; payLater: boolean; settledMinor: number; outstandingMinor: number }
  fee: { amountMinor: number; outstandingMinor: number; waivedMinor: number } | null
  owedMinor: number
}

const played = (id: string, cells: Readonly<Record<string, string>> = {}): Record<string, string> => ({
  id,
  customer_id: 'K',
  resource_id: 'K4',
  activity_id: 'SQ',
  starts_at: '2030-03-10T10:00',
  ends_at: '2030-03-10T11:00',
  status: 'played',
  amount: '300.00',
  paid_amount: '100.00',
  created_at: '2029-12-01T09:00',
  ...cells,
})
const chargeOn = (id: string, bookingId: string, cells: Readonly<Record<string, string>> = {}): string => {
  const row: Record<string, string> = {
    id,
    customer_id: 'K',
    booking_id: bookingId,
    amount: '200.00',
    due_at: '2030-02-28T23:59',
    kind: 'charge',
    label: 'Nezaplacená rezervace',
    ...cells,
  }
  return DEBTS.split(',')
    .map((column) => row[column] ?? '')
    .join(',')
}

/** Data migration design §7.2, §7.3: history stays read-only, and a debt naming it can still be paid every way there is. */
describe('A debt naming a past booking', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let harness: ReturnType<typeof commitHarness>
  let settlement: Settlement

  const claimed = () => getAuthHeader(CLAIMER, { email: EMAIL, emailVerified: true })
  const server = () => app.getHttpServer()

  /** A centre of its own, opened, with one person, a played booking and a charge debt on it. */
  const owing = async (files: Readonly<Record<string, string>> = {}, bookings = [played('B')]) => {
    const centre = await freshCentre(db)
    const dir = harness.folder({
      activities: ACTIVITIES,
      resources: RESOURCES,
      customers: customersCsv(PERSON),
      bookings: bookingsCsv(...bookings),
      debts: csv(DEBTS, chargeOn('D', 'B')),
      ...files,
    })
    changeManifest(dir, { controlTotals: {} })
    await harness.commitFolder(centre, dir)
    await db.centre.update({ where: { id: centre.id }, data: { status: 'active' } })
    await completeCompany(db, centre.id)
    await inCentre(db, centre.id, (tx) =>
      tx.numberSeries.createMany({ data: defaultNumberSeriesRows(centre.id, 2031), skipDuplicates: true }),
    )
    const row = await bookingOf(db, centre.id, 'B')
    const profile = await profileOf(db, centre.id, 'K')
    return { centre, row, profile }
  }

  const partOf = (centre: FreshCentre, externalId: string) =>
    inCentre(db, centre.id, async (tx) => {
      const ref = await tx.externalRef.findFirstOrThrow({
        where: { centreId: centre.id, entityType: 'debt', externalId },
      })
      return tx.orderDuePart.findUniqueOrThrow({ where: { id: ref.entityId } })
    })

  const claim = (centre: FreshCentre) =>
    request(server())
      .post(centreUrl(centre.slug, '/me/profile'))
      .set(claimed())
      .send({
        firstName: 'Jana',
        lastName: 'Modelová',
        phone: '+420700000999',
        language: 'cs',
        acceptTerms: true,
        marketingConsent: false,
      })
      .expect(201)

  /** What the guard protects: every column of the row, the two stamps a touch would write included. */
  const historyRow = (centre: FreshCentre, id: string) =>
    inCentre(db, centre.id, (tx) => tx.booking.findUniqueOrThrow({ where: { id } }))

  const owedOf = (centre: FreshCentre, profileId: string) =>
    inCentre(db, centre.id, (tx) => settlement.owedPastDue(tx, profileId, new Date(NOW)))

  const outstandingOf = (centre: FreshCentre, bookingId: string) =>
    inCentre(db, centre.id, async (tx) => (await settlement.outstandingByBooking(tx, [bookingId])).get(bookingId))

  const deskPay = (centre: FreshCentre, duePartId: string, bookingId: string | null, amountMinor: number) =>
    request(server())
      .post(centreUrl(centre.slug, `/${RECEPTION_PAYMENTS_PATH}`))
      .set(getAuthHeader(ADMIN))
      .send({
        clientRequestId: randomUUID(),
        items: [{ duePartId, bookingId, amountMinor }],
        tenders: [{ tender: 'card_terminal', amountMinor }],
      })

  const writeOff = (centre: FreshCentre, duePartId: string) =>
    request(server())
      .post(centreUrl(centre.slug, `/${DUE_PARTS_PATH}/${duePartId}/${WRITE_OFF_PATH}`))
      .set(getAuthHeader(ADMIN))
      .send({ reason: 'bad_debt' })

  const expectStatus = (res: request.Response, status: number) => {
    expect({ status: res.status, body: res.status === status ? undefined : res.body }).toEqual({
      status,
      body: undefined,
    })
  }

  beforeAll(async () => {
    app = await createTestApp({ imports: [ImportCliModule] })
    db = await seedTestCentres(app)
    await seedIdentities(db)
    await seedCatalogue(db)
    await seedPricing(db)
    harness = commitHarness(app as INestApplicationContext, db)
    settlement = app.get<Settlement>(SETTLEMENT, { strict: false })
  }, 180_000)

  beforeEach(() => {
    comgateFake.reset()
    freezeDate(NOW)
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  afterAll(async () => {
    harness.cleanup()
    await app.close()
  })

  describe('every way of paying leaves the history row as it was', () => {
    it('at the desk: in part, then the rest', async () => {
      const { centre, row, profile } = await owing()
      const part = await partOf(centre, 'D')
      const before = await historyRow(centre, row.id)

      expectStatus(await deskPay(centre, part.id, row.id, 5_000), 201)
      expect(await owedOf(centre, profile.id)).toBe(AMOUNT - 5_000)
      expectStatus(await deskPay(centre, part.id, row.id, AMOUNT - 5_000), 201)

      expect(await owedOf(centre, profile.id)).toBe(0)
      expect(await outstandingOf(centre, row.id)).toBe(0)
      expect(await historyRow(centre, row.id)).toEqual(before)
    }, 120_000)

    it('written off', async () => {
      const { centre, row, profile } = await owing()
      const part = await partOf(centre, 'D')
      const before = await historyRow(centre, row.id)

      expectStatus(await writeOff(centre, part.id), 204)

      expect(await owedOf(centre, profile.id)).toBe(0)
      expect(await historyRow(centre, row.id)).toEqual(before)
    }, 120_000)

    it('from credit', async () => {
      const { centre, row, profile } = await owing({
        credit_balances: csv('customer_id,balance,as_of', 'K,500.00,2030-03-23'),
      })
      await claim(centre)
      const before = await historyRow(centre, row.id)

      const res = await request(server())
        .post(centreUrl(centre.slug, `/${ME_PATH}/${DEBTS_CREDIT_SPEND_PATH}`))
        .set(claimed())
        .send({ expectedMinor: AMOUNT })
      expectStatus(res, 201)

      expect(await owedOf(centre, profile.id)).toBe(0)
      expect(await historyRow(centre, row.id)).toEqual(before)
    }, 120_000)

    it('online: the gateway says paid, the notification is answered 200 and the ledger has it', async () => {
      const { centre, row, profile } = await owing()
      await request(server())
        .put(centreUrl(centre.slug, `/${PAYMENT_GATEWAY_PATH}`))
        .set(getAuthHeader(ADMIN))
        .send({ merchantId: ACCOUNT.merchant, secret: ACCOUNT.secret })
        .expect(200)
      await claim(centre)
      const before = await historyRow(centre, row.id)

      const started = await request(server())
        .post(centreUrl(centre.slug, `/${ME_PATH}/${MY_DEBT_PAYMENTS_PATH}`))
        .set(claimed())
        .send({ channel: 'all' })
      expectStatus(started, 201)
      const { paymentId } = started.body as { paymentId: string }
      const payment = await inCentre(db, centre.id, (tx) => tx.payment.findUniqueOrThrow({ where: { id: paymentId } }))
      expect(payment.amountMinor).toBe(AMOUNT)

      const paid: FakePayment | null = comgateFake.pay(payment.providerTransactionId ?? '')
      if (!paid) throw new Error('The fake knows no such payment.')
      const note = await request(server())
        .post(centreUrl(centre.slug, `/${COMGATE_NOTIFY_PATH}`))
        .send(comgateFake.notificationOf(paid))
      expect(note.status).toBe(200)

      const after = await inCentre(db, centre.id, async (tx) => ({
        status: (await tx.payment.findUniqueOrThrow({ where: { id: paymentId } })).status,
        postings: await tx.ledgerTransaction.count({ where: { kind: 'payment', payment: { id: paymentId } } }),
      }))
      expect(after).toEqual({ status: 'paid', postings: 1 })
      expect(await owedOf(centre, profile.id)).toBe(0)
      expect(await historyRow(centre, row.id)).toEqual(before)
    }, 120_000)
  })

  describe('what paid it can go back', () => {
    it('a refund of the desk payment goes through, and the history row stays', async () => {
      const { centre, row } = await owing()
      const part = await partOf(centre, 'D')
      const before = await historyRow(centre, row.id)
      expectStatus(await deskPay(centre, part.id, row.id, AMOUNT), 201)
      const payment = await inCentre(db, centre.id, (tx) =>
        tx.paymentPart.findFirstOrThrow({ where: { orderDuePartId: part.id }, select: { paymentId: true } }),
      )

      const res = await request(server())
        .post(centreUrl(centre.slug, `/${PAYMENTS_PATH}/${payment.paymentId}/${PAYMENT_REFUNDS_PATH}`))
        .set(getAuthHeader(ADMIN))
        .send({
          clientRequestId: randomUUID(),
          target: 'original_method',
          reason: 'other',
          note: 'Chyba obsluhy.',
          amountMinor: AMOUNT,
        })
      expectStatus(res, 201)

      expect(await historyRow(centre, row.id)).toEqual(before)
    }, 120_000)

    /** Review 2, finding 2: the money went back, so the debt is owed again, and nothing is written down. */
    describe('a refund of what paid the debt reopens it, whatever the stored status', () => {
      const refundOf = (centre: FreshCentre, paymentId: string) =>
        request(server())
          .post(centreUrl(centre.slug, `/${PAYMENTS_PATH}/${paymentId}/${PAYMENT_REFUNDS_PATH}`))
          .set(getAuthHeader(ADMIN))
          .send({
            clientRequestId: randomUUID(),
            target: 'original_method',
            reason: 'other',
            note: 'Chyba obsluhy.',
            amountMinor: AMOUNT,
          })
      const paymentOf = async (centre: FreshCentre, duePartId: string) =>
        (
          await inCentre(db, centre.id, (tx) =>
            tx.paymentPart.findFirstOrThrow({ where: { orderDuePartId: duePartId }, select: { paymentId: true } }),
          )
        ).paymentId
      const adjustments = (centre: FreshCentre) =>
        inCentre(db, centre.id, (tx) => tx.ledgerTransaction.count({ where: { kind: 'order_adjustment' } }))
      const walletDebt = async (centre: FreshCentre) =>
        (
          (
            await request(server())
              .get(centreUrl(centre.slug, `/${WALLET_PATH}`))
              .set(claimed())
              .expect(200)
          ).body as { debtMinor: number }
        ).debtMinor
      /** No source status loads as `confirmed_*` history (check refuses a past `upcoming`), so the row is set past its guard. */
      const storeStatus = (centre: FreshCentre, id: string, status: 'confirmed_paid' | 'confirmed_unpaid') =>
        inCentre(db, centre.id, async (tx) => {
          await tx.$executeRaw`SET LOCAL session_replication_role = replica`
          await tx.$executeRaw`UPDATE booking SET status = ${status}::booking_status WHERE id = ${id}::uuid`
        })

      it.each([
        ['completed', 'played', null],
        ['no_show', 'no_show', null],
        ['confirmed_paid', 'played', 'confirmed_paid'],
        ['confirmed_unpaid', 'played', 'confirmed_unpaid'],
      ] as const)(
        'stored %s: desk payment refunded, the customer and the wallet owe the debt again',
        async (stored, source, set) => {
          const { centre, row, profile } = await owing({}, [played('B', { status: source })])
          if (set !== null) await storeStatus(centre, row.id, set)
          await claim(centre)
          const part = await partOf(centre, 'D')
          const before = await historyRow(centre, row.id)
          expect(before.status).toBe(stored)
          expectStatus(await deskPay(centre, part.id, row.id, AMOUNT), 201)
          expect(await owedOf(centre, profile.id)).toBe(0)
          const writtenDown = await adjustments(centre)

          expectStatus(await refundOf(centre, await paymentOf(centre, part.id)), 201)

          expect(await owedOf(centre, profile.id)).toBe(AMOUNT)
          expect(await walletDebt(centre)).toBe(AMOUNT)
          expect(await adjustments(centre)).toBe(writtenDown)
          expect(await historyRow(centre, row.id)).toEqual(before)
        },
        120_000,
      )

      it('a fee debt on a played booking reopens too: it was never revenue here', async () => {
        const { centre, row, profile } = await owing({
          debts: csv(DEBTS, chargeOn('D', 'B', { kind: 'fee', label: 'Poplatek' })),
        })
        const part = await partOf(centre, 'D')
        expectStatus(await deskPay(centre, part.id, row.id, AMOUNT), 201)

        expectStatus(await refundOf(centre, await paymentOf(centre, part.id)), 201)

        expect(await owedOf(centre, profile.id)).toBe(AMOUNT)
      }, 120_000)

      it('a debt with no booking reopens too', async () => {
        const { centre, profile } = await owing({ debts: csv(DEBTS, chargeOn('D', '')) })
        const part = await partOf(centre, 'D')
        expectStatus(await deskPay(centre, part.id, null, AMOUNT), 201)
        expect(await owedOf(centre, profile.id)).toBe(0)

        expectStatus(await refundOf(centre, await paymentOf(centre, part.id)), 201)

        expect(await owedOf(centre, profile.id)).toBe(AMOUNT)
      }, 120_000)
    })
  })

  describe('what the customer reads: the ledger, on the booking, the order and the wallet', () => {
    const get = (centre: FreshCentre, path: string) =>
      request(server()).get(centreUrl(centre.slug, path)).set(claimed()).expect(200)
    const moneyOf = ({ status, totalMinor, payment, fee, owedMinor }: Summary) => ({
      status,
      totalMinor,
      payment,
      fee,
      owedMinor,
    })
    const pastOf = async (centre: FreshCentre) =>
      (await get(centre, `/${MY_BOOKINGS_PATH}?scope=past&pageSize=100`)).body.data as Summary[]
    const walletDebt = async (centre: FreshCentre) =>
      ((await get(centre, `/${WALLET_PATH}`)).body as { debtMinor: number }).debtMinor

    it('a played booking with a charge debt says so on its page item, detail and order, and a payment clears it', async () => {
      const { centre, row } = await owing()
      const part = await partOf(centre, 'D')
      await claim(centre)
      const owes = {
        status: 'completed',
        totalMinor: 30_000,
        payment: { state: 'unpaid', payLater: false, settledMinor: 0, outstandingMinor: AMOUNT },
        fee: null,
        owedMinor: AMOUNT,
      }

      expect((await pastOf(centre)).map(moneyOf)).toEqual([owes])
      expect(moneyOf((await get(centre, `/${MY_BOOKINGS_PATH}/${row.id}`)).body as Summary)).toEqual(owes)
      const order = (await get(centre, `/${MY_ORDERS_PATH}/${row.orderId}`)).body as {
        payment: unknown
        bookings: Summary[]
      }
      expect(order.payment).toEqual({ state: 'unpaid', payLater: false, settledMinor: 0, outstandingMinor: AMOUNT })
      expect(order.bookings.map(moneyOf)).toEqual([owes])
      expect(await walletDebt(centre)).toBe(AMOUNT)

      expectStatus(await deskPay(centre, part.id, row.id, AMOUNT), 201)

      expect((await pastOf(centre)).map(moneyOf)).toEqual([
        {
          ...owes,
          payment: { state: 'paid', payLater: false, settledMinor: 0, outstandingMinor: 0 },
          owedMinor: 0,
        },
      ])
      expect(await walletDebt(centre)).toBe(0)
    }, 120_000)

    it('a no-show, a cancelled one and a fee on a played one: the bookings sum to the wallet', async () => {
      const { centre } = await owing(
        {
          debts: csv(
            DEBTS,
            chargeOn('D', 'B'),
            chargeOn('D2', 'N', { amount: '50.00' }),
            chargeOn('D3', 'C', { amount: '70.00' }),
            chargeOn('F', 'B', { amount: '30.00', kind: 'fee', label: 'Poplatek' }),
          ),
        },
        [
          played('B'),
          played('N', { status: 'no_show', starts_at: '2030-03-11T10:00', ends_at: '2030-03-11T11:00' }),
          played('C', { status: 'cancelled', starts_at: '2030-03-12T10:00', ends_at: '2030-03-12T11:00' }),
        ],
      )
      await claim(centre)

      const past = await pastOf(centre)
      expect(past.map(({ status, owedMinor }) => [status, owedMinor]).sort()).toEqual([
        ['cancelled', 7_000],
        ['completed', 23_000],
        ['no_show', 5_000],
      ])
      expect(past.find(({ status }) => status === 'no_show')).toMatchObject({
        fee: null,
        payment: { state: 'unpaid', settledMinor: 0, outstandingMinor: 5_000 },
      })
      expect(past.find(({ status }) => status === 'completed')).toMatchObject({
        fee: { amountMinor: 3_000, outstandingMinor: 3_000, waivedMinor: 0 },
        payment: { outstandingMinor: 23_000 },
      })
      expect(past.reduce((sum, { owedMinor }) => sum + owedMinor, 0)).toBe(await walletDebt(centre))
    }, 120_000)

    it('a debt not yet due is unpaid, and no debt: the total that blocks does not count it', async () => {
      const { centre } = await owing({ debts: csv(DEBTS, chargeOn('D', 'B', { due_at: '2030-04-30T23:59' })) })
      await claim(centre)

      const [item] = await pastOf(centre)
      expect(item).toMatchObject({
        owedMinor: 0,
        payment: { state: 'unpaid', settledMinor: 0, outstandingMinor: AMOUNT },
      })
      expect(await walletDebt(centre)).toBe(0)
    }, 120_000)

    it('a booking written off owes nothing and reads no debt', async () => {
      const { centre } = await owing()
      const part = await partOf(centre, 'D')
      await claim(centre)
      expectStatus(await writeOff(centre, part.id), 204)

      const [item] = await pastOf(centre)
      expect(item).toMatchObject({ owedMinor: 0, payment: { outstandingMinor: 0 } })
      expect(await walletDebt(centre)).toBe(0)
    }, 120_000)

    it('history with nothing owed still reads as it did', async () => {
      const { centre } = await owing({ debts: csv(DEBTS) })
      await claim(centre)
      const [item] = await pastOf(centre)
      expect(item).toMatchObject({
        status: 'completed',
        owedMinor: 0,
        payment: { state: 'paid', settledMinor: 0, outstandingMinor: 0 },
      })
    }, 120_000)
  })

  describe('the guard stands', () => {
    it('a direct write to a history row is still refused, with the message of the guard', async () => {
      const { centre, row } = await owing()
      await expect(
        inCentre(db, centre.id, (tx) =>
          tx.booking.update({ where: { id: row.id }, data: { updatedAt: new Date(NOW), updatedBy: null } }),
        ),
      ).rejects.toThrow(/booking_imported_history_immutable/)
    }, 120_000)
  })

  describe('a move on an order whose past court owes', () => {
    const JIH = CENTRE_IDS.jih
    const KURT_5 = 'ca7a0000-0000-4000-8000-000000020005'
    const jihCentre = async (): Promise<FreshCentre> => {
      const staff = await inCentre(db, JIH, (tx) =>
        tx.staffMember.findFirstOrThrow({ where: { role: 'centre_admin' }, select: { id: true } }),
      )
      return { id: JIH, slug: 'jih', staffId: staff.id }
    }
    const post = (id: string, path: string, body: object) =>
      request(server())
        .post(centreUrl('jih', `${RECEPTION_BOOKINGS}/${id}/${path}`))
        .set(getAuthHeader('test-reception'))
        .send(body)

    it('moves, also after the debt is paid, and re-plans only the real charge part', async () => {
      const jih = await jihCentre()
      await completeCompany(db, JIH)
      await inCentre(db, JIH, async (tx) => {
        await tx.numberSeries.createMany({ data: defaultNumberSeriesRows(JIH, 2030), skipDuplicates: true })
        await tx.numberSeries.createMany({ data: defaultNumberSeriesRows(JIH, 2031), skipDuplicates: true })
      })
      await inCentre(db, JIH, async (tx) => {
        const list = await tx.priceList.findFirstOrThrow({
          where: { centreId: JIH, activityId: CATALOGUE_IDS.activities.squash, status: 'published' },
          orderBy: { validFrom: 'desc' },
        })
        await tx.priceList.update({ where: { id: list.id }, data: { validTo: null } })
      })
      await db.centre.update({ where: { id: JIH }, data: { status: 'prelive' } })
      const dir = harness.folder({
        activities: ACTIVITIES,
        resources: RESOURCES,
        customers: customersCsv({ id: 'M', first_name: 'Jana', last_name: 'Modelová' }),
        bookings: bookingsCsv(
          played('PAST', { customer_id: 'M', order_id: 'O' }),
          played('NEXT', {
            customer_id: 'M',
            order_id: 'O',
            starts_at: '2030-03-28T10:00',
            ends_at: '2030-03-28T11:00',
            status: 'upcoming',
            paid_amount: '0.00',
          }),
        ),
        debts: csv(DEBTS, chargeOn('DM', 'PAST', { customer_id: 'M' })),
      })
      changeManifest(dir, { controlTotals: {} })
      await harness.commitFolder(jih, dir, 'moves')
      await db.centre.update({ where: { id: JIH }, data: { status: 'active' } })
      const next = await bookingOf(db, JIH, 'NEXT', 'moves')
      const debtPart = await inCentre(db, JIH, async (tx) => {
        const ref = await tx.externalRef.findFirstOrThrow({
          where: { centreId: JIH, entityType: 'debt', externalId: 'DM' },
        })
        return tx.orderDuePart.findUniqueOrThrow({ where: { id: ref.entityId } })
      })
      const past = await bookingOf(db, JIH, 'PAST', 'moves')
      expect(debtPart.seq).toBeGreaterThanOrEqual(DEBT_SEQ_FROM)

      const move = async (time: string, version: number) => {
        const target = { resourceId: KURT_5, startsAt: jihAt('2030-03-28', time).toISOString() }
        const preview = await post(next.id, MOVE_PREVIEW_PATH, target)
        expectStatus(preview, 200)
        return post(next.id, MOVE_PATH, {
          ...target,
          expectedFingerprint: (preview.body as { fingerprint: string }).fingerprint,
          expectedVersion: version,
        })
      }

      const moved = await move('15:00', 0)
      expectStatus(moved, 200)
      const { totalMinor } = moved.body as { totalMinor: number }
      const parts = await inCentre(db, JIH, (tx) =>
        tx.orderDuePart.findMany({ where: { orderId: next.orderId }, orderBy: { seq: 'asc' } }),
      )
      expect(parts.map(({ id, seq, purpose, amountMinor }) => ({ id, seq, purpose, amountMinor }))).toEqual([
        { id: expect.any(String), seq: 1, purpose: 'charge', amountMinor: totalMinor },
        { id: debtPart.id, seq: debtPart.seq, purpose: 'charge', amountMinor: AMOUNT },
      ])
      expect(parts[1]?.dueAt).toEqual(debtPart.dueAt)

      expectStatus(await deskPay(jih, debtPart.id, past.id, AMOUNT), 201)
      expectStatus(await move('16:00', 1), 200)
    }, 180_000)
  })
})
