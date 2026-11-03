import { Injectable } from '@nestjs/common'
import { randomUUID } from 'node:crypto'

import { DocumentKind, DocumentSensitivity } from '../../../generated/prisma'
import { toLocalDate } from '../../catalogue/availability/local-time'
import { AppConfigService } from '../../config/app-config.service'
import { centreLogoPng } from '../../documents/centre-logo'
import { DocumentService } from '../../documents/document.service'
import { DocumentBytes } from '../../documents/document-bytes.service'
import { CustomLogger } from '../../logging/logger.service'
import { TenantDb } from '../../tenancy/tenant-db.service'
import { generateVoucherCode, voucherCodeHash, voucherCodeLast4 } from './voucher-code'
import { renderVoucherPdf } from './voucher-pdf'

/** Another run prepared this voucher while this one rendered: rolls back this run's Document row. */
class LostToAnotherRun extends Error {}

/**
 * A voucher's code is born with its PDF (passes design §2.4): it exists in memory for one call, then only in the file,
 * and the row keeps the hash and the last 4. Everything slow is outside any transaction. Each attempt has its own file,
 * so a crash leaves a file holding a code that was never valid, and of two runs in parallel the loser cannot overwrite
 * the winner's PDF with a code that does not work.
 */
@Injectable()
export class VoucherIssuer {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly documents: DocumentService,
    private readonly bytes: DocumentBytes,
    private readonly logger: CustomLogger,
    private readonly config: AppConfigService,
  ) {}

  /** Answers whether this call prepared it: a voucher already prepared or voided, or a lost race, is not an error. */
  async prepare(centreId: string, voucherId: string, now: Date = new Date()): Promise<boolean> {
    const facts = await this.factsOf(centreId, voucherId)
    if (facts === null) return false
    const logo = await centreLogoPng(
      { tenantDb: this.tenantDb, bytes: this.bytes, logger: this.logger },
      centreId,
      facts.logoDocumentId,
    )
    const code = generateVoucherCode()
    const pdf = await renderVoucherPdf({ ...facts.pdf, code, issuedAt: now }, logo)
    const documentId = randomUUID()
    try {
      await this.documents.storePdf(
        {
          centreId,
          id: documentId,
          kind: DocumentKind.voucher_pdf,
          // Passes design §9.1: it names nobody, and a bearer's value must not vanish with the buyer's account.
          sensitivity: DocumentSensitivity.internal,
          subjectProfileId: null,
          retainUntil: null,
          bytes: pdf,
        },
        async (tx) => {
          const set = await tx.giftVoucher.updateMany({
            where: { id: voucherId, codeHash: null, voidedAt: null },
            data: {
              codeHash: voucherCodeHash(code, this.config.voucherCodePepper),
              codeLast4: voucherCodeLast4(code),
              documentId,
            },
          })
          if (set.count === 0) throw new LostToAnotherRun()
        },
      )
    } catch (err: unknown) {
      if (!(err instanceof LostToAnotherRun)) throw err
      await this.documents.removeFiles([`${centreId}/${documentId}.pdf`])
      return false
    }
    return true
  }

  /** What the page prints, or null when there is nothing to do. The buyer's profile gives only the language. */
  private factsOf(centreId: string, voucherId: string) {
    return this.tenantDb.run(centreId, async (tx) => {
      const voucher = await tx.giftVoucher.findFirst({
        where: { id: voucherId, codeHash: null, voidedAt: null },
        select: {
          faceValueMinor: true,
          currency: true,
          validUntil: true,
          purchaser: { select: { language: true } },
          orderLine: { select: { orderId: true } },
        },
      })
      if (!voucher) return null
      const centre = await tx.centre.findUniqueOrThrow({
        where: { id: centreId },
        select: {
          name: true,
          defaultLanguage: true,
          site: {
            select: {
              accentColor: true,
              fontPairKey: true,
              logoDocumentId: true,
              contactPhoneE164: true,
              contactEmail: true,
            },
          },
        },
      })
      const orderId = voucher.orderLine?.orderId ?? null
      const testPayment =
        orderId === null
          ? null
          : await tx.payment.findFirst({
              where: { testMode: true, OR: [{ heldOrderId: orderId }, { parts: { some: { orderId } } }] },
              select: { id: true },
            })
      return {
        logoDocumentId: centre.site?.logoDocumentId ?? null,
        pdf: {
          valueMinor: voucher.faceValueMinor,
          currency: voucher.currency,
          validUntil: voucher.validUntil === null ? null : toLocalDate(voucher.validUntil),
          language: voucher.purchaser?.language ?? centre.defaultLanguage,
          testMode: testPayment !== null,
          look: {
            centreName: centre.name,
            accentColor: centre.site?.accentColor ?? null,
            fontPairKey: centre.site?.fontPairKey ?? null,
            phone: centre.site?.contactPhoneE164 ?? null,
            email: centre.site?.contactEmail ?? null,
          },
        },
      }
    })
  }
}
