import request from 'supertest'

import { DocumentBytes } from '../../src/documents/document-bytes.service'
import { PLATFORM_TAG } from '../../src/platform/config'
import { RESTORES_PATH } from '../../src/platform/snapshots/config'
import { DataJobRunner } from '../../src/platform/snapshots/data-job.runner'
import { DocumentHarness, documentHarness, JIH } from '../payments/document-fixtures'
import { platformAdminToken, platformHost } from '../utils/auth.utils'
import { pdfText } from '../utils/pdf-text'

const snapshotsUrl = `/${PLATFORM_TAG}/centres/${JIH}/snapshots`
const RESTORES_URL = `/${PLATFORM_TAG}/${RESTORES_PATH}`

/**
 * Payments design §7.7, plan P7 and Review Focus 4: a restore replaces orders, ledger and documents as a unit. It nulls
 * `original_document_id` before the delete, which only the restore's own flag lets past `billing_document_immutable`, so
 * nothing else exercises this.
 */
describe('Restoring a centre with money and documents', () => {
  let h: DocumentHarness

  beforeAll(async () => {
    h = await documentHarness()
  })

  afterAll(async () => {
    await h.app.close()
  })

  const api = () => request(h.app.getHttpServer())
  const asPlatform = { Host: platformHost, ...platformAdminToken() }
  const idle = () => h.app.get(DataJobRunner).idle()
  const setStatus = (status: 'active' | 'suspended') =>
    h.db.centre.update({
      where: { id: JIH },
      data: { status, suspendedAt: status === 'suspended' ? new Date() : null },
    })

  const exportCentre = async (): Promise<string> => {
    const res = await api().post(snapshotsUrl).set(asPlatform).expect(202)
    await idle()
    return res.body.id as string
  }
  const restore = async (snapshotId: string) => {
    const res = await api().post(RESTORES_URL).set(asPlatform).send({ snapshotId }).expect(202)
    await idle()
    return (
      await api()
        .get(`${RESTORES_URL}/${res.body.id as string}`)
        .set(asPlatform)
    ).body as {
      status: string
      failureCode?: string
    }
  }
  const seriesOf = (kind: 'receipt' | 'credit_note') =>
    h.onJih((tx) =>
      tx.numberSeries.findFirstOrThrow({ where: { centreId: JIH, kind }, select: { year: true, nextNumber: true } }),
    )

  it('a credit note referencing a receipt round-trips, the PDF readable, the ledger balanced', async () => {
    const paid = await h.paidBooking({ totalMinor: 37000 })
    const noteId = await h.refund(paid, { target: 'credit', tender: null, reason: 'closure', amountMinor: 37000 })
    const receipt = await h.receiptOf(paid.paymentId)
    await h.render.run(JIH)
    const before = await h.onJih((tx) => tx.billingDocument.findFirstOrThrow({ where: { centreId: JIH, id: noteId } }))
    expect(before.originalDocumentId).toBe(receipt.id)

    const snapshotId = await exportCentre()
    // After the snapshot: a later payment, and its printed number.
    const later = await h.paidBooking({ totalMinor: 12000 })
    await h.render.run(JIH)
    const after = await seriesOf('receipt')
    await setStatus('suspended')
    const result = await restore(snapshotId)
    await setStatus('active')
    expect(result.status).toBe('completed')

    const restored = await h.onJih((tx) =>
      tx.billingDocument.findFirstOrThrow({ where: { centreId: JIH, id: noteId } }),
    )
    expect(restored.originalDocumentId).toBe(receipt.id)
    expect(restored.number).toBe(before.number)
    expect(restored.snapshot).toEqual(before.snapshot)
    // The later payment is gone, as the dialog's caption says...
    expect(await h.documentsOf(later.paymentId)).toEqual([])
    // ...and its printed number can never be issued a second time.
    expect(await seriesOf('receipt')).toEqual(after)
    const stored = h.app.get(DocumentBytes, { strict: false })
    expect(pdfText(await stored.read(`${JIH}/${noteId}.pdf`))).toContain(before.number)
    const ledger = await h.onJih((tx) =>
      tx.ledgerEntry.aggregate({ where: { centreId: JIH }, _sum: { amountMinor: true } }),
    )
    expect(Number(ledger._sum.amountMinor ?? 0n)).toBe(0)
  })

  it('a series that moved to a later year keeps its year; one the snapshot is ahead of keeps the snapshot', async () => {
    await h.onJih((tx) =>
      tx.numberSeries.updateMany({ where: { centreId: JIH, kind: 'credit_note' }, data: { nextNumber: 500 } }),
    )
    const snapshotId = await exportCentre()
    const { year } = await seriesOf('credit_note')
    await h.onJih(async (tx) => {
      await tx.$executeRaw`ALTER TABLE billing_number_series DISABLE TRIGGER number_series_only_up`
      await tx.numberSeries.updateMany({
        where: { centreId: JIH, kind: 'credit_note' },
        data: { year: year + 1, nextNumber: 3 },
      })
      await tx.numberSeries.updateMany({ where: { centreId: JIH, kind: 'receipt' }, data: { nextNumber: 1 } })
      await tx.$executeRaw`ALTER TABLE billing_number_series ENABLE TRIGGER number_series_only_up`
    })
    await setStatus('suspended')
    const result = await restore(snapshotId)
    await setStatus('active')
    expect(result.status).toBe('completed')
    expect(await seriesOf('credit_note')).toEqual({ year: year + 1, nextNumber: 3 })
    expect((await seriesOf('receipt')).nextNumber).toBeGreaterThan(1)
  })

  it('refuses before anything changes when a merchant secret is sealed under a key not in the keyring (§7.7)', async () => {
    await h.onJih((tx) =>
      tx.paymentGatewayAccount.create({
        data: {
          centreId: JIH,
          provider: 'comgate',
          merchantId: 'old-merchant',
          secretCiphertext: Buffer.from('sealed'),
          keyRef: 'retired-key',
          testMode: true,
          archivedAt: new Date(),
        },
      }),
    )
    const snapshotId = await exportCentre()
    const snapshots = await h.db.centreSnapshot.count({ where: { centreId: JIH } })
    await setStatus('suspended')
    const result = await restore(snapshotId)
    await setStatus('active')
    expect(result).toMatchObject({ status: 'failed', failureCode: 'PAYMENT_KEY_MISSING' })
    // Before the pre-restore snapshot: nothing happened.
    expect(await h.db.centreSnapshot.count({ where: { centreId: JIH } })).toBe(snapshots)
  })
})
