import { randomUUID } from 'node:crypto'
import request from 'supertest'

import { TestUsername } from '../../prisma/seed/identities.seed'
import {
  MY_PAYMENTS_PATH,
  PAYMENT_INVOICE_PATH,
  PAYMENT_REFUNDS_PATH,
  PAYMENTS_PATH,
  RECEPTION_PAYMENTS_PATH,
} from '../../src/payments/config'
import { renderBillingPdf } from '../../src/payments/documents/billing-pdf'
import { BillingSnapshot } from '../../src/sales/billing/billing.service'
import { adjustmentEntries, postLedger } from '../../src/sales/ledger/posting'
import { lineOf } from '../sales/order-fixtures'
import { getAuthHeader } from '../utils/auth.utils'
import { centreUrl } from '../utils/centre.utils'
import { freezeDate } from '../utils/clock.utils'
import { pdfText } from '../utils/pdf-text'
import { JIH, RefundFixtures, refundFixtures } from './refund-fixtures'

const BUYER = { companyName: 'Firma s.r.o.', ico: '12345678', addressLines: ['Dlouhá 1'] }
const COURT_RATE = 1200
const ADD_ON_RATE = 2100

/** What an invoice's dates say (payments design §2.13), and what a refund's credit note prints for a fee. */
describe('Invoices and credit notes', () => {
  let f: RefundFixtures
  let hour = 0

  const invoiceAt = (route: 'desk' | 'own', paymentId: string) =>
    request(f.app.getHttpServer())
      .post(
        centreUrl(
          'jih',
          route === 'desk'
            ? `/${RECEPTION_PAYMENTS_PATH}/${paymentId}/${PAYMENT_INVOICE_PATH}`
            : `/${MY_PAYMENTS_PATH}/${paymentId}/${PAYMENT_INVOICE_PATH}`,
        ),
      )
      .set(getAuthHeader(route === 'desk' ? 'test-reception' : 'test-customer'))
      .send(BUYER)
  const deskRead = async (paymentId: string) =>
    (
      await request(f.app.getHttpServer())
        .get(centreUrl('jih', `/${RECEPTION_PAYMENTS_PATH}/${paymentId}`))
        .set(getAuthHeader('test-reception'))
        .expect(200)
    ).body as { invoiceAllowed: boolean }
  const ownRead = async (paymentId: string) =>
    (
      await request(f.app.getHttpServer())
        .get(centreUrl('jih', `/${MY_PAYMENTS_PATH}/${paymentId}`))
        .set(getAuthHeader('test-customer'))
        .expect(200)
    ).body as { invoiceAllowed: boolean; outcome: string }
  const refund = (
    paymentId: string,
    amountMinor: number,
    target: 'original_method' | 'credit' = 'original_method',
    identity: TestUsername = 'test-reception-refund',
  ) =>
    request(f.app.getHttpServer())
      .post(centreUrl('jih', `/${PAYMENTS_PATH}/${paymentId}/${PAYMENT_REFUNDS_PATH}`))
      .set(getAuthHeader(identity))
      .send({ clientRequestId: randomUUID(), amountMinor, target, reason: 'customer_request' })
  const creditNoteOf = (refundId: string) =>
    f.onJih((tx) => tx.billingDocument.findFirstOrThrow({ where: { refundId, kind: 'credit_note' } }))
  const printedOf = (document: { snapshot: unknown; vatBreakdown: unknown }) => {
    const { lines } = document.snapshot as BillingSnapshot
    return {
      lines: lines.map(({ purpose, kind, amountMinor, vatRateBp }) => ({ purpose, kind, amountMinor, vatRateBp })),
      vat: (document.vatBreakdown as { rateBp: number; grossMinor: number }[]).map(({ rateBp, grossMinor }) => ({
        rateBp,
        grossMinor,
      })),
    }
  }

  beforeAll(async () => {
    f = await refundFixtures()
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  afterAll(async () => {
    await f.app.close()
  })

  describe('the date of an invoice', () => {
    it('asked for in the next year: this year’s number and date, the payment’s date beside them, retention from issue', async () => {
      freezeDate('2026-12-28T10:00:00.000Z')
      const fixture = await f.booking(10000)
      const paymentId = await f.pay(fixture, 'cash', 10000)
      freezeDate('2027-02-03T10:00:00.000Z')

      const { id: documentId } = (await invoiceAt('desk', paymentId).expect(201)).body as { id: string }

      const invoice = await f.onJih((tx) => tx.billingDocument.findUniqueOrThrow({ where: { id: documentId } }))
      const receipt = await f.onJih((tx) =>
        tx.billingDocument.findFirstOrThrow({ where: { paymentId, kind: 'receipt' } }),
      )
      expect(invoice.number).toContain('2027')
      expect(invoice.issuedAt.toISOString()).toBe('2027-02-03T10:00:00.000Z')
      expect(invoice.retainUntil?.toISOString()).toBe('2037-12-31T00:00:00.000Z')
      expect((invoice.snapshot as unknown as BillingSnapshot).paidAt).toBe('2026-12-28T10:00:00.000Z')
      // The receipt was issued with the money, and stays there.
      expect(receipt.number).toContain('2026')
      expect(receipt.issuedAt.toISOString()).toBe('2026-12-28T10:00:00.000Z')
      expect(receipt.retainUntil?.toISOString()).toBe('2036-12-31T00:00:00.000Z')

      const text = pdfText(
        await renderBillingPdf(
          {
            kind: 'invoice',
            number: invoice.number,
            totalMinor: invoice.totalMinor,
            currency: 'CZK',
            language: 'cs',
            testMode: false,
            issuedAt: invoice.issuedAt,
            buyer: { ...BUYER, dic: null },
            snapshot: invoice.snapshot as unknown as BillingSnapshot,
          },
          null,
        ),
      )
      expect(text).toContain('Vystaveno 3. 2. 2027')
      expect(text).toContain('Datum platby: 28. 12. 2026')
    })

    it('stays immutable once issued', async () => {
      const fixture = await f.booking(10000)
      const paymentId = await f.pay(fixture, 'cash', 10000)
      const { id } = (await invoiceAt('desk', paymentId).expect(201)).body as { id: string }
      await expect(
        f.onJih((tx) => tx.billingDocument.update({ where: { id }, data: { issuedAt: new Date(0) } })),
      ).rejects.toThrow(/billing_document_immutable/)
    })
  })

  describe('an invoice for money that went back', () => {
    const REFUSED = {
      statusCode: 409,
      code: 'INVOICE_NOT_AVAILABLE',
      message: 'This payment went back, so it cannot have an invoice.',
    }

    it('a fully refunded payment is refused on both routes, and says so on both reads', async () => {
      const fixture = await f.booking(10000)
      const paymentId = await f.pay(fixture, 'card_terminal', 10000)
      expect((await deskRead(paymentId)).invoiceAllowed).toBe(true)
      await refund(paymentId, 10000).expect(201)

      expect((await deskRead(paymentId)).invoiceAllowed).toBe(false)
      expect((await ownRead(paymentId)).invoiceAllowed).toBe(false)
      for (const route of ['desk', 'own'] as const) {
        const res = await invoiceAt(route, paymentId)
        expect({ status: res.status, body: res.body }).toEqual({ status: 409, body: REFUSED })
      }
    })

    it('a partly refunded payment still has one', async () => {
      const fixture = await f.booking(10000)
      const paymentId = await f.pay(fixture, 'card_terminal', 10000)
      await refund(paymentId, 9000).expect(201)
      expect((await ownRead(paymentId)).invoiceAllowed).toBe(true)
      await invoiceAt('own', paymentId).expect(201)
    })

    it('a rounded cash payment refunded whole counts in the order’s money', async () => {
      const fixture = await f.booking(10049)
      const paymentId = await f.pay(fixture, 'cash', 10049)
      await refund(paymentId, 10049).expect(201)
      expect((await invoiceAt('desk', paymentId)).body).toEqual(REFUSED)
    })

    it('a refund that failed leaves the money here, so the invoice stands', async () => {
      const fixture = await f.booking(10000)
      const paymentId = await f.payByGateway(fixture, 10000)
      const [row] = (await refund(paymentId, 10000).expect(201)).body as { id: string }[]
      await f.onJih((tx) => tx.refund.update({ where: { id: row?.id }, data: { status: 'failed' } }))
      expect((await deskRead(paymentId)).invoiceAllowed).toBe(true)
    })
  })

  describe('the credit note of a refunded fee', () => {
    /** A booked court at 12 % with an add-on at 21 %, the money on the charge part. */
    const courtWithAddOn = async () => {
      hour += 1
      const { orderId, bookingId } = await f.confirmedBooking(20, hour % 12, (id) => [
        { ...lineOf(id, 'court_time', 37000), vatRateBp: COURT_RATE },
        { ...lineOf(id, 'add_on', 5000), vatRateBp: ADD_ON_RATE },
      ])
      const { id: duePartId } = await f.onJih((tx) => tx.orderDuePart.findFirstOrThrow({ where: { orderId } }))
      return { orderId, bookingId, duePartId }
    }

    it('a fee paid on its own part: one line, the fee, at the fee’s rate', async () => {
      const fixture = await courtWithAddOn()
      const feePartId = await f.onJih(async (tx) => {
        await tx.booking.update({ where: { id: fixture.bookingId }, data: { status: 'no_show' } })
        await tx.orderLine.create({
          data: {
            centreId: JIH,
            orderId: fixture.orderId,
            ...lineOf(fixture.bookingId, 'no_show_fee', 5000, 1),
            vatRateBp: COURT_RATE,
          },
        })
        const part = await tx.orderDuePart.create({
          data: {
            centreId: JIH,
            orderId: fixture.orderId,
            seq: 2,
            purpose: 'fee',
            amountMinor: 5000,
            dueAt: new Date(),
          },
          select: { id: true },
        })
        await postLedger(tx, {
          kind: 'order_adjustment',
          actor: { kind: 'system', staffId: null },
          occurredAt: new Date(),
          entries: [
            ...adjustmentEntries(
              fixture.orderId,
              { orderDuePartId: fixture.duePartId, bookingId: fixture.bookingId },
              -42000,
            ),
            ...adjustmentEntries(fixture.orderId, { orderDuePartId: part.id, bookingId: fixture.bookingId }, 5000),
          ],
        })
        return part.id
      })
      const paymentId = await f.pay({ ...fixture, duePartId: feePartId }, 'card_terminal', 5000)

      const [row] = (await refund(paymentId, 5000).expect(201)).body as { id: string }[]

      expect(printedOf(await creditNoteOf(row?.id ?? ''))).toEqual({
        lines: [{ purpose: 'fee', kind: 'no_show_fee', amountMinor: 5000, vatRateBp: COURT_RATE }],
        vat: [{ rateBp: COURT_RATE, grossMinor: 5000 }],
      })
    })

    it('a fee kept out of the court’s money: the cancellation’s refund prints the court, a later refund the fee', async () => {
      const fixture = await courtWithAddOn()
      const paymentId = await f.pay(fixture, 'card_terminal', 42000)
      const tier = await f.onJih(async (tx) => {
        const policy = await tx.cancellationPolicy.findFirstOrThrow({ where: { centreId: JIH, archivedAt: null } })
        return tx.cancellationTier.create({
          data: {
            centreId: JIH,
            policyId: policy.id,
            beforeStart: 36500,
            beforeStartUnit: 'days',
            feeKind: 'fixed',
            feeValue: 10000,
          },
        })
      })
      await request(f.app.getHttpServer())
        .post(centreUrl('jih', `/me/bookings/${fixture.bookingId}/cancel`))
        .set(getAuthHeader('test-customer'))
        .send({ expectedFeeMinor: 10000 })
        .expect(200)
      await f.onJih((tx) => tx.cancellationTier.update({ where: { id: tier.id }, data: { deletedAt: new Date() } }))

      const [cancelled] = await f.refundsOf({ bookingId: fixture.bookingId })
      const atCancel = printedOf(await creditNoteOf(cancelled?.id ?? ''))
      expect(atCancel.lines.map(({ kind }) => kind)).toEqual(['court_time', 'add_on'])
      expect(atCancel.lines.reduce((sum, { amountMinor }) => sum + amountMinor, 0)).toBe(32000)

      const [row] = (await refund(paymentId, 10000).expect(201)).body as { id: string }[]

      expect(printedOf(await creditNoteOf(row?.id ?? ''))).toEqual({
        lines: [{ purpose: 'fee', kind: 'cancellation_fee', amountMinor: 10000, vatRateBp: COURT_RATE }],
        vat: [{ rateBp: COURT_RATE, grossMinor: 10000 }],
      })
    })
  })
})
