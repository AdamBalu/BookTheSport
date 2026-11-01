import { ApiProperty } from '@nestjs/swagger'

/** An issued document as staff and its customer read it. In `common` because the booking panel lists them too. */
export class BillingDocumentDto {
  @ApiProperty({ format: 'uuid' })
  id: string

  @ApiProperty()
  number: string

  @ApiProperty({ enum: ['receipt', 'invoice', 'credit_note'], enumName: 'BillingDocumentKind' })
  kind: 'receipt' | 'invoice' | 'credit_note'

  @ApiProperty()
  issuedAt: Date

  @ApiProperty({ type: 'integer' })
  totalMinor: number

  @ApiProperty()
  currency: string

  @ApiProperty()
  testMode: boolean

  /**
   * A PDF can be had: a download renders one not yet rendered, there and then. False only once retention has removed the
   * file (payments design §2.13): the number stays, with nothing to download.
   */
  @ApiProperty()
  ready: boolean
}

/** Rendered with its file, or not rendered yet; a rendered one with no file is past its retention. */
export const billingDocumentToDto = (document: {
  id: string
  number: string
  kind: BillingDocumentDto['kind']
  issuedAt: Date
  totalMinor: number
  currency: string
  testMode: boolean
  renderedAt: Date | null
  documentId: string | null
}): BillingDocumentDto => ({
  id: document.id,
  number: document.number,
  kind: document.kind,
  issuedAt: document.issuedAt,
  totalMinor: document.totalMinor,
  currency: document.currency,
  testMode: document.testMode,
  ready: document.renderedAt === null || document.documentId !== null,
})
