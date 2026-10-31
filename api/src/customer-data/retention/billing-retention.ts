import { Prisma } from '../../../generated/prisma'
import { fromLocalDate } from '../../catalogue/availability/local-time'
import { TenantTx } from '../personal-data.port'

/**
 * The last retained day a billing document may have and still give up its PDF and buyer: the day before `candidate` at
 * most, and never ahead of the database's date, which is what `billing_document_immutable` compares with.
 */
export async function retentionCutoff(tx: TenantTx, candidate: Date): Promise<Date> {
  const [row] = await tx.$queryRaw<{ today: string }[]>`SELECT current_date::text AS today`
  const databaseToday = fromLocalDate(row?.today ?? '')
  return candidate < databaseToday ? candidate : databaseToday
}

/**
 * Payments design §2.13: a document past its retention keeps its number and amounts and loses its buyer and its PDF. The
 * link goes first, or the `Document` could not be deleted. Answers nothing: the caller deletes the rows it selected.
 */
export async function clearExpiredBillingLinks(
  tx: TenantTx,
  where: Prisma.BillingDocumentWhereInput,
  candidate: Date,
): Promise<void> {
  await tx.billingDocument.updateMany({
    where: {
      ...where,
      documentId: where.documentId ?? { not: null },
      retainUntil: { lt: await retentionCutoff(tx, candidate) },
    },
    data: { buyer: Prisma.DbNull, documentId: null },
  })
}
