import request from 'supertest'

import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { StaffRoleEnum } from '../../src/auth/authorization/staff-role.enum'
import { ME_TAG } from '../../src/customer/config'
import {
  BILLING_DOCUMENT_PDF_PATH,
  BILLING_DOCUMENTS_PATH,
  RECEPTION_BILLING_DOCUMENTS_PATH,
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

  it('not rendered yet → 409 DOCUMENT_NOT_READY, on both routes', async () => {
    const { paymentId } = await h.paidBooking()
    const receipt = await h.receiptOf(paymentId)
    const notReady = {
      statusCode: 409,
      code: 'DOCUMENT_NOT_READY',
      message: 'This document is not ready yet.',
    }
    const desk = await api().get(deskUrl(receipt.id)).set(getAuthHeader('test-reception'))
    expect({ status: desk.status, body: desk.body }).toEqual({ status: 409, body: expect.objectContaining(notReady) })
    const own = await api().get(meUrl(receipt.id)).set(getAuthHeader('test-customer'))
    expect({ status: own.status, body: own.body }).toEqual({ status: 409, body: expect.objectContaining(notReady) })
    await h.render.run(JIH)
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
