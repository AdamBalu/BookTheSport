import { execFileSync } from 'node:child_process'

// Direct reads of the dev database for what no api exposes on purpose (XC-20: the platform sees no customer rows).
// psql runs inside the docker compose PostgreSQL container as bts_platform (BYPASSRLS), so forced row level security
// does not hide the rows. E2E_PG_CONTAINER overrides the container name.
const CONTAINER = process.env.E2E_PG_CONTAINER ?? 'bookthesport-postgres-1'
// E2E_PG_DATABASE: a throwaway database of the same stack (notifications specs), instead of the shared dev one.
const DATABASE = process.env.E2E_PG_DATABASE ?? 'bookthesport'

const psqlAs = (role: string, sql: string): string =>
  execFileSync(
    'docker',
    ['exec', '-i', CONTAINER, 'psql', '-U', role, '-d', DATABASE, '-tA', '-v', 'ON_ERROR_STOP=1', '-f', '-'],
    { input: sql, encoding: 'utf8' },
  ).trim()

export const psql = (sql: string): string => psqlAs('bts_platform', sql)

// The owner, for what the platform role may not write (a row's `created_at`, as a spec's clock).
export const psqlOwner = (sql: string): string => psqlAs('bookthesport', sql)

const literal = (value: string) => `'${value.replace(/'/g, "''")}'`

// Row count and an order-independent checksum of every row of one centre, per tenant table (every public table with
// a centre_id, except the platform_* job tables), plus the centre row itself. Equal output = untouched data.
export const centreFingerprint = (centreId: string): string =>
  psql(`
SELECT 'centre', count(*), md5(coalesce(string_agg(x::text, '|' ORDER BY x::text), '')) FROM centre x WHERE id = ${literal(centreId)};
SELECT format('SELECT %L, count(*), md5(coalesce(string_agg(x::text, %L ORDER BY x::text), %L)) FROM %I x WHERE centre_id = %L',
  c.table_name, '|', '', c.table_name, ${literal(centreId)})
FROM information_schema.columns c
WHERE c.table_schema = 'public' AND c.column_name = 'centre_id' AND c.table_name NOT LIKE 'platform\\_%'
ORDER BY c.table_name
\\gexec
`)
