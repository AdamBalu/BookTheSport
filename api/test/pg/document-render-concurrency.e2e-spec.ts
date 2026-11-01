import { INestApplication } from '@nestjs/common'
import { createHash } from 'node:crypto'
import request from 'supertest'

import { BILLING_DOCUMENT_PDF_PATH, RECEPTION_BILLING_DOCUMENTS_PATH } from '../../src/payments/config'
import { DocumentHarness, documentHarness, JIH } from '../payments/document-fixtures'
import { readPgSmokeRun } from '../pg-db'
import { getAuthHeader } from '../utils/auth.utils'
import { centreUrl } from '../utils/centre.utils'

const deskUrl = (id: string) =>
  centreUrl('jih', `/${RECEPTION_BILLING_DOCUMENTS_PATH}/${id}/${BILLING_DOCUMENT_PDF_PATH}`)

const binary = (res: request.Response, done: (err: Error | null, body: Buffer) => void) => {
  const chunks: Buffer[] = []
  res.on('data', (chunk: Buffer) => chunks.push(chunk))
  res.on('end', () => {
    done(null, Buffer.concat(chunks))
  })
}

const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')

/**
 * Payments design §2.13 on real PostgreSQL: a download renders a document not yet rendered. Whoever else is rendering it,
 * a second request or the worker, there is one stored file, one link, one mail row, and every answer holds the same bytes.
 */
describe('On-demand document render on real PostgreSQL', () => {
  if (!readPgSmokeRun()) throw new Error('test/pg/ runs only under `npm run test:e2e:pg`.')

  let h: DocumentHarness
  let app: INestApplication

  beforeAll(async () => {
    h = await documentHarness()
    ;({ app } = h)
  })

  afterAll(async () => {
    await app.close()
  })

  const download = (id: string) =>
    request(app.getHttpServer()).get(deskUrl(id)).set(getAuthHeader('test-reception')).buffer(true).parse(binary)

  const stored = (id: string) =>
    h.onJih(async (tx) => ({
      row: await tx.billingDocument.findFirstOrThrow({
        where: { centreId: JIH, id },
        select: { documentId: true, renderedAt: true },
      }),
      files: await tx.document.findMany({ where: { centreId: JIH, id }, select: { sha256: true, byteSize: true } }),
      mails: await tx.notificationOutbox.count({
        where: { centreId: JIH, payload: { path: ['billingDocumentId'], equals: id } },
      }),
    }))

  const expectOneFile = async (id: string, bodies: Buffer[]) => {
    const { row, files, mails } = await stored(id)
    expect(row.documentId).toBe(id)
    expect(row.renderedAt).not.toBeNull()
    expect(files).toHaveLength(1)
    expect(mails).toBe(1)
    for (const body of bodies) expect(sha256(body)).toBe(files[0]?.sha256)
  }

  it('a request racing the worker, and a second request, give one file, one mail row and the same bytes', async () => {
    const { paymentId } = await h.paidBooking()
    const { id } = await h.receiptOf(paymentId)

    const [first, second] = await Promise.all([download(id), download(id), h.render.run(JIH)])

    expect([first.status, second.status]).toEqual([200, 200])
    const again = await download(id).expect(200)
    await expectOneFile(id, [first.body as Buffer, second.body as Buffer, again.body as Buffer])
  })

  it('a worker that read the row before the request finished keeps its hands off the stored file', async () => {
    const { paymentId } = await h.paidBooking()
    const { id } = await h.receiptOf(paymentId)

    const [worker, answer] = await Promise.all([h.render.run(JIH), download(id)])
    expect(worker).toBe(0)
    expect(answer.status).toBe(200)
    await h.render.run(JIH)
    const later = await download(id).expect(200)
    await expectOneFile(id, [answer.body as Buffer, later.body as Buffer])
  })

  it('an invoice with a buyer: one access line per download, however the render went', async () => {
    const { paymentId } = await h.paidBooking()
    const invoiceId = await h.invoice(paymentId)
    const lines = () =>
      h.onJih((tx) => tx.personalDataAccess.count({ where: { centreId: JIH, kind: 'document_download' } }))
    const before = await lines()

    const [first, second] = await Promise.all([download(invoiceId), download(invoiceId)])

    expect([first.status, second.status]).toEqual([200, 200])
    expect(await lines()).toBe(before + 2)
    const { row, files } = await stored(invoiceId)
    expect(row.documentId).toBe(invoiceId)
    expect(files).toHaveLength(1)
  })
})
