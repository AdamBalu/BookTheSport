import { INestApplicationContext } from '@nestjs/common'
import { randomUUID } from 'node:crypto'
import request from 'supertest'

import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { DocumentBytes } from '../../src/documents/document-bytes.service'
import { MailMessage } from '../../src/notifications/mail/mail-sender.port'
import { PAYMENT_GATEWAY_PATH, WALLET_PATH, WALLET_TOP_UPS_PATH } from '../../src/payments/config'
import { PaymentsCronModule } from '../../src/payments/cron/payments-cron.module'
import { PaymentsWorkTask } from '../../src/payments/cron/payments-work.task'
import { receiptMailWanted } from '../../src/payments/mail/payment-mail.source'
import { PaymentConfirmer } from '../../src/payments/payment-confirmer'
import { creditBalance } from '../../src/sales/ledger/balances'
import { createTestTaskContext } from '../create-app'
import { comgateFake } from '../mocks/fake-comgate/comgate.mock'
import { FAKE_COMGATE_ACCOUNTS } from '../mocks/fake-comgate/state'
import { plantCredit } from '../sales/credit-fixtures'
import { getAuthHeader } from '../utils/auth.utils'
import { centreUrl } from '../utils/centre.utils'
import { pdfText } from '../utils/pdf-text'
import { DocumentHarness, documentHarness, JIH } from './document-fixtures'

const JANA = PEOPLE_IDS.jihCustomer
const [ACCOUNT] = FAKE_COMGATE_ACCOUNTS
const CUSTOMER_NAME_PARTS = ['Jana', 'Novák', 'test-customer']
const nbsp = (text: string) => text.replaceAll(String.fromCodePoint(0xa0), ' ')

/** T7's mails through the real render and the real send (design §2.13, §10.3; frames G-P9): every line, the file by id. */
describe('Payment e-mails', () => {
  let h: DocumentHarness

  beforeAll(async () => {
    h = await documentHarness()
  })

  afterAll(async () => {
    await h.app.close()
  })

  /** Render, then send, as the two workers do; answers what went out. */
  const deliver = async (): Promise<MailMessage[]> => {
    h.sender.reset()
    await h.render.run(JIH)
    await h.send.run()
    return h.sender.sent
  }
  const one = async (): Promise<MailMessage> => {
    const [mail, ...rest] = await deliver()
    expect(rest).toEqual([])
    if (!mail) throw new Error('No mail went out.')
    return mail
  }
  const textOf = (mail: MailMessage) => nbsp(mail.text)
  const outboxOf = (billingDocumentId: string) =>
    h.onJih((tx) =>
      tx.notificationOutbox.findMany({
        where: { centreId: JIH, dedupeKey: { endsWith: billingDocumentId } },
        select: { kind: true, status: true, payload: true, recipientProfileId: true, language: true },
      }),
    )

  it('a receipt: subject, heading, the sentence, the PDF attached by its sanitised name, nobody named', async () => {
    const paid = await h.paidBooking({ totalMinor: 37000 })
    const receipt = await h.receiptOf(paid.paymentId)
    const mail = await one()
    expect(nbsp(mail.subject)).toBe(`Doklad o platbě ${receipt.number}`)
    expect(textOf(mail)).toContain('Platba přijata')
    expect(textOf(mail)).toContain('Dobrý den,')
    expect(textOf(mail)).toContain('Platbu 370 Kč jsme přijali. Doklad je v příloze.')
    expect(textOf(mail)).toContain('Moje platby')
    expect(mail.to).toBe('test-customer@example.com')
    expect(mail.attachments.map(({ filename, contentType }) => ({ filename, contentType }))).toEqual([
      { filename: `${receipt.number}.pdf`, contentType: 'application/pdf' },
    ])
    const pdf = mail.attachments[0]?.content as Buffer
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-')
    const printed = pdfText(pdf)
    expect(printed).toContain(receipt.number)
    for (const part of CUSTOMER_NAME_PARTS) {
      expect(printed).not.toContain(part)
      expect(mail.subject).not.toContain(part)
      expect(mail.text).not.toContain(part)
    }
  })

  it('an online top-up sends one mail, its receipt, when the money is here', async () => {
    await h.onJih((tx) =>
      tx.centreSettings.update({ where: { centreId: JIH }, data: { creditTopUpPresetsMinor: [75000] } }),
    )
    comgateFake.reset()
    await request(h.app.getHttpServer())
      .put(centreUrl('jih', `/${PAYMENT_GATEWAY_PATH}`))
      .set(getAuthHeader('test-centre-admin'))
      .send({ merchantId: ACCOUNT.merchant, secret: ACCOUNT.secret })
      .expect(200)
    await deliver()
    const started = await request(h.app.getHttpServer())
      .post(centreUrl('jih', `/${WALLET_PATH}/${WALLET_TOP_UPS_PATH}`))
      .set(getAuthHeader('test-customer'))
      .send({ amountMinor: 75000, channel: 'all' })
      .expect(201)
    const { paymentId } = started.body as { paymentId: string }
    expect(await deliver()).toEqual([])
    const { providerTransactionId } = await h.onJih((tx) => tx.payment.findUniqueOrThrow({ where: { id: paymentId } }))
    comgateFake.pay(providerTransactionId ?? '')

    await h.app.get(PaymentConfirmer, { strict: false }).sync(JIH, paymentId, 'reconcile')

    const receipt = await h.receiptOf(paymentId)
    const mail = await one()
    expect(nbsp(mail.subject)).toBe(`Doklad o platbě ${receipt.number}`)
    expect(textOf(mail)).toContain('Kredit dobitý')
    expect(textOf(mail)).toContain('Kredit u Sportcentrum Jih jsme dobili o 750 Kč. Doklad je v příloze.')
    expect(textOf(mail)).not.toContain('jsme přijali')
    expect(pdfText(mail.attachments[0]?.content as Buffer)).toContain('Dobití kreditu')
    expect(pdfText(mail.attachments[0]?.content as Buffer)).not.toContain('Položka 750')
    expect(mail.to).toBe('test-customer@example.com')
    expect(await deliver()).toEqual([])
  })

  it('the outbox row is written after the render, and holds ids only', async () => {
    const paid = await h.paidBooking()
    const receipt = await h.receiptOf(paid.paymentId)
    expect(await outboxOf(receipt.id)).toEqual([])
    await h.render.run(JIH)
    expect(await outboxOf(receipt.id)).toEqual([
      {
        kind: 'payment_receipt',
        status: 'pending',
        payload: { billingDocumentId: receipt.id },
        recipientProfileId: JANA,
        language: 'cs',
      },
    ])
    h.sender.reset()
    await h.send.run()
  })

  it('a render twice writes one file link and one mail', async () => {
    const paid = await h.paidBooking()
    const receipt = await h.receiptOf(paid.paymentId)
    await h.render.run(JIH)
    await h.render.run(JIH)
    expect(await outboxOf(receipt.id)).toHaveLength(1)
    await h.send.run()
    h.sender.reset()
  })

  it('a render that fails keeps the money facts and retries, and only then does the mail go', async () => {
    const paid = await h.paidBooking()
    const receipt = await h.receiptOf(paid.paymentId)
    const bytes = h.app.get(DocumentBytes, { strict: false })
    // The store refuses once: the step is outside any transaction, so nothing else happened.
    const store = (h.render as unknown as { documents: { store: { put: (k: string, b: Buffer) => Promise<void> } } })
      .documents.store
    const realPut = store.put.bind(store)
    store.put = () => Promise.reject(new Error('disk full'))
    expect(await h.render.run(JIH)).toBe(1)
    store.put = realPut
    const stored = await h.onJih((tx) =>
      tx.billingDocument.findFirstOrThrow({ where: { centreId: JIH, id: receipt.id } }),
    )
    expect(stored.renderedAt).toBeNull()
    expect(stored.number).toBe(receipt.number)
    expect(await outboxOf(receipt.id)).toEqual([])
    expect(await h.render.run(JIH)).toBe(0)
    const linked = await h.onJih((tx) =>
      tx.billingDocument.findFirstOrThrow({
        where: { centreId: JIH, id: receipt.id },
        select: {
          renderedAt: true,
          documentId: true,
          document: { select: { storageKey: true, sensitivity: true, kind: true, subjectProfileId: true } },
        },
      }),
    )
    expect(linked.renderedAt).toEqual(expect.any(Date))
    expect(linked.document).toEqual({
      storageKey: `${JIH}/${receipt.id}.pdf`,
      sensitivity: 'internal',
      kind: 'receipt_pdf',
      subjectProfileId: null,
    })
    expect((await bytes.read(`${JIH}/${receipt.id}.pdf`)).subarray(0, 5).toString()).toBe('%PDF-')
    await h.send.run()
    h.sender.reset()
  })

  describe('a refund (§10.3)', () => {
    const settled = async (totalMinor: number) => {
      const paid = await h.paidBooking({ totalMinor })
      await deliver()
      return paid
    }

    it('to the gateway: "zadali", never "vráceno", never a date', async () => {
      const paid = await settled(37000)
      const noteId = await h.refund(paid, {
        target: 'original_method',
        tender: 'gateway',
        reason: 'customer_request',
        amountMinor: 37000,
      })
      const mail = await one()
      const note = await h.documentOf(noteId)
      expect(nbsp(mail.subject)).toBe('Vrácení 370 Kč')
      expect(textOf(mail)).toContain('Vrácení platby')
      expect(textOf(mail)).toContain('Vrácení 370 Kč jsme zadali platební bráně. Na účet dorazí podle lhůt vaší banky.')
      expect(textOf(mail).toLowerCase()).not.toContain('vráceno')
      expect(mail.attachments.map(({ filename }) => filename)).toEqual([`${note.number}.pdf`])
    })

    it('to credit: "na váš kredit u {centre}"', async () => {
      const paid = await settled(40000)
      await h.refund(paid, { target: 'credit', tender: null, reason: 'closure', amountMinor: 40000 })
      const mail = await one()
      expect(textOf(mail)).toContain('400 Kč jsme vrátili na váš kredit u Sportcentrum Jih.')
    })

    it('cash: what really went back, with the refund rounding (P13)', async () => {
      const paid = await settled(12040)
      await h.refund(paid, {
        target: 'original_method',
        tender: 'cash',
        reason: 'recording_error',
        amountMinor: 12040,
        roundingMinor: -40,
      })
      const mail = await one()
      expect(textOf(mail)).toContain('120 Kč vám bylo vráceno hotově na recepci.')
    })

    it('card terminal', async () => {
      const paid = await settled(8000)
      await h.refund(paid, { target: 'original_method', tender: 'card_terminal', reason: 'other', amountMinor: 8000 })
      const mail = await one()
      expect(textOf(mail)).toContain('80 Kč vám bylo vráceno na kartu přes terminál na recepci.')
    })

    it('a credit note whose refund has since failed is stale: nothing goes out', async () => {
      const paid = await settled(9000)
      const noteId = await h.refund(paid, {
        target: 'original_method',
        tender: 'gateway',
        reason: 'other',
        amountMinor: 9000,
      })
      await h.render.run(JIH)
      await h.onJih(async (tx) => {
        const { refundId } = await tx.billingDocument.findFirstOrThrow({ where: { centreId: JIH, id: noteId } })
        await tx.refund.update({ where: { id: refundId ?? '' }, data: { status: 'failed' } })
      })
      h.sender.reset()
      await h.send.run()
      expect(h.sender.sent).toEqual([])
      expect(await outboxOf(noteId)).toEqual([expect.objectContaining({ kind: 'refund_issued', status: 'skipped' })])
    })
  })

  describe('late money (G-P9, the receipt mail skipped)', () => {
    it('one mail, with both documents, and no receipt mail before it', async () => {
      const paid = await h.paidBooking({ totalMinor: 40000 })
      const noteId = await h.refund(paid, {
        target: 'original_method',
        tender: 'gateway',
        reason: 'payment_too_late',
        amountMinor: 40000,
      })
      const receipt = await h.receiptOf(paid.paymentId)
      const mail = await one()
      expect(nbsp(mail.subject)).toBe('Platba dorazila po vypršení rezervace')
      expect(textOf(mail)).toContain('Vracíme vaši platbu')
      expect(textOf(mail)).toContain(
        'Platba 400 Kč dorazila po vypršení rezervace. Celou ji vracíme platební bráně; termín už není držený.',
      )
      expect(textOf(mail)).toContain('Rezervovat znovu')
      const note = await h.documentOf(noteId)
      expect(mail.attachments.map(({ filename }) => filename)).toEqual([`${receipt.number}.pdf`, `${note.number}.pdf`])
      expect(await outboxOf(receipt.id)).toEqual([])
    })

    it('a product says what happened: nothing was held, so no time and no booking again', async () => {
      const paid = await h.paidBooking({ totalMinor: 40000 })
      await h.onJih(async (tx) => {
        const product = await tx.product.create({
          data: {
            centreId: JIH,
            kind: 'gift_voucher',
            name: 'Poukaz pozdě',
            priceMinor: 40000,
            voucherValueMinor: 40000,
            vatRateBp: 0,
            updatedBy: 'seed',
          },
        })
        await tx.orderLine.create({
          data: {
            centreId: JIH,
            orderId: paid.orderId,
            productId: product.id,
            kind: 'product',
            label: product.name,
            quantity: 1,
            unitPriceMinor: 0,
            amountMinor: 0,
            vatRateBp: 0,
            updatedBy: 'seed',
          },
        })
      })
      await h.refund(paid, {
        target: 'original_method',
        tender: 'gateway',
        reason: 'payment_too_late',
        amountMinor: 40000,
      })
      const mail = await one()
      expect(nbsp(mail.subject)).toBe('Vracíme vaši platbu')
      expect(textOf(mail)).toContain(
        'Platba 400 Kč dorazila, ale produkt už nešlo vydat. Celou ji vracíme platební bráně.',
      )
      expect(textOf(mail)).not.toContain('rezervace')
      expect(textOf(mail)).not.toContain('Rezervovat znovu')
    })

    it('receiptMailWanted is the one predicate', () => {
      expect(receiptMailWanted({ tender: 'cash', refunds: [] })).toBe(true)
      expect(receiptMailWanted({ tender: 'voucher', refunds: [] })).toBe(false)
      expect(receiptMailWanted({ tender: 'credit', refunds: [] })).toBe(false)
      expect(receiptMailWanted({ tender: 'credit', refunds: [], soleOnProductOrder: false })).toBe(false)
      expect(receiptMailWanted({ tender: 'credit', refunds: [], soleOnProductOrder: true })).toBe(true)
      expect(receiptMailWanted({ tender: 'gateway', refunds: [], testCreditVoidedAt: new Date() })).toBe(false)
      expect(receiptMailWanted({ tender: 'gateway', refunds: [], testCreditVoidedAt: null })).toBe(true)
      expect(receiptMailWanted({ tender: 'cash', refunds: [{ reason: 'surplus' }] })).toBe(true)
      expect(receiptMailWanted({ tender: 'cash', refunds: [{ reason: 'payment_too_late' }] })).toBe(false)
    })

    it('waits for the receipt: a mail never goes out without its PDF', async () => {
      const paid = await h.paidBooking({ totalMinor: 41000 })
      const noteId = await h.refund(paid, {
        target: 'original_method',
        tender: 'gateway',
        reason: 'payment_too_late',
        amountMinor: 41000,
      })
      const receipt = await h.receiptOf(paid.paymentId)
      await h.render.run(JIH)
      await h.onJih(async (tx) => {
        // As if the receipt's file were still to come: the owner client is above the guard here.
        await tx.$executeRaw`ALTER TABLE billing_document DISABLE TRIGGER billing_document_immutable`
        await tx.billingDocument.update({ where: { id: receipt.id }, data: { documentId: null } })
        await tx.$executeRaw`ALTER TABLE billing_document ENABLE TRIGGER billing_document_immutable`
      })
      h.sender.reset()
      await h.send.run()
      expect(h.sender.sent).toEqual([])
      expect(await outboxOf(noteId)).toEqual([expect.objectContaining({ status: 'pending' })])
      await h.onJih(async (tx) => {
        await tx.$executeRaw`ALTER TABLE billing_document DISABLE TRIGGER billing_document_immutable`
        await tx.billingDocument.update({ where: { id: receipt.id }, data: { documentId: receipt.id } })
        await tx.$executeRaw`ALTER TABLE billing_document ENABLE TRIGGER billing_document_immutable`
        await tx.notificationOutbox.updateMany({
          where: { centreId: JIH, dedupeKey: { endsWith: noteId } },
          data: { sendAfter: new Date() },
        })
      })
      await h.send.run()
      expect(h.sender.sent).toHaveLength(1)
      expect(h.sender.sent[0]?.attachments).toHaveLength(2)
    })
  })

  describe('credit (credit design §2.4, §2.7)', () => {
    const balance = () => h.onJih((tx) => creditBalance(tx, JANA))
    const setBalance = async (amountMinor: number) => {
      const current = await balance()
      await h.onJih((tx) => plantCredit(tx, JANA, amountMinor - current, new Date()))
    }

    it('a draw at the desk has its receipt and no mail, so nothing claims money arrived', async () => {
      await setBalance(20000)
      await deliver()
      const paid = await h.paidBooking({ totalMinor: 20000, tender: 'credit' })
      const receipt = await h.receiptOf(paid.paymentId)
      expect(await deliver()).toEqual([])
      expect(await outboxOf(receipt.id)).toEqual([])
      expect((await h.documentOf(receipt.id)).documentId).not.toBeNull()
    })

    it('a credit and a cash payment of one booking: two receipts, one mail, for the cash', async () => {
      await setBalance(10000)
      await deliver()
      const { orderId, bookingId, paymentId } = await h.paidBooking({ totalMinor: 30000 })
      expect({ orderId, bookingId }).toEqual({ orderId: expect.any(String), bookingId: expect.any(String) })
      const second = await h.paidBooking({ totalMinor: 10000, tender: 'credit' })
      const sent = await deliver()
      expect(sent).toHaveLength(1)
      expect(nbsp(sent[0]?.subject ?? '')).toBe(`Doklad o platbě ${(await h.receiptOf(paymentId)).number}`)
      expect(await outboxOf((await h.receiptOf(second.paymentId)).id)).toEqual([])
    })

    it('a payout: the `refund_issued` mail goes out with its credit note, saying where the money went', async () => {
      await h.onJih((tx) => tx.centreSettings.update({ where: { centreId: JIH }, data: { creditPayoutAllowed: true } }))
      await setBalance(50000)
      // Earlier cases' test top-ups refuse a payout (credit design §2.9); this balance is real money.
      await h.onJih((tx) =>
        tx.payment.updateMany({
          where: { customerProfileId: JANA, testMode: true, testCreditVoidedAt: null },
          data: { testCreditVoidedAt: new Date() },
        }),
      )
      await deliver()
      const res = await request(h.app.getHttpServer())
        .post(centreUrl('jih', `/reception/customers/${JANA}/credit/payouts`))
        .set(getAuthHeader('test-reception-refund'))
        .send({ clientRequestId: randomUUID(), expectedMinor: 50000, tender: 'cash' })
        .expect(201)
      const refundId = (res.body as { id: string }).id
      const note = await h.onJih((tx) => tx.billingDocument.findFirstOrThrow({ where: { centreId: JIH, refundId } }))
      const mail = await one()
      expect(nbsp(mail.subject)).toBe('Vrácení 500 Kč')
      expect(textOf(mail)).toContain('500 Kč vám bylo vráceno hotově na recepci.')
      expect(mail.attachments.map(({ filename }) => filename)).toEqual([`${note.number}.pdf`])
      expect(pdfText(mail.attachments[0]?.content as Buffer)).toContain('Výplata kreditu')
      expect(await outboxOf(note.id)).toEqual([
        expect.objectContaining({ kind: 'refund_issued', recipientProfileId: JANA }),
      ])
    })
  })

  it('in English: the customer language decides, and a test document says so only by its number', async () => {
    await h.onJih((tx) => tx.customerProfile.update({ where: { id: JANA }, data: { language: 'en' } }))
    const paid = await h.paidBooking({ totalMinor: 18500 })
    const receipt = await h.receiptOf(paid.paymentId)
    const mail = await one()
    await h.onJih((tx) => tx.customerProfile.update({ where: { id: JANA }, data: { language: 'cs' } }))
    expect(nbsp(mail.subject)).toBe(`Receipt for payment ${receipt.number}`)
    expect(textOf(mail)).toContain('Payment received')
    expect(textOf(mail)).toContain('We have received your payment of')
    expect(textOf(mail)).toContain('My payments')
    expect(pdfText(mail.attachments[0]?.content as Buffer)).toContain('Payment receipt')
  })

  it('a booking_cancelled mail states the refund and where it goes, once refunds exist (§7.6)', async () => {
    const paid = await h.paidBooking({ totalMinor: 25000 })
    await deliver()
    const noteId = await h.refund(paid, { target: 'credit', tender: null, reason: 'closure', amountMinor: 25000 })
    expect(noteId).toEqual(expect.any(String))
    await h.onJih(async (tx) => {
      await tx.booking.update({ where: { id: paid.bookingId }, data: { status: 'cancelled' } })
      await tx.notificationOutbox.create({
        data: {
          centreId: JIH,
          recipientProfileId: JANA,
          kind: 'booking_cancelled',
          language: 'cs',
          dedupeKey: `booking_cancelled:${paid.bookingId}`,
          payload: { bookingId: paid.bookingId, feeMinor: 0 },
          sendAfter: new Date(),
        },
      })
    })
    const sent = await deliver()
    const cancelled = sent.find(({ subject }) => subject.startsWith('Rezervace zrušena'))
    expect(nbsp(cancelled?.text ?? '')).toContain('Vrácení 250 Kč: na váš kredit u Sportcentrum Jih')
  })

  describe('the worker on its own root module (ADR-0057)', () => {
    let context: INestApplicationContext

    afterAll(async () => {
      await context.close()
    })

    it('boots alone and walks every centre, a suspended one too', async () => {
      const booted = await createTestTaskContext(PaymentsCronModule, async (db) => {
        await db.centre.create({
          data: {
            id: CENTRE_IDS.jih,
            slug: 'jih',
            name: 'Jih',
            status: 'suspended',
            suspendedAt: new Date(),
            timezone: 'Europe/Prague',
            currency: 'CZK',
            defaultLanguage: 'cs',
          },
        })
      })
      context = booted.context
      await expect(context.get(PaymentsWorkTask).run()).resolves.toBeUndefined()
    })
  })
})
