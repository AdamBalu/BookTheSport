import { createHash } from 'node:crypto'

import { Prisma } from '../../../generated/prisma'

/** Anything that runs a tagged raw query: a `PlatformDb` step, or the owner client in the tenancy invariants spec. */
interface CatalogReader {
  $queryRaw<T = unknown>(query: TemplateStringsArray | Prisma.Sql, ...values: unknown[]): Prisma.PrismaPromise<T>
}

/** The platform-level tables a snapshot carries besides the tenant tables: the centre row and referenced accounts. */
export const CENTRE_TABLE = 'centre'
export const ACCOUNT_TABLE = 'identity_user_account'
/** The audit column that holds an actor's UserAccount id as text (NFR-11); remapped on restore like an FK. */
const UPDATED_BY = 'updated_by'
/** Exported as JSON strings, so JS never rounds them (jsonb_populate_record reads them back from text). */
const TEXT_EXPORTED_TYPES = new Set(['int8', 'numeric'])
/** A catalog name that is safe to double-quote into SQL; the catalog never yields anything else today. */
const PLAIN_IDENTIFIER = /^[a-z_][a-z0-9_]*$/

export interface CatalogColumn {
  name: string
  /** `format_type`, e.g. `timestamp(3) without time zone`: what the schema fingerprint hashes. */
  type: string
  /** Read as text on export (bigint, numeric). */
  asText: boolean
}

export interface ForeignKey {
  columns: string[]
  referencedTable: string
  referencedColumns: string[]
}

export interface TenantTable {
  name: string
  /** Insertable columns in `attnum` order: generated columns and a sequence-backed key are left out. */
  columns: CatalogColumn[]
  /** A sequence-backed primary key: omitted on insert, so a restore re-keys it (invariant 2: nothing references it). */
  sequenceKey: string | null
  /** `bts_platform` may not DELETE it (`audit_log_entry`, `audit_personal_data_access`): a restore keeps its rows. */
  appendOnly: boolean
  /** Columns holding a UserAccount id: single-column FKs to `identity_user_account` plus `updated_by`. */
  accountColumns: string[]
  /** FKs into the same table, nulled before a delete and row-sorted before an insert. */
  selfReferences: ForeignKey[]
}

export interface Catalog {
  /** Topologically sorted: a table comes after every tenant table it references. */
  tables: TenantTable[]
  /** The `centre` row's columns (it has no sequence key). */
  centreColumns: CatalogColumn[]
  schemaFingerprint: string
}

interface ColumnRow {
  table_name: string
  column_name: string
  type: string
  base_type: string
  generated: boolean
  sequence_key: boolean
}

interface ForeignKeyRow {
  table_name: string
  referenced_table: string
  columns: string[]
  referenced_columns: string[]
}

/** Double-quotes a catalog identifier; refuses anything that is not a plain lower-case name. */
export function ident(name: string): string {
  if (!PLAIN_IDENTIFIER.test(name))
    throw new Error(`The catalog name ${JSON.stringify(name)} is not a plain identifier.`)
  return `"${name}"`
}

/**
 * The exporter's tenant table set (design §6): every public table with FORCE row level security. Read from the catalog,
 * never from a list, so a future tenant table is covered without editing the exporter (invariant 4 calls this).
 */
export async function tenantTableNames(db: CatalogReader): Promise<{ name: string; appendOnly: boolean }[]> {
  const rows = await db.$queryRaw<{ name: string; append_only: boolean }[]>`
    SELECT c.relname::text AS name, NOT has_table_privilege('bts_platform', c.oid, 'DELETE') AS append_only
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND c.relforcerowsecurity
    ORDER BY c.relname`
  return rows.map((r) => ({ name: r.name, appendOnly: r.append_only }))
}

/** Kahn's algorithm, ties broken by name: deterministic, and a cycle between two tables fails loudly. */
function sortTopologically(names: string[], dependsOn: Map<string, Set<string>>): string[] {
  const sorted: string[] = []
  const pending = new Set(names)
  while (pending.size > 0) {
    const ready = [...pending].filter((name) => [...(dependsOn.get(name) ?? [])].every((dep) => !pending.has(dep)))
    if (ready.length === 0) throw new Error(`The tenant tables ${[...pending].join(', ')} reference each other.`)
    const next = ready.sort()[0]
    if (next === undefined) break
    sorted.push(next)
    pending.delete(next)
  }
  return sorted
}

/** The tenant tables, the centre row and the account mirror, as the snapshot export and restore read them. */
export async function readCatalog(db: CatalogReader): Promise<Catalog> {
  const tenant = await tenantTableNames(db)
  const names = tenant.map((t) => t.name)
  const all = [...names, CENTRE_TABLE, ACCOUNT_TABLE]
  const columns = await db.$queryRaw<ColumnRow[]>`
    SELECT c.relname::text AS table_name, a.attname::text AS column_name,
      format_type(a.atttypid, a.atttypmod) AS type, t.typname::text AS base_type, a.attgenerated <> '' AS generated,
      (a.attidentity <> '' OR coalesce(pg_get_expr(d.adbin, d.adrelid), '') LIKE 'nextval(%')
        AND EXISTS (SELECT 1 FROM pg_index i WHERE i.indrelid = c.oid AND i.indisprimary AND a.attnum = ANY(i.indkey))
        AS sequence_key
    FROM pg_attribute a
    JOIN pg_class c ON c.oid = a.attrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_type t ON t.oid = a.atttypid
    LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
    WHERE n.nspname = 'public' AND c.relname = ANY(${all}) AND a.attnum > 0 AND NOT a.attisdropped
    ORDER BY c.relname, a.attnum`
  const foreignKeys = await db.$queryRaw<ForeignKeyRow[]>`
    SELECT src.relname::text AS table_name, dst.relname::text AS referenced_table,
      ARRAY(SELECT a.attname::text FROM unnest(con.conkey) WITH ORDINALITY AS k(att, i)
            JOIN pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = k.att ORDER BY k.i) AS columns,
      ARRAY(SELECT a.attname::text FROM unnest(con.confkey) WITH ORDINALITY AS k(att, i)
            JOIN pg_attribute a ON a.attrelid = con.confrelid AND a.attnum = k.att ORDER BY k.i) AS referenced_columns
    FROM pg_constraint con
    JOIN pg_class src ON src.oid = con.conrelid
    JOIN pg_class dst ON dst.oid = con.confrelid
    WHERE con.contype = 'f' AND src.relname = ANY(${names})
    ORDER BY table_name, con.conname`

  const columnsOf = (table: string) => columns.filter((c) => c.table_name === table)
  const toColumn = (c: ColumnRow): CatalogColumn => ({
    name: c.column_name,
    type: c.type,
    asText: TEXT_EXPORTED_TYPES.has(c.base_type),
  })
  const dependsOn = new Map<string, Set<string>>()
  const byName = new Map<string, TenantTable>()
  for (const { name, appendOnly } of tenant) {
    const own = columnsOf(name)
    const fks = foreignKeys.filter((fk) => fk.table_name === name)
    const sequenceKey = own.find((c) => c.sequence_key)?.column_name ?? null
    const accountFkColumns = fks
      .filter((fk) => fk.referenced_table === ACCOUNT_TABLE && fk.columns.length === 1)
      .flatMap((fk) => fk.columns)
    const hasUpdatedBy = own.some((c) => c.column_name === UPDATED_BY)
    byName.set(name, {
      name,
      columns: own.filter((c) => !c.generated && c.column_name !== sequenceKey).map(toColumn),
      sequenceKey,
      appendOnly,
      accountColumns: [...accountFkColumns, ...(hasUpdatedBy ? [UPDATED_BY] : [])],
      selfReferences: fks
        .filter((fk) => fk.referenced_table === name)
        .map((fk) => ({ columns: fk.columns, referencedTable: name, referencedColumns: fk.referenced_columns })),
    })
    dependsOn.set(name, new Set(fks.map((fk) => fk.referenced_table).filter((t) => t !== name && names.includes(t))))
  }
  const tables = sortTopologically(names, dependsOn).map((name) => {
    const table = byName.get(name)
    if (!table) throw new Error(`The tenant table ${name} vanished from the catalog.`)
    return table
  })
  return {
    tables,
    centreColumns: columnsOf(CENTRE_TABLE)
      .filter((c) => !c.generated)
      .map(toColumn),
    schemaFingerprint: fingerprint(columns),
  }
}

/** sha256 over `table.column:type`, sorted: equal iff the snapshot's tables have the same columns and types here. */
function fingerprint(columns: ColumnRow[]): string {
  const lines = columns.map((c) => `${c.table_name}.${c.column_name}:${c.type}`).sort()
  return createHash('sha256').update(lines.join('\n')).digest('hex')
}

/** `SELECT` list of an export: every column by name, bigint and numeric as text. */
export function exportSelectList(columns: CatalogColumn[]): string {
  return columns.map((c) => (c.asText ? `${ident(c.name)}::text AS ${ident(c.name)}` : ident(c.name))).join(', ')
}

/** The column list of an insert or update from `jsonb_populate_record(set)`. */
export function columnList(columns: CatalogColumn[]): string {
  return columns.map((c) => ident(c.name)).join(', ')
}
