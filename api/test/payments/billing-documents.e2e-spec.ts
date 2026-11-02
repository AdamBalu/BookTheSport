import { randomUUID } from 'node:crypto'
import request from 'supertest'

import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { StaffRoleEnum } from '../../src/auth/authorization/staff-role.enum'
import { ME_TAG } from '../../src/customer/config'
import { DocumentService } from '../../src/documents/document.service'
import { DocumentBytes } from '../../src/documents/document-bytes.service'
import {
  BILLING_DOCUMENT_PDF_PATH,
  BILLING_DOCUMENTS_PATH,
  RECEPTION_BILLING_DOCUMENTS_PATH,
  RECEPTION_PAYMENTS_PATH,
} from '../../src/payments/config'
import { getAuthHeader } from '../utils/auth.utils'
import { centreUrl } from '../utils/centre.utils'
import { pdfText } from '../utils/pdf-text'
import { expectSignedIn, expectStaffProtected } from '../utils/security.utils'
import { BUYER, DocumentHarness, documentHarness, JIH } from './document-fixtures'

const NIL = '00000000-0000-4000-8000-000000000000'
const meUrl = (id: string) =>
  centreUrl('jih', `/${ME_TAG}/${BILLING_DOCUMENTS_PATH}/${id}/${BILLING_DOCUMENT_PDF_PATH}`)
const deskUrl = (id: string) =>
  centreUrl('jih', `/${RECEPTION_BILLING_DOCUMENTS_PATH}/${id}/${BILLING_DOCUMENT_PDF_PATH}`)

const binary = (res: request.Response, done: (err: Error | null, body: Buffer) => void) => {
  const chunks: Buffer[] = []
  res.on('data', (chunk: Buffer) => chunks.push(chunk))
  res.on('end', () => {
    done(null, Buffer.concat(chunks))
  })
}

/** Payments design §4: both PDF routes, with the snapshot proven against live data. */
describe('Billing document downloads', () => {
  let h: DocumentHarness

  beforeAll(async () => {
    h = await documentHarness()
  })

  afterAll(async () => {
    await h.app.close()
  })

  const api = () => request(h.app.getHttpServer())
  const accessLog = () =>
    h.onJih((tx) =>
      tx.personalDataAccess.findMany({
        where: { centreId: JIH, kind: 'document_download' },
        select: { customerProfileId: true },
      }),
    )

  it('both routes are protected', async () => {
    await expectStaffProtected(h.app, 'get', deskUrl(NIL), { minRole: StaffRoleEnum.RECEPTION })
    await expectSignedIn(h.app, 'get', meUrl(NIL))
  })

  it('sever cannot read a document of jih', async () => {
    const { paymentId } = await h.paidBooking()
    const receipt = await h.receiptOf(paymentId)
    await h.render.run(JIH)
    const onSever = centreUrl(
      'sever',
      `/${RECEPTION_BILLING_DOCUMENTS_PATH}/${receipt.id}/${BILLING_DOCUMENT_PDF_PATH}`,
    )
    await api().get(onSever).set(getAuthHeader('test-sever-reception')).expect(404)
  })

  it('not rendered yet: the download renders it there and then, on both routes, and the second holds the same bytes', async () => {
    const own = await h.paidBooking()
    const ownReceipt = await h.receiptOf(own.paymentId)
    const first = await api().get(meUrl(ownReceipt.id)).set(getAuthHeader('test-customer')).buffer(true).parse(binary)
    expect(first.status).toBe(200)
    expect((first.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-')
    expect(first.headers['x-content-type-options']).toBe('nosniff')
    expect(first.headers['content-disposition']).toBe(`attachment; filename="${ownReceipt.number}.pdf"`)
    expect(pdfText(first.body as Buffer)).toContain(ownReceipt.number)
    const second = await api().get(meUrl(ownReceipt.id)).set(getAuthHeader('test-customer')).buffer(true).parse(binary)
    expect((second.body as Buffer).equals(first.body as Buffer)).toBe(true)

    const desk = await h.paidBooking()
    const deskReceipt = await h.receiptOf(desk.paymentId)
    const res = await api().get(deskUrl(deskReceipt.id)).set(getAuthHeader('test-reception')).buffer(true).parse(binary)
    expect(res.status).toBe(200)
    expect(res.headers['x-content-type-options']).toBe('nosniff')
    expect(pdfText(res.body as Buffer)).toContain(deskReceipt.number)
    expect((await h.documentOf(deskReceipt.id)).documentId).toBe(deskReceipt.id)
  })

  it('renders through the same path as the worker: the receipt mail row is written once, and the worker finds nothing', async () => {
    const { paymentId } = await h.paidBooking()
    const receipt = await h.receiptOf(paymentId)
    await api().get(deskUrl(receipt.id)).set(getAuthHeader('test-reception')).expect(200)
    await h.render.run(JIH)
    const mails = await h.onJih((tx) =>
      tx.notificationOutbox.count({
        where: { centreId: JIH, payload: { path: ['billingDocumentId'], equals: receipt.id } },
      }),
    )
    expect(mails).toBe(1)
  })

  it('a foreign centre or customer gets 404 and renders nothing', async () => {
    const { paymentId } = await h.paidBooking()
    const receipt = await h.receiptOf(paymentId)
    const onSever = centreUrl(
      'sever',
      `/${RECEPTION_BILLING_DOCUMENTS_PATH}/${receipt.id}/${BILLING_DOCUMENT_PDF_PATH}`,
    )
    await api().get(onSever).set(getAuthHeader('test-sever-reception')).expect(404)
    await api().get(meUrl(receipt.id)).set(getAuthHeader('test-customer-trusted')).expect(404)
    expect((await h.documentOf(receipt.id)).documentId).toBeNull()
    await h.render.run(JIH)
  })

  it('a render that fails answers 503 DOCUMENT_RENDER_FAILED with no file, and the next try gets the PDF', async () => {
    const { paymentId } = await h.paidBooking()
    const receipt = await h.receiptOf(paymentId)
    const store = h.app.get(DocumentService, { strict: false })
    jest.spyOn(store, 'storePdf').mockRejectedValueOnce(new Error('disk full'))
    const failed = await api().get(deskUrl(receipt.id)).set(getAuthHeader('test-reception'))
    expect(failed.status).toBe(503)
    expect(failed.body).toEqual(expect.objectContaining({ code: 'DOCUMENT_RENDER_FAILED' }))
    expect(failed.headers['content-type']).not.toContain('application/pdf')
    expect((await h.documentOf(receipt.id)).documentId).toBeNull()
    await api().get(deskUrl(receipt.id)).set(getAuthHeader('test-reception')).expect(200)
  })

  describe('a document from an old system (data migration design §3.3 F)', () => {
    const SOURCE_PDF = Buffer.from('%PDF-1.4 as the old system printed it')
    let number = 0

    /** As the import step leaves it: no series, no snapshot, no buyer, never for the worker. */
    const imported = async (withFile: boolean) => {
      number += 1
      const id = randomUUID()
      const storageKey = `${JIH}/${id}.pdf`
      if (withFile) await h.app.get(DocumentBytes, { strict: false }).write(storageKey, SOURCE_PDF)
      await h.onJih(async (tx) => {
        if (withFile) {
          await tx.document.create({
            data: {
              id,
              centreId: JIH,
              subjectProfileId: PEOPLE_IDS.jihCustomer,
              kind: 'invoice_pdf',
              sensitivity: 'personal',
              storageKey,
              contentType: 'application/pdf',
              byteSize: SOURCE_PDF.length,
              sha256: 'a'.repeat(64),
            },
          })
        }
        await tx.billingDocument.create({
          data: {
            id,
            centreId: JIH,
            subjectProfileId: PEOPLE_IDS.jihCustomer,
            documentId: withFile ? id : null,
            number: `IMP-${String(number)}`,
            kind: 'invoice',
            totalMinor: 100,
            currency: 'CZK',
            vatBreakdown: [],
            language: 'cs',
            issuedAt: new Date('2025-01-01T10:00:00Z'),
            renderedAt: new Date('2026-01-01T10:00:00Z'),
          },
        })
      })
      return id
    }

    it('served as it came, and a desk download of what names a customer leaves a line, with no buyer on the row', async () => {
      const id = await imported(true)
      const before = (await accessLog()).length
      const res = await api().get(deskUrl(id)).set(getAuthHeader('test-reception')).buffer(true).parse(binary)
      expect(res.status).toBe(200)
      expect((res.body as Buffer).equals(SOURCE_PDF)).toBe(true)
      expect(res.headers['content-disposition']).toBe(`attachment; filename="IMP-${String(number)}.pdf"`)
      expect(await accessLog()).toHaveLength(before + 1)
    })

    it('its customer can have it, another cannot, and another centre finds nothing', async () => {
      const id = await imported(true)
      const own = await api().get(meUrl(id)).set(getAuthHeader('test-customer')).buffer(true).parse(binary)
      expect(own.status).toBe(200)
      expect((own.body as Buffer).equals(SOURCE_PDF)).toBe(true)
      await api().get(meUrl(id)).set(getAuthHeader('test-customer-trusted')).expect(404)
      const onSever = centreUrl('sever', `/${RECEPTION_BILLING_DOCUMENTS_PATH}/${id}/${BILLING_DOCUMENT_PDF_PATH}`)
      await api().get(onSever).set(getAuthHeader('test-sever-reception')).expect(404)
    })

    it('with no PDF there is nothing to download, and nothing tries to draw one', async () => {
      const id = await imported(false)
      const failed = jest.spyOn(h.app.get(DocumentService, { strict: false }), 'storePdf')
      await api().get(deskUrl(id)).set(getAuthHeader('test-reception')).expect(404)
      expect(await h.render.run(JIH)).toBe(0)
      expect(failed).not.toHaveBeenCalledWith(expect.objectContaining({ id }), expect.anything())
      failed.mockRestore()
    })
  })

  it('past its retention the number stays and the file does not: 404, and `ready` says so', async () => {
    const { paymentId } = await h.paidBooking()
    const receipt = await h.receiptOf(paymentId)
    await h.render.run(JIH)
    await h.onJih(async (tx) => {
      await tx.$executeRaw`ALTER TABLE billing_document DISABLE TRIGGER billing_document_immutable`
      await tx.billingDocument.update({ where: { id: receipt.id }, data: { documentId: null } })
      await tx.$executeRaw`ALTER TABLE billing_document ENABLE TRIGGER billing_document_immutable`
    })
    await api().get(deskUrl(receipt.id)).set(getAuthHeader('test-reception')).expect(404)
    const read = await api()
      .get(centreUrl('jih', `/${RECEPTION_PAYMENTS_PATH}/${paymentId}`))
      .set(getAuthHeader('test-reception'))
      .expect(200)
    expect(read.body.documents).toEqual([expect.objectContaining({ number: receipt.number, ready: false })])
  })

  describe('where staff find them later', () => {
    const cardUrl = (customerId: string, query = '') => centreUrl('jih', `/customers/${customerId}/payments${query}`)

    it('the customer card route is staff only, and another centre cannot read it', async () => {
      await expectStaffProtected(h.app, 'get', cardUrl(PEOPLE_IDS.jihCustomer), { minRole: StaffRoleEnum.RECEPTION })
      await api()
        .get(centreUrl('sever', `/customers/${PEOPLE_IDS.jihCustomer}/payments`))
        .set(getAuthHeader('test-sever-reception'))
        .expect(404)
    })

    it('the customer card lists payments newest first, paged, with documents and no way to the gateway', async () => {
      const older = await h.paidBooking()
      const newer = await h.paidBooking()
      const res = await api()
        .get(cardUrl(PEOPLE_IDS.jihCustomer, '?pageSize=1'))
        .set(getAuthHeader('test-reception'))
        .expect(200)
      expect(res.body.pageCount).toBeGreaterThan(1)
      expect(res.body.data).toEqual([
        expect.objectContaining({
          id: newer.paymentId,
          tender: 'cash',
          redirectUrl: null,
          invoiceAllowed: true,
          documents: [expect.objectContaining({ kind: 'receipt', ready: true })],
        }),
      ])
      const next = await api()
        .get(cardUrl(PEOPLE_IDS.jihCustomer, '?pageSize=1&pageNumber=1'))
        .set(getAuthHeader('test-reception'))
        .expect(200)
      expect(next.body.data[0].id).toBe(older.paymentId)
    })

    it('a merged duplicate’s payments show on the survivor; the duplicate’s own card answers CUSTOMER_MERGED', async () => {
      const duplicate = await h.onJih(async (tx) => {
        const profile = await tx.customerProfile.create({ data: { centreId: JIH, language: 'cs' } })
        await tx.person.create({
          data: {
            centreId: JIH,
            customerProfileId: profile.id,
            relation: 'self',
            firstName: 'Dvojník',
            lastName: 'Zákazník',
          },
        })
        return profile.id
      })
      const paid = await h.paidBooking({ profileId: duplicate })
      await h.onJih((tx) =>
        tx.customerProfile.update({
          where: { id: duplicate },
          data: { mergedIntoId: PEOPLE_IDS.jihCustomer, mergedAt: new Date() },
        }),
      )
      const res = await api()
        .get(cardUrl(PEOPLE_IDS.jihCustomer, '?pageSize=50'))
        .set(getAuthHeader('test-reception'))
        .expect(200)
      expect(res.body.data.map(({ id }: { id: string }) => id)).toContain(paid.paymentId)
      const merged = await api().get(cardUrl(duplicate)).set(getAuthHeader('test-reception')).expect(409)
      expect(merged.body.code).toBe('CUSTOMER_MERGED')
    })

    it('an anonymised customer’s card keeps the payments and their documents', async () => {
      const gone = await h.onJih(async (tx) => {
        const profile = await tx.customerProfile.create({ data: { centreId: JIH, language: 'cs' } })
        return profile.id
      })
      const paid = await h.paidBooking({ profileId: gone })
      const receipt = await h.receiptOf(paid.paymentId)
      await h.onJih((tx) =>
        tx.customerProfile.update({ where: { id: gone }, data: { anonymisedAt: new Date(), deletedAt: new Date() } }),
      )
      const res = await api().get(cardUrl(gone)).set(getAuthHeader('test-reception')).expect(200)
      expect(res.body.data.map(({ id }: { id: string }) => id)).toEqual([paid.paymentId])
      await api().get(deskUrl(receipt.id)).set(getAuthHeader('test-reception')).expect(200)
    })

    it('the booking panel lists the payments on this booking with its share, whatever day they were paid', async () => {
      const paid = await h.paidBooking()
      const receipt = await h.receiptOf(paid.paymentId)
      await h.onJih((tx) =>
        tx.payment.update({ where: { id: paid.paymentId }, data: { paidAt: new Date('2026-01-05T10:00:00.000Z') } }),
      )
      const res = await api()
        .get(centreUrl('jih', `/reception/bookings/${paid.bookingId}`))
        .set(getAuthHeader('test-reception'))
        .expect(200)
      expect(res.body.payments).toEqual([
        {
          id: paid.paymentId,
          tender: 'cash',
          amountMinor: 37000,
          paidAt: '2026-01-05T10:00:00.000Z',
          documents: [expect.objectContaining({ id: receipt.id, number: receipt.number, ready: true })],
        },
      ])
    })
  })

  it('a customer reads their own receipt through its payment, with no subject on it; another customer gets 404', async () => {
    const { paymentId } = await h.paidBooking()
    const receipt = await h.receiptOf(paymentId)
    await h.render.run(JIH)
    const res = await api().get(meUrl(receipt.id)).set(getAuthHeader('test-customer')).buffer(true).parse(binary)
    expect(res.status).toBe(200)
    expect(res.headers['content-type']).toBe('application/pdf')
    expect(res.headers['content-disposition']).toBe(`attachment; filename="${receipt.number}.pdf"`)
    expect(res.headers['cache-control']).toContain('no-store')
    expect(res.headers['x-content-type-options']).toBe('nosniff')
    expect(pdfText(res.body as Buffer)).toContain(receipt.number)
    const desk = await api().get(deskUrl(receipt.id)).set(getAuthHeader('test-reception')).buffer(true).parse(binary)
    expect({ status: desk.status, sniff: desk.headers['x-content-type-options'] }).toEqual({
      status: 200,
      sniff: 'nosniff',
    })
    await api().get(meUrl(receipt.id)).set(getAuthHeader('test-customer-trusted')).expect(404)
    await api().get(meUrl(NIL)).set(getAuthHeader('test-customer')).expect(404)
  })

  it('a refund credit note with no subject is its customer’s through the order', async () => {
    const paid = await h.paidBooking()
    const noteId = await h.refund(paid, { target: 'credit', tender: null, reason: 'closure', amountMinor: 100 })
    await h.render.run(JIH)
    await api().get(meUrl(noteId)).set(getAuthHeader('test-customer')).expect(200)
    await api().get(meUrl(noteId)).set(getAuthHeader('test-customer-trusted')).expect(404)
  })

  it('reception: a receipt leaves no access line; an invoice with a buyer leaves one per download (XC-16)', async () => {
    const { paymentId } = await h.paidBooking()
    const receipt = await h.receiptOf(paymentId)
    const invoiceId = await h.invoice(paymentId)
    await h.render.run(JIH)
    const before = (await accessLog()).length
    await api().get(deskUrl(receipt.id)).set(getAuthHeader('test-reception')).expect(200)
    expect(await accessLog()).toHaveLength(before)
    const res = await api().get(deskUrl(invoiceId)).set(getAuthHeader('test-reception')).buffer(true).parse(binary)
    expect(res.status).toBe(200)
    expect(pdfText(res.body as Buffer)).toContain(BUYER.companyName)
    const after = await accessLog()
    expect(after).toHaveLength(before + 1)
    expect(after.at(-1)).toEqual({ customerProfileId: PEOPLE_IDS.jihCustomer })
  })

  it('a number with a slash gives one safe file name and a storage key by id', async () => {
    await h.onJih((tx) =>
      tx.numberSeries.updateMany({ where: { centreId: JIH, kind: 'invoice' }, data: { pattern: 'F/{YYYY}/{NNNN}' } }),
    )
    const { paymentId } = await h.paidBooking()
    const invoiceId = await h.invoice(paymentId)
    await h.render.run(JIH)
    const res = await api().get(deskUrl(invoiceId)).set(getAuthHeader('test-reception')).expect(200)
    expect(res.headers['content-disposition']).toMatch(/^attachment; filename="F-\d{4}-\d{4}\.pdf"$/)
    const row = await h.onJih((tx) =>
      tx.billingDocument.findFirstOrThrow({
        where: { centreId: JIH, id: invoiceId },
        select: { number: true, document: { select: { storageKey: true } } },
      }),
    )
    expect(row.number).toMatch(/^F\/\d{4}\/\d{4}$/)
    expect(row.document?.storageKey).toBe(`${JIH}/${invoiceId}.pdf`)
  })

  it('prints the snapshot, not live data: a company change after issue alters nothing', async () => {
    const { paymentId } = await h.paidBooking()
    const receipt = await h.receiptOf(paymentId)
    await h.onJih((tx) =>
      tx.centreCompany.update({ where: { centreId: JIH }, data: { legalName: 'Úplně Jiná Firma a.s.' } }),
    )
    await h.onJih((tx) => tx.centre.update({ where: { id: JIH }, data: { name: 'Přejmenované centrum' } }))
    await h.render.run(JIH)
    const res = await api().get(deskUrl(receipt.id)).set(getAuthHeader('test-reception')).buffer(true).parse(binary)
    const text = pdfText(res.body as Buffer)
    expect(text).toContain('Sportcentrum Jih s.r.o.')
    expect(text).not.toContain('Úplně Jiná Firma')
    expect(text).not.toContain('Přejmenované')
  })
})
