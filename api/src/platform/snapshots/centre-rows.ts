import { PlatformTx } from '../db/platform-db.service'
import { Catalog, ident } from './catalog'

/** Columns a CHECK pairs with a self-reference, cleared with it before the delete: `customer_profile_merge`. */
const PAIRED_WITH_SELF_REFERENCE: Readonly<Record<string, readonly string[]>> = { customer_profile: ['merged_at'] }

/**
 * Every row of one centre in every tenant table, children first (the catalog's order reversed), as `bts_platform`:
 * restore pass 2 before it writes the archive back (design §2.8), and the trial purge (trial design §4.3). Self-references
 * are nulled first, so a table's own rows never block each other. The append-only tables (`appendOnly`, no DELETE for
 * `bts_platform`) are left alone: a restore keeps them, the purge empties them through its definer function. Guard
 * triggers let this through only under the caller's own setting (`app.platform_restore` or `app.trial_purge`).
 */
export async function deleteCentreRows(tx: PlatformTx, catalog: Catalog, centreId: string): Promise<void> {
  for (const table of [...catalog.tables].reverse()) {
    if (table.appendOnly) continue
    for (const fk of table.selfReferences) {
      const nulled = [...fk.columns.filter((c) => c !== 'centre_id'), ...(PAIRED_WITH_SELF_REFERENCE[table.name] ?? [])]
      await tx.$executeRawUnsafe(
        `UPDATE ${ident(table.name)} SET ${nulled.map((c) => `${ident(c)} = NULL`).join(', ')}
         WHERE centre_id = $1::uuid`,
        centreId,
      )
    }
    await tx.$executeRawUnsafe(`DELETE FROM ${ident(table.name)} WHERE centre_id = $1::uuid`, centreId)
  }
}
