import { Injectable } from '@nestjs/common'

import {
  BillingDocumentKind,
  DocumentKind,
  DocumentSensitivity,
  NotificationKind,
  Prisma,
  Tender,
} from '../../../generated/prisma'
import { centreLogoPng } from '../../documents/centre-logo'
import { DocumentService } from '../../documents/document.service'
import { DocumentBytes } from '../../documents/document-bytes.service'
import { CustomLogger } from '../../logging/logger.service'
import { outboxRow } from '../../notifications/outbox'
import type { BillingSnapshot, InvoiceBuyer } from '../../sales/billing/billing.service'
import { TenantDb } from '../../tenancy/tenant-db.service'
import { receiptMailWanted, soleOnProductOrder } from '../mail/payment-mail.source'
import { renderBillingPdf } from './billing-pdf'

/** Payments design §5.5: at most this many documents per centre per run. */
const RENDER_BATCH = 100

const FILE_KIND: Readonly<Record<BillingDocumentKind, DocumentKind>> = {
  [BillingDocumentKind.receipt]: DocumentKind.receipt_pdf,
  [BillingDocumentKind.invoice]: DocumentKind.invoice_pdf,
  [BillingDocumentKind.credit_note]: DocumentKind.credit_note_pdf,
}

const RENDERING_SELECT = {
  id: true,
  kind: true,
  number: true,
  totalMinor: true,
  currency: true,
  language: true,
  testMode: true,
  issuedAt: true,
  buyer: true,
  snapshot: true,
  subjectProfileId: true,
  retainUntil: true,
  paymentId: true,
  refundId: true,
} satisfies Prisma.BillingDocumentSelect

type Rendering = Prisma.BillingDocumentGetPayload<{ select: typeof RENDERING_SELECT }>

/**
 * Payments design §2.13, §5.5 step 3: renders outside any transaction, stores the PDF, links its `Document` and only then
 * writes the outbox row, so a mail always has its PDF and a failed render retries with no money fact lost. One document
 * that fails is logged and comes back next run; it never holds back the others. A document with a buyer is personal
 * data, with its subject and retention; a receipt names nobody, so its PDF is internal and is never swept. A download
 * asks for one document through `renderNow`, the same path: the same file, the same claim, the same mail row.
 */
@Injectable()
export class BillingDocumentsRenderStep {
  /** One render per document in this process: a double click, or two tabs, wait for the same one. */
  private readonly rendering = new Map<string, Promise<void>>()

  constructor(
    private readonly tenantDb: TenantDb,
    private readonly documents: DocumentService,
    private readonly bytes: DocumentBytes,
    private readonly logger: CustomLogger,
  ) {}

  /** Answers how many documents could not be rendered. */
  async run(centreId: string, now: Date = new Date()): Promise<number> {
    const rows = await this.tenantDb.run(centreId, (tx) =>
      tx.billingDocument.findMany({
        where: { renderedAt: null },
        select: RENDERING_SELECT,
        orderBy: [{ issuedAt: 'asc' }, { id: 'asc' }],
        take: RENDER_BATCH,
      }),
    )
    let failed = 0
    for (const row of rows) {
      try {
        await this.renderOne(centreId, row, now)
      } catch (err: unknown) {
        failed += 1
        this.logger.error({
          message: 'A billing document could not be rendered',
          code: 'BILLING_DOCUMENT_RENDER_FAILED',
          centreId,
          billingDocumentId: row.id,
          reason: err instanceof Error ? err.name : 'unknown',
        })
      }
    }
    return failed
  }

  /** A document somebody asks for now. Rejects when it cannot be rendered; nothing is left half done, the worker retries. */
  renderNow(centreId: string, id: string, now: Date = new Date()): Promise<void> {
    const running = this.rendering.get(id)
    if (running) return running
    const render = this.readAndRender(centreId, id, now).finally(() => {
      this.rendering.delete(id)
    })
    this.rendering.set(id, render)
    return render
  }

  private async readAndRender(centreId: string, id: string, now: Date): Promise<void> {
    const row = await this.tenantDb.run(centreId, (tx) =>
      tx.billingDocument.findFirst({ where: { id, renderedAt: null }, select: RENDERING_SELECT }),
    )
    if (row) await this.renderOne(centreId, row, now)
  }

  private async renderOne(centreId: string, row: Rendering, now: Date): Promise<void> {
    const snapshot = row.snapshot as unknown as BillingSnapshot
    const pdf = await renderBillingPdf(
      {
        kind: row.kind,
        number: row.number,
        totalMinor: row.totalMinor,
        currency: row.currency,
        language: row.language,
        testMode: row.testMode,
        issuedAt: row.issuedAt,
        buyer: row.buyer as unknown as InvoiceBuyer | null,
        snapshot,
      },
      await centreLogoPng(
        { tenantDb: this.tenantDb, bytes: this.bytes, logger: this.logger },
        centreId,
        snapshot.look.logoDocumentId,
      ),
    )
    // Whoever finished while this one rendered keeps their file: the bytes under a stored row's key are not rewritten.
    const open = await this.tenantDb.run(centreId, (tx) =>
      tx.billingDocument.count({ where: { id: row.id, renderedAt: null } }),
    )
    if (open === 0) return
    const hasBuyer = row.buyer !== null
    await this.documents.storePdf(
      {
        centreId,
        id: row.id,
        kind: FILE_KIND[row.kind],
        sensitivity: hasBuyer ? DocumentSensitivity.personal : DocumentSensitivity.internal,
        subjectProfileId: hasBuyer ? row.subjectProfileId : null,
        retainUntil: row.retainUntil,
        bytes: pdf,
      },
      async (tx) => {
        const linked = await tx.billingDocument.updateMany({
          where: { id: row.id, renderedAt: null },
          data: { documentId: row.id, renderedAt: now },
        })
        // Another run got here first: its row stands, and the outbox row is already written.
        if (linked.count === 0) return
        const mail = await this.mailOf(tx, row)
        if (mail === null) return
        await tx.notificationOutbox.createMany({
          data: [
            outboxRow({
              centreId,
              recipientProfileId: mail.recipientProfileId,
              language: row.language,
              kind: mail.kind,
              dedupeIds: [row.id],
              payload: { billingDocumentId: row.id },
              sendAfter: now,
            }),
          ],
          skipDuplicates: true,
        })
      },
    )
  }

  /** A receipt mails the payer, unless `receiptMailWanted` says not; a credit note the refund's customer; an invoice nobody. */
  private async mailOf(
    tx: Parameters<Parameters<TenantDb['run']>[1]>[0],
    row: Pick<Rendering, 'kind' | 'paymentId' | 'refundId'>,
  ): Promise<{ recipientProfileId: string; kind: NotificationKind } | null> {
    if (row.kind === BillingDocumentKind.receipt && row.paymentId !== null) {
      const payment = await tx.payment.findUniqueOrThrow({
        where: { id: row.paymentId },
        select: {
          customerProfileId: true,
          tender: true,
          testCreditVoidedAt: true,
          refunds: { select: { reason: true } },
        },
      })
      const wanted = receiptMailWanted({
        ...payment,
        soleOnProductOrder: payment.tender === Tender.credit && (await soleOnProductOrder(tx, row.paymentId)),
      })
      return wanted ? { recipientProfileId: payment.customerProfileId, kind: NotificationKind.payment_receipt } : null
    }
    if (row.kind === BillingDocumentKind.credit_note && row.refundId !== null) {
      const refund = await tx.refund.findUniqueOrThrow({
        where: { id: row.refundId },
        select: { order: { select: { customerProfileId: true } } },
      })
      return { recipientProfileId: refund.order.customerProfileId, kind: NotificationKind.refund_issued }
    }
    return null
  }
}
