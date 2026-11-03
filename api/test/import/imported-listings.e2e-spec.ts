import { INestApplication, INestApplicationContext } from '@nestjs/common'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import request from 'supertest'

import { seedCatalogue } from '../../prisma/seed/catalogue.seed'
import { seedIdentities } from '../../prisma/seed/identities.seed'
import { seedPricing } from '../../prisma/seed/pricing.seed'
import { CANCEL_PATH, MY_BOOKINGS_PATH } from '../../src/booking/config'
import { CUSTOMERS_TAG } from '../../src/customer/config'
import { clearExpiredBillingLinks } from '../../src/customer-data/retention/billing-retention'
import { ImportCliModule } from '../../src/import/cli/import-cli.module'
import {
  BILLING_DOCUMENT_PDF_PATH,
  BILLING_DOCUMENTS_PATH,
  COMGATE_NOTIFY_PATH,
  CREDIT_CUSTOMER_PARAM,
  CUSTOMER_IMPORTED_DOCUMENTS_PATH,
  ME_PATH,
  MY_IMPORTED_DOCUMENTS_PATH,
  MY_ORDER_PAYMENTS_PATH,
  PAYMENT_GATEWAY_PATH,
} from '../../src/payments/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { defaultNumberSeriesRows } from '../../src/sales/billing/default-number-series'
import { createTestApp } from '../create-app'
import { comgateFake } from '../mocks/fake-comgate/comgate.mock'
import { FAKE_COMGATE_ACCOUNTS } from '../mocks/fake-comgate/state'
import { completeCompany } from '../payments/product-desk-fixtures'
import { getAuthHeader } from '../utils/auth.utils'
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
import { expectSignedIn } from '../utils/security.utils'

const NOW = '2030-03-24T08:00:00.000Z'
const CLAIMER = 'test-claimer'
const EMAIL = 'doklady@example.com'
const [ACCOUNT] = FAKE_COMGATE_ACCOUNTS
const PDF = Buffer.from('%PDF-1.4 invented for a test\n')
const DOCUMENTS = 'id,number,kind,customer_id,order_id,total,currency,issued_at,pdf_file'
const ACTIVITIES = csv(
  'id,name,sort_order,slot_minutes,min_minutes,max_minutes,offered_minutes,horizon_days,pay_later_allowed',
  'SQ,Squash,1,30,30,120,30;60,14,true',
)
const RESOURCES = csv('id,name,activity_id,sort_order,surface,indoor,floodlights', 'K4,Kurt 4,SQ,1,carpet,true,false')
const CUSTOMERS = customersCsv(
  { id: 'K', first_name: 'Jana', last_name: 'Modelová', email: EMAIL },
  { id: 'L', first_name: 'Eva', last_name: 'Vzorová', email: 'eva.vzorova@example.com' },
  { id: 'M', first_name: 'Ota', last_name: 'Starý', email: 'ota.stary@example.com' },
)

/** Data migration design §3.3 stage F, §7.4 (after-close): what the old system left, listed and refunded where the native is. */
describe('Imported documents and money, where the native ones are', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let harness: ReturnType<typeof commitHarness>

  const claimed = () => getAuthHeader(CLAIMER, { email: EMAIL, emailVerified: true })
  const server = () => app.getHttpServer()

  /** A centre of its own, opened, with what `files` brings; the claimer signs in as K. */
  const opened = async (files: Readonly<Record<string, string>>, pdfs: Readonly<Record<string, Buffer>> = {}) => {
    const centre = await freshCentre(db)
    const dir = harness.folder({ activities: ACTIVITIES, resources: RESOURCES, customers: CUSTOMERS, ...files })
    changeManifest(dir, { controlTotals: {} })
    if (Object.keys(pdfs).length > 0) mkdirSync(join(dir, 'billing_pdfs'))
    for (const [name, content] of Object.entries(pdfs)) writeFileSync(join(dir, 'billing_pdfs', name), content)
    await harness.commitFolder(centre, dir)
    await db.centre.update({ where: { id: centre.id }, data: { status: 'active' } })
    await completeCompany(db, centre.id)
    await inCentre(db, centre.id, (tx) =>
      tx.numberSeries.createMany({ data: defaultNumberSeriesRows(centre.id, 2031), skipDuplicates: true }),
    )
    await request(server())
      .post(centreUrl(centre.slug, '/me/profile'))
      .set(claimed())
      .send({
        firstName: 'Jana',
        lastName: 'Modelová',
        phone: '+420700000998',
        language: 'cs',
        acceptTerms: true,
        marketingConsent: false,
      })
      .expect(201)
    return centre
  }

  beforeAll(async () => {
    app = await createTestApp({ imports: [ImportCliModule] })
    db = await seedTestCentres(app)
    await seedIdentities(db)
    await seedCatalogue(db)
    await seedPricing(db)
    harness = commitHarness(app as INestApplicationContext, db)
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

  describe('[GET] imported billing documents', () => {
    let centre: FreshCentre
    let kId: string
    const mine = (query = '') => centreUrl(centre.slug, `/${ME_PATH}/${MY_IMPORTED_DOCUMENTS_PATH}${query}`)
    const ofCustomer = (id: string, query = '') =>
      centreUrl(
        centre.slug,
        `/${CUSTOMERS_TAG}/${CUSTOMER_IMPORTED_DOCUMENTS_PATH.replace(`:${CREDIT_CUSTOMER_PARAM}`, id)}${query}`,
      )
    const idOf = async (number: string) =>
      (
        await inCentre(db, centre.id, (tx) =>
          tx.billingDocument.findFirstOrThrow({ where: { centreId: centre.id, number }, select: { id: true } }),
        )
      ).id
    const row = (number: string, fields: Record<string, unknown>) => ({
      id: expect.any(String),
      number,
      currency: 'CZK',
      testMode: false,
      ...fields,
    })

    beforeAll(async () => {
      freezeDate(NOW)
      centre = await opened(
        {
          billing_documents: csv(
            DOCUMENTS,
            'D1,U202900007,receipt,K,OBJ-1,320.00,CZK,2029-11-11T12:00,d1.pdf',
            'D2,F20290003,invoice,K,,1250.00,CZK,2029-12-02T09:30,',
            'D3,U201000004,receipt,K,,80.00,CZK,2010-05-04T10:00,d3.pdf',
            'D4,U202900009,receipt,L,,99.00,CZK,2029-12-03T10:00,',
            'D5,O20290001,credit_note,,,-120.50,CZK,2029-12-04T12:00,',
            'D6,U201000006,receipt,M,,50.00,CZK,2010-06-01T10:00,d6.pdf',
          ),
        },
        { 'd1.pdf': PDF, 'd3.pdf': PDF, 'd6.pdf': PDF },
      )
      kId = (await profileOf(db, centre.id, 'K')).id
      jest.useRealTimers()
    }, 180_000)

    it('the customer sees their own, newest first, with the PDF where one came; nobody else’s, no buyer', async () => {
      const res = await request(server()).get(mine()).set(claimed()).expect(200)
      expect(res.body).toEqual({
        data: [
          row('F20290003', { kind: 'invoice', issuedAt: '2029-12-02T08:30:00.000Z', totalMinor: 125000, ready: false }),
          row('U202900007', { kind: 'receipt', issuedAt: '2029-11-11T11:00:00.000Z', totalMinor: 32000, ready: true }),
          row('U201000004', { kind: 'receipt', issuedAt: '2010-05-04T08:00:00.000Z', totalMinor: 8000, ready: true }),
        ],
        pageSize: 100,
        pageNumber: 0,
        pageCount: 1,
        total: 3,
      })

      const receiptId = await idOf('U202900007')
      const pdf = await request(server())
        .get(centreUrl(centre.slug, `/${ME_PATH}/${BILLING_DOCUMENTS_PATH}/${receiptId}/${BILLING_DOCUMENT_PDF_PATH}`))
        .set(claimed())
        .buffer(true)
        .parse((response, done) => {
          const chunks: Buffer[] = []
          response.on('data', (chunk: Buffer) => chunks.push(chunk))
          response.on('end', () => {
            done(null, Buffer.concat(chunks))
          })
        })
      expect({ status: pdf.status, bytes: (pdf.body as Buffer).equals(PDF) }).toEqual({ status: 200, bytes: true })
    })

    it('the card lists the same, paged; another customer’s card lists theirs', async () => {
      const first = await request(server()).get(ofCustomer(kId, '?pageSize=2')).set(getAuthHeader('test-centre-admin'))
      expect(first.status).toBe(200)
      expect(first.body).toMatchObject({ pageSize: 2, pageNumber: 0, pageCount: 2, total: 3 })
      expect(first.body.data.map(({ number }: { number: string }) => number)).toEqual(['F20290003', 'U202900007'])
      const second = await request(server())
        .get(ofCustomer(kId, '?pageSize=2&pageNumber=1'))
        .set(getAuthHeader('test-centre-admin'))
        .expect(200)
      expect(second.body.data.map(({ number }: { number: string }) => number)).toEqual(['U201000004'])

      const lId = (await profileOf(db, centre.id, 'L')).id
      const other = await request(server()).get(ofCustomer(lId)).set(getAuthHeader('test-centre-admin')).expect(200)
      expect(other.body).toEqual({
        data: [
          row('U202900009', { kind: 'receipt', issuedAt: '2029-12-03T09:00:00.000Z', totalMinor: 9900, ready: false }),
        ],
        pageSize: 100,
        pageNumber: 0,
        pageCount: 1,
        total: 1,
      })
    })

    it('past its retention the number stays and the PDF goes, as on a native one', async () => {
      // M's document, which no other test reads: the clearing changes nothing another test expects.
      const id = await idOf('U201000006')
      const mId = (await profileOf(db, centre.id, 'M')).id
      const card = () => request(server()).get(ofCustomer(mId)).set(getAuthHeader('test-centre-admin')).expect(200)
      const issued = { kind: 'receipt', issuedAt: '2010-06-01T08:00:00.000Z', totalMinor: 5000 }
      expect((await card()).body.data).toEqual([row('U201000006', { ...issued, ready: true })])
      await inCentre(db, centre.id, (tx) => clearExpiredBillingLinks(tx, { id }, new Date()))
      expect((await card()).body.data).toEqual([row('U201000006', { ...issued, ready: false })])
      const after = await inCentre(db, centre.id, (tx) =>
        tx.billingDocument.findUniqueOrThrow({ where: { id }, select: { buyer: true, documentId: true } }),
      )
      expect(after).toEqual({ buyer: null, documentId: null })
    })

    it('a customer of no profile here has none; a missing card is 404', async () => {
      const none = await request(server()).get(mine()).set(getAuthHeader('test-customer')).expect(200)
      expect(none.body).toEqual({ data: [], pageSize: 100, pageNumber: 0, pageCount: 0, total: 0 })
      const missing = await request(server())
        .get(ofCustomer('0190a000-0000-7000-8000-000000000000'))
        .set(getAuthHeader('test-centre-admin'))
      expect(missing.status).toBe(404)
    })

    it('security: signed in for the own list; the card is staff only, with two-factor', async () => {
      await expectSignedIn(app, 'get', mine())
      await expectSignedIn(app, 'get', ofCustomer(kId))
      const customer = await request(server()).get(ofCustomer(kId)).set(claimed())
      expect({ status: customer.status, code: customer.body.code }).toEqual({ status: 404, code: 'NOT_FOUND' })
      const noOtp = await request(server())
        .get(ofCustomer(kId))
        .set(getAuthHeader('test-centre-admin', { twoFactor: false }))
      expect({ status: noOtp.status, code: noOtp.body.code }).toEqual({ status: 403, code: 'TWO_FACTOR_REQUIRED' })
      await request(server()).get(ofCustomer(kId)).set(getAuthHeader('test-centre-admin')).expect(200)
    })

    it('an unknown query parameter is 400', async () => {
      const res = await request(server()).get(mine('?extra=1')).set(claimed())
      expect({ status: res.status, details: res.body.details }).toEqual({
        status: 400,
        details: ['property extra should not exist'],
      })
    })
  })

  describe('a booking paid partly in the old system, partly by card online, cancelled by the customer', () => {
    it('the preview names the card part and the old-system part, and the cancel refunds just that', async () => {
      const centre = await opened({
        bookings: bookingsCsv({
          id: 'B',
          customer_id: 'K',
          resource_id: 'K4',
          activity_id: 'SQ',
          starts_at: '2030-04-05T10:00',
          ends_at: '2030-04-05T11:00',
          status: 'upcoming',
          amount: '300.00',
          paid_amount: '100.00',
          created_at: '2029-12-01T09:00',
        }),
      })
      await request(server())
        .put(centreUrl(centre.slug, `/${PAYMENT_GATEWAY_PATH}`))
        .set(getAuthHeader('test-centre-admin'))
        .send({ merchantId: ACCOUNT.merchant, secret: ACCOUNT.secret })
        .expect(200)
      await inCentre(db, centre.id, (tx) =>
        tx.cancellationPolicy.updateMany({ where: { centreId: centre.id }, data: { refundTarget: 'original_method' } }),
      )
      const booking = await bookingOf(db, centre.id, 'B')
      const started = await request(server())
        .post(centreUrl(centre.slug, `/${ME_PATH}/${MY_ORDER_PAYMENTS_PATH.replace(':orderId', booking.orderId)}`))
        .set(claimed())
        .send({ channel: 'all' })
      expect({ status: started.status, body: started.status === 201 ? null : started.body }).toEqual({
        status: 201,
        body: null,
      })
      const { paymentId } = started.body as { paymentId: string }
      const payment = await inCentre(db, centre.id, (tx) => tx.payment.findUniqueOrThrow({ where: { id: paymentId } }))
      expect(payment.amountMinor).toBe(20_000)
      const paid = comgateFake.pay(payment.providerTransactionId ?? '')
      if (!paid) throw new Error('The fake knows no such payment.')
      await request(server())
        .post(centreUrl(centre.slug, `/${COMGATE_NOTIFY_PATH}`))
        .send(comgateFake.notificationOf(paid))
        .expect(200)

      const mine = await request(server())
        .get(centreUrl(centre.slug, `/${MY_BOOKINGS_PATH}/${booking.id}`))
        .set(claimed())
        .expect(200)
      expect(mine.body.cancellation).toMatchObject({
        allowed: true,
        feeMinor: 0,
        refundMinor: 30_000,
        refundTarget: 'original_method',
        refundSplit: {
          gatewayMinor: 20_000,
          cashMinor: 0,
          terminalMinor: 0,
          voucherMinor: 0,
          creditMinor: 10_000,
          importedMinor: 10_000,
        },
      })

      const cancelled = await request(server())
        .post(centreUrl(centre.slug, `/${MY_BOOKINGS_PATH}/${booking.id}/${CANCEL_PATH}`))
        .set(claimed())
        .send({ expectedFeeMinor: 0 })
      expect({ status: cancelled.status, body: cancelled.status === 200 ? null : cancelled.body }).toEqual({
        status: 200,
        body: null,
      })
      const refunds = await inCentre(db, centre.id, (tx) =>
        tx.refund.findMany({ where: { bookingId: booking.id }, orderBy: { amountMinor: 'asc' } }),
      )
      expect(
        refunds.map(({ paymentId: id, target, tender, amountMinor }) => [id, target, tender, amountMinor]),
      ).toEqual([
        [null, 'credit', null, 10_000],
        [paymentId, 'original_method', 'gateway', 20_000],
      ])
    }, 180_000)
  })
})
