import { retentionUntil } from '../../sales/billing/retention'
import { TenantTx } from '../db/import-db.service'
import { ImportStep, StepContext } from './step.types'
import {
  addCounts,
  cell,
  inChunk,
  insertRefs,
  instantCell,
  intCell,
  resolvedTarget,
  STAGING,
  verifyByRefs,
} from './step-sql'

const FILE = 'billing_documents'
const ENTITY = 'billing_document'
const PROFILE = resolvedTarget('customer_profile', 'customer_id', '$4')
const HAS_PDF = `${cell('_pdf_store_id')} IS NOT NULL`
const STORAGE_KEY = `r.centre_id::text || '/' || r.target_id::text || '.pdf'`

/** The country the centre issues in. Company details may not have come yet on a centre that only keeps old documents. */
const issuerOf = async (tx: TenantTx, ctx: StepContext): Promise<{ country: 'CZ' | 'SK'; timezone: string }> => {
  const [row] = await tx.$queryRawUnsafe<{ country: 'CZ' | 'SK' | null; timezone: string }[]>(
    `SELECT co.country::text AS country, c.timezone FROM centre c
     LEFT JOIN centre_company co ON co.centre_id = c.id WHERE c.id = $1::uuid`,
    ctx.centreId,
  )
  if (!row) throw new Error('A batch names a centre that is not there.')
  return { country: row.country ?? (ctx.currency === 'EUR' ? 'SK' : 'CZ'), timezone: row.timezone }
}

/**
 * Design §3.3 stage F, §7.5: a legal document, kept as the old system issued it. Its source number, no series and no order
 * (ERD), no snapshot to render from, so it is `rendered_at` from the start and the worker never picks it up: its PDF is the
 * source's or there is none. Its retention is the native rule from its own date (payments design §2.13). A file naming a
 * customer is that person's data; one naming nobody is internal, as a native receipt is.
 */
export const billingDocumentsStep: ImportStep = {
  entityType: ENTITY,
  file: FILE,
  filesOf: async (tx, ctx, from, to) => {
    const rows = await tx.$queryRawUnsafe<{ store_id: string; storage_key: string; sha256: string }[]>(
      `SELECT ${cell('_pdf_store_id')} AS store_id, ${STORAGE_KEY} AS storage_key, ${cell('_pdf_sha256')} AS sha256
       FROM ${STAGING} r
       WHERE ${inChunk(FILE, ['create'])} AND ${HAS_PDF}`,
      ctx.batchId,
      from,
      to,
    )
    return rows.map(({ store_id: storeId, storage_key: storageKey, sha256 }) => ({ storeId, storageKey, sha256 }))
  },
  commit: async (tx, ctx, from, to) => {
    const { country, timezone } = await issuerOf(tx, ctx)
    const rows = await tx.$queryRawUnsafe<{ seq: number; issued_at: string }[]>(
      `SELECT r.seq, ${cell('issued_at')} AS issued_at FROM ${STAGING} r WHERE ${inChunk(FILE, ['create'])}`,
      ctx.batchId,
      from,
      to,
    )
    const seqs = rows.map(({ seq }) => seq)
    const retain = rows.map(({ issued_at: issuedAt }) =>
      retentionUntil(country, new Date(issuedAt), timezone).toISOString(),
    )
    const retained = `JOIN unnest($5::int[], $6::text[]) AS k(seq, retain) ON k.seq = r.seq`
    const files = await tx.$executeRawUnsafe(
      `INSERT INTO document (id, centre_id, subject_profile_id, kind, sensitivity, storage_key, retain_until, content_type,
                             byte_size, sha256, updated_at)
       SELECT r.target_id, r.centre_id, ${PROFILE}, (${cell('kind')} || '_pdf')::document_kind,
              CASE WHEN ${PROFILE} IS NULL THEN 'internal' ELSE 'personal' END::document_sensitivity,
              ${STORAGE_KEY}, k.retain::date, 'application/pdf', ${intCell('_pdf_bytes')}, ${cell('_pdf_sha256')}, now()
       FROM ${STAGING} r ${retained}
       WHERE ${inChunk(FILE, ['create'])} AND ${HAS_PDF}`,
      ctx.batchId,
      from,
      to,
      ctx.sourceId,
      seqs,
      retain,
    )
    const documents = await tx.$executeRawUnsafe(
      `INSERT INTO billing_document (id, centre_id, subject_profile_id, document_id, number, kind, total_minor, currency,
                                     vat_breakdown, language, retain_until, issued_at, rendered_at, updated_at)
       SELECT r.target_id, r.centre_id, ${PROFILE}, CASE WHEN ${HAS_PDF} THEN r.target_id END, ${cell('number')},
              (${cell('kind')})::billing_document_kind, ${intCell('total')}, coalesce(${cell('currency')}, $7)::currency,
              '[]'::jsonb, $8::language, k.retain::date, ${instantCell('issued_at')}, now(), now()
       FROM ${STAGING} r ${retained}
       WHERE ${inChunk(FILE, ['create'])}`,
      ctx.batchId,
      from,
      to,
      ctx.sourceId,
      seqs,
      retain,
      ctx.currency,
      ctx.defaultLanguage,
    )
    return addCounts({ inserted: files + documents, refs: await insertRefs(tx, ctx, FILE, ENTITY, from, to) })
  },
  verify: verifyByRefs(FILE, ENTITY, 'billing_document'),
}
