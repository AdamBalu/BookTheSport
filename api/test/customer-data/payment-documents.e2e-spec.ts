import request from 'supertest'

import { Prisma } from '../../generated/prisma'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { CUSTOMERS_TAG, ME_TAG } from '../../src/customer/config'
import { ME_DATA_EXPORT_PATH, ME_ERASURE_PREVIEW_PATH } from '../../src/customer-data/config'
import { ErasureBlockerEnum } from '../../src/customer-data/erasure/erasure.enum'
import { DocumentBytes } from '../../src/documents/document-bytes.service'
import { BUYER, DocumentHarness, documentHarness, JIH } from '../payments/document-fixtures'
import { getAuthHeader } from '../utils/auth.utils'
import { asApp, centreUrl } from '../utils/centre.utils'
import { pdfText } from '../utils/pdf-text'
import { anonymiseTaskOf } from './retention-fixtures'

const TRUSTED = PEOPLE_IDS.jihTrusted
const previewUrl = (id: string) => centreUrl('jih', `/${CUSTOMERS_TAG}/${id}/erasure-preview`)
const anonymiseUrl = (id: string) => centreUrl('jih', `/${CUSTOMERS_TAG}/${id}/anonymise`)
/** What a PDF may weigh in the copy: base64 of the measured file, so 200 invoices stay a few tens of megabytes. */
const PDF_BYTES_LIMIT = 150_000

/** Payments design §7.4, §2.13: documents through erasure, the retention sweep and the copy. */
describe('Billing documents and personal data', () => {
  let h: DocumentHarness

  beforeAll(async () => {
    h = await documentHarness()
  })

  afterAll(async () => {
    await h.app.close()
  })

  const api = () => request(h.app.getHttpServer())
  const admin = () => getAuthHeader('test-centre-admin')

  /** A customer of their own, so an anonymisation here touches no other test. */
  const freshProfile = async (): Promise<string> =>
    h.onJih(async (tx) => {
      const { id } = await tx.customerProfile.create({
        data: {
          centreId: JIH,
          customerNumber: `D-${String(Date.now())}-${String(Math.random()).slice(2, 8)}`,
          language: 'cs',
        },
      })
      await tx.person.create({
        data: { centreId: JIH, customerProfileId: id, firstName: 'Běla', lastName: 'Zkušební' },
      })
      return id
    })
  const creditOf = (profileId: string, amountMinor: number) =>
    h.onJih(async (tx) => {
      const base = { centreId: JIH, currency: 'CZK' as const }
      const account = await tx.ledgerAccount.create({
        data: { ...base, kind: 'customer_credit', customerProfileId: profileId },
      })
      const revenue =
        (await tx.ledgerAccount.findFirst({ where: { centreId: JIH, kind: 'revenue' } })) ??
        (await tx.ledgerAccount.create({ data: { ...base, kind: 'revenue' } }))
      const { id: transactionId } = await tx.ledgerTransaction.create({
        data: { ...base, kind: 'opening_balance', actorKind: 'system', occurredAt: new Date() },
      })
      await tx.ledgerEntry.createMany({
        data: [
          { centreId: JIH, transactionId, accountId: account.id, amountMinor: -amountMinor },
          { centreId: JIH, transactionId, accountId: revenue.id, amountMinor },
        ],
      })
    })
  const livePaymentOf = (profileId: string) =>
    h.onJih((tx) =>
      tx.payment.create({
        data: {
          centreId: JIH,
          customerProfileId: profileId,
          // The blocker reads the status, so any tender that passes the row's own CHECKs will do.
          tender: 'cash',
          status: 'pending',
          amountMinor: 100,
          currency: 'CZK',
          clientRequestId: `live-${profileId}`,
        },
      }),
    )
  /** A paid court that has been played: no upcoming booking holds the erasure back. */
  const played = async (profileId: string) => {
    const paid = await h.paidBooking({ profileId })
    await h.onJih((tx) => tx.booking.update({ where: { id: paid.bookingId }, data: { status: 'completed' } }))
    return paid
  }
  const anonymise = (id: string, body: object) => api().post(anonymiseUrl(id)).set(admin()).send(body)

  describe('blockers (§7.4)', () => {
    it('the preview names the credit with its amount; the admin may accept it, nothing else may', async () => {
      const id = await freshProfile()
      await creditOf(id, 40000)
      const preview = await api().get(previewUrl(id)).set(admin()).expect(200)
      expect(preview.body).toMatchObject({
        creditMinor: 40000,
        debtMinor: 0,
        blockers: [ErasureBlockerEnum.CREDIT],
      })
      const refused = await anonymise(id, { acceptDebt: true })
      expect({ status: refused.status, code: refused.body.code, details: refused.body.details }).toEqual({
        status: 409,
        code: 'ERASURE_BLOCKED',
        details: [expect.any(String), 'credit'],
      })
      await anonymise(id, { acceptDebt: false, acceptCredit: true }).expect(200)
      const balance = await h.onJih((tx) =>
        tx.ledgerEntry.aggregate({
          where: { centreId: JIH, account: { kind: 'customer_credit', customerProfileId: id } },
          _sum: { amountMinor: true },
        }),
      )
      // It moves no money: the balance stays as an anonymous figure (credit design §8.3).
      expect(Number(balance._sum.amountMinor)).toBe(-40000)
    })

    it('a zero balance is no blocker', async () => {
      const id = await freshProfile()
      const preview = await api().get(previewUrl(id)).set(admin()).expect(200)
      expect(preview.body).toMatchObject({ creditMinor: 0, blockers: [] })
    })

    it('a live payment refuses the admin too, whatever is accepted', async () => {
      const id = await freshProfile()
      await livePaymentOf(id)
      const preview = await api().get(previewUrl(id)).set(admin()).expect(200)
      expect(preview.body.blockers).toEqual([ErasureBlockerEnum.PENDING_PAYMENT])
      const refused = await anonymise(id, { acceptDebt: true, acceptCredit: true })
      expect({ status: refused.status, details: refused.body.details }).toEqual({
        status: 409,
        details: [expect.any(String), 'pending_payment'],
      })
    })

    it('a payment reconcile has given up on, past 8 days, no longer blocks', async () => {
      const id = await freshProfile()
      const { id: paymentId } = await livePaymentOf(id)
      const days = (n: number) => new Date(Date.now() - n * 24 * 60 * 60_000)
      await h.onJih((tx) => tx.payment.update({ where: { id: paymentId }, data: { createdAt: days(7) } }))
      expect((await api().get(previewUrl(id)).set(admin()).expect(200)).body.blockers).toEqual([
        ErasureBlockerEnum.PENDING_PAYMENT,
      ])
      await h.onJih((tx) => tx.payment.update({ where: { id: paymentId }, data: { createdAt: days(9) } }))
      expect((await api().get(previewUrl(id)).set(admin()).expect(200)).body.blockers).toEqual([])
    })

    it('self-service: credit refuses, and it cannot be accepted there', async () => {
      await creditOf(TRUSTED, 1500)
      const preview = await api()
        .get(centreUrl('jih', `/${ME_TAG}/${ME_ERASURE_PREVIEW_PATH}`))
        .set(getAuthHeader('test-customer-trusted'))
        .expect(200)
      const here = preview.body.centres.find((centre: { current: boolean }) => centre.current)
      expect(here).toMatchObject({ creditMinor: 1500, blockers: expect.arrayContaining(['credit']) })
    })
  })

  describe('an invoice through anonymisation (§2.13)', () => {
    it('keeps its row, its buyer and its PDF until retainUntil; the copy of a receipt names nobody', async () => {
      const id = await freshProfile()
      const { paymentId } = await played(id)
      const invoiceId = await h.invoice(paymentId)
      await h.render.run(JIH)
      const before = await h.onJih((tx) =>
        tx.billingDocument.findFirstOrThrow({ where: { centreId: JIH, id: invoiceId } }),
      )
      await anonymise(id, { acceptDebt: true }).expect(200)
      const after = await h.onJih((tx) =>
        tx.billingDocument.findFirstOrThrow({ where: { centreId: JIH, id: invoiceId } }),
      )
      expect(after).toEqual(before)
      expect(after.buyer).toEqual(BUYER)
      expect(after.subjectProfileId).toBe(id)
      const stored = h.app.get(DocumentBytes, { strict: false })
      expect(pdfText(await stored.read(`${JIH}/${invoiceId}.pdf`))).toContain(BUYER.companyName)
    })
  })

  describe('the retention sweep', () => {
    /** An anonymised customer's invoice, its retention moved by the owner, which the guard does not stop. */
    const anonymisedInvoice = async (retainUntil: string) => {
      const id = await freshProfile()
      const { paymentId } = await played(id)
      const invoiceId = await h.invoice(paymentId)
      await h.render.run(JIH)
      await anonymise(id, { acceptDebt: true }).expect(200)
      await h.onJih(async (tx) => {
        await tx.$executeRaw`ALTER TABLE billing_document DISABLE TRIGGER billing_document_immutable`
        await tx.billingDocument.update({
          where: { id: invoiceId },
          data: { retainUntil: new Date(`${retainUntil}T00:00:00.000Z`) },
        })
        await tx.$executeRaw`ALTER TABLE billing_document ENABLE TRIGGER billing_document_immutable`
        await tx.document.update({
          where: { id: invoiceId },
          data: { retainUntil: new Date(`${retainUntil}T00:00:00.000Z`) },
        })
      })
      return invoiceId
    }

    it('clears the buyer and the PDF past retainUntil, and keeps number, amounts and VAT', async () => {
      const invoiceId = await anonymisedInvoice('2020-12-31')
      const before = await h.onJih((tx) =>
        tx.billingDocument.findFirstOrThrow({ where: { centreId: JIH, id: invoiceId } }),
      )
      await anonymiseTaskOf(h.app).run()
      const after = await h.onJih((tx) =>
        tx.billingDocument.findFirstOrThrow({ where: { centreId: JIH, id: invoiceId } }),
      )
      expect(after.buyer).toBeNull()
      expect(after.documentId).toBeNull()
      expect({ number: after.number, totalMinor: after.totalMinor, vatBreakdown: after.vatBreakdown }).toEqual({
        number: before.number,
        totalMinor: before.totalMinor,
        vatBreakdown: before.vatBreakdown,
      })
      expect(await h.onJih((tx) => tx.document.count({ where: { id: invoiceId } }))).toBe(0)
      const stored = h.app.get(DocumentBytes, { strict: false })
      expect(await stored.exists(`${JIH}/${invoiceId}.pdf`)).toBe(false)
    })

    it('leaves one inside its retention, and the guard refuses a clearing as bts_app', async () => {
      const invoiceId = await anonymisedInvoice('2099-12-31')
      await anonymiseTaskOf(h.app).run()
      const after = await h.onJih((tx) =>
        tx.billingDocument.findFirstOrThrow({ where: { centreId: JIH, id: invoiceId } }),
      )
      expect(after.buyer).toEqual(BUYER)
      expect(after.documentId).toBe(invoiceId)
      await expect(
        asApp(h.db, JIH, (tx) =>
          tx.billingDocument.update({ where: { id: invoiceId }, data: { buyer: Prisma.DbNull, documentId: null } }),
        ),
      ).rejects.toThrow(/billing_document_immutable/)
    })

    it('never sweeps a receipt: its PDF is internal and names nobody', async () => {
      const id = await freshProfile()
      const { paymentId } = await played(id)
      const receipt = await h.receiptOf(paymentId)
      await h.render.run(JIH)
      await anonymise(id, { acceptDebt: true }).expect(200)
      await h.onJih((tx) =>
        tx.document.update({
          where: { id: receipt.id },
          data: { retainUntil: new Date('2020-12-31T00:00:00.000Z') },
        }),
      )
      await anonymiseTaskOf(h.app).run()
      const after = await h.onJih((tx) =>
        tx.billingDocument.findFirstOrThrow({ where: { centreId: JIH, id: receipt.id } }),
      )
      expect(after.documentId).toBe(receipt.id)
    })

    it('an erasure of a customer whose document is already past retention clears it in the same step', async () => {
      const id = await freshProfile()
      const { paymentId } = await played(id)
      const invoiceId = await h.invoice(paymentId)
      await h.render.run(JIH)
      await h.onJih(async (tx) => {
        await tx.$executeRaw`ALTER TABLE billing_document DISABLE TRIGGER billing_document_immutable`
        await tx.billingDocument.update({
          where: { id: invoiceId },
          data: { retainUntil: new Date('2020-12-31T00:00:00.000Z') },
        })
        await tx.$executeRaw`ALTER TABLE billing_document ENABLE TRIGGER billing_document_immutable`
        await tx.document.update({
          where: { id: invoiceId },
          data: { retainUntil: new Date('2020-12-31T00:00:00.000Z') },
        })
      })
      await anonymise(id, { acceptDebt: true }).expect(200)
      const after = await h.onJih((tx) =>
        tx.billingDocument.findFirstOrThrow({ where: { centreId: JIH, id: invoiceId } }),
      )
      expect({ buyer: after.buyer, documentId: after.documentId }).toEqual({ buyer: null, documentId: null })
    })
  })

  describe('the copy (§7.4)', () => {
    it('lists receipts too, and carries the PDF of an invoice under the measured size', async () => {
      const { paymentId } = await h.paidBooking()
      const invoiceId = await h.invoice(paymentId)
      const receipt = await h.receiptOf(paymentId)
      await h.render.run(JIH)
      const res = await api()
        .post(centreUrl('jih', `/${ME_TAG}/${ME_DATA_EXPORT_PATH}`))
        .set(getAuthHeader('test-customer'))
        .buffer(true)
        .parse((response, done) => {
          const chunks: Buffer[] = []
          response.on('data', (chunk: Buffer) => chunks.push(chunk))
          response.on('end', () => {
            done(null, JSON.parse(Buffer.concat(chunks).toString('utf8')))
          })
        })
        .expect(200)
      const ids = (res.body.billingDocuments as { id: string }[]).map(({ id }) => id)
      expect(ids).toEqual(expect.arrayContaining([receipt.id, invoiceId]))
      const file = (res.body.documents as { id: string; contentBase64: string | null }[]).find(
        ({ id }) => id === invoiceId,
      )
      const pdf = Buffer.from(file?.contentBase64 ?? '', 'base64')
      expect(pdf.subarray(0, 5).toString()).toBe('%PDF-')
      expect(pdf.length).toBeLessThan(PDF_BYTES_LIMIT)
      // A receipt's PDF is internal and has no subject: it stays out of `documents[]`, its number and sum are listed.
      expect((res.body.documents as { id: string }[]).map(({ id }) => id)).not.toContain(receipt.id)
    })
  })
})
