import { TenantTx } from '../db/import-db.service'
import { FormatFile, NormalizedValue } from '../format/format.types'
import { CheckCode, CheckProblem, CheckSeverity } from './codes'

export const STAGING = 'import_staging."row"'
const HAS_BLOCKER = `r.problems @> '[{"severity":"blocker"}]'`
const HAS_SKIP = `r.problems @> '[{"severity":"skip"}]'`
const PAST_STATUSES = `('played', 'cancelled', 'no_show', 'on_hold')`
const CHUNK = 2_000

export interface BatchScope {
  batchId: string
  centreId: string
  sourceId: string
}

/** Blocks where the file must load, skips where it may not (design §3.3): the same rule `validateRow` applies. */
const severitySql = (file: FormatFile): string => {
  if (file.importClass === 'M') return `'blocker'`
  if (file.importClass === 'S') return `'skip'`
  return `CASE WHEN r.raw->>'status' IN ${PAST_STATUSES} THEN 'skip' ELSE 'blocker' END`
}

const inChunks = async <T>(items: readonly T[], write: (chunk: readonly T[]) => Promise<unknown>): Promise<void> => {
  for (let i = 0; i < items.length; i += CHUNK) await write(items.slice(i, i + CHUNK))
}

interface RowFinding {
  seq: number
  problem: CheckProblem
}

/** Adds to what a row has. One statement per chunk, with one line per row, because `UPDATE … FROM` applies only one match. */
export const addProblems = async (
  tx: TenantTx,
  batchId: string,
  entityType: string,
  findings: readonly RowFinding[],
): Promise<void> => {
  const bySeq = new Map<number, CheckProblem[]>()
  for (const { seq, problem } of findings) bySeq.set(seq, [...(bySeq.get(seq) ?? []), problem])
  const lines = [...bySeq].map(([seq, problems]) => ({ seq, problems }))
  await inChunks(lines, (chunk) =>
    tx.$executeRawUnsafe(
      `UPDATE ${STAGING} r SET problems = coalesce(r.problems, '[]'::jsonb) || x.problems
       FROM jsonb_to_recordset($1::jsonb) AS x(seq int, problems jsonb)
       WHERE r.batch_id = $2::uuid AND r.entity_type = $3 AND r.seq = x.seq`,
      JSON.stringify(chunk),
      batchId,
      entityType,
    ),
  )
}

interface RowPatch {
  seq: number
  normalized?: Record<string, NormalizedValue>
  plan?: string
}

const patchRows = async (
  tx: TenantTx,
  batchId: string,
  entityType: string,
  patches: readonly RowPatch[],
): Promise<void> => {
  await inChunks(patches, (chunk) =>
    tx.$executeRawUnsafe(
      `UPDATE ${STAGING} r SET normalized = coalesce(x.normalized, r.normalized), plan = coalesce(x.plan, r.plan)
       FROM jsonb_to_recordset($1::jsonb) AS x(seq int, normalized jsonb, plan text)
       WHERE r.batch_id = $2::uuid AND r.entity_type = $3 AND r.seq = x.seq`,
      JSON.stringify(chunk),
      batchId,
      entityType,
    ),
  )
}

/** A skip-severity problem and no blocker: the row does not load, and `--accept-skips` counts it. */
export const markSkips = (tx: TenantTx, batchId: string, file: FormatFile): Promise<number> =>
  tx.$executeRawUnsafe(
    `UPDATE ${STAGING} r SET plan = 'skip'
     WHERE r.batch_id = $1::uuid AND r.file = $2 AND r.plan IS NULL AND ${HAS_SKIP} AND NOT (${HAS_BLOCKER})`,
    batchId,
    file.file,
  )

/**
 * A row the centre's own staff have not saved. `updatedBy` alone can't say: `PlatformCentresService.create` stamps the default
 * settings and series with the platform admin who made the centre. Only someone with a staff row here can have chosen them.
 */
export const notSavedByStaff = (alias: string): string =>
  `NOT EXISTS (SELECT 1 FROM identity_staff_member m
               WHERE m.centre_id = ${alias}.centre_id AND m.user_account_id::text = ${alias}.updated_by)`

/**
 * A row's target, as a SQL expression over the staged row `r`: through this batch's staging, then a ref of this source, and
 * never a raw uuid from a file (design §4). `sourceParam` is the statement's parameter holding the source id.
 */
export const resolvedTarget = (entityType: string, column: string, sourceParam: string): string =>
  `coalesce(
     (SELECT t.target_id FROM ${STAGING} t
      WHERE t.batch_id = r.batch_id AND t.entity_type = '${entityType}' AND t.external_id = r.normalized->>'${column}'
        AND t.plan IN ('create', 'adopt', 'update', 'unchanged')
      ORDER BY t.seq LIMIT 1),
     (SELECT x.entity_id::uuid FROM import_external_ref x
      WHERE x.source_id = ${sourceParam}::uuid AND x.entity_type = '${entityType}'::import_entity_type
        AND x.external_id = r.normalized->>'${column}'))`

/**
 * G1: a row's target as a one-row relation with a column `<alias>.id`, to join a live table on. Under RLS a condition holding a
 * subquery isn't leakproof, so `b.id = ${resolvedTarget(...)}` read the centre's whole table once per row: 36 ms a row at
 * 500 000 bookings. `OFFSET 0` keeps the subquery from being folded back into that condition. Always exactly one row, so it
 * neither adds nor drops one.
 */
export const resolvedFrom = (alias: string, entityType: string, column: string, sourceParam: string): string =>
  `(SELECT ${resolvedTarget(entityType, column, sourceParam)} AS id OFFSET 0) ${alias}`

/** `resolvedFrom` beside the staged row `r` in a FROM list. */
export const resolvedJoin = (alias: string, entityType: string, column: string, sourceParam: string): string =>
  `LEFT JOIN LATERAL ${resolvedFrom(alias, entityType, column, sourceParam)} ON true`

/**
 * A file whose id may span rows (a court with two activities): every row of an id means one target, and one checksum, since
 * one ref holds one (design §5.3). A change in any row of the id then reads as a change of the id, in file order.
 */
export const unifyRepeatedIds = (tx: TenantTx, batchId: string, file: FormatFile): Promise<number> =>
  tx.$executeRawUnsafe(
    `UPDATE ${STAGING} r SET target_id = first.target_id, checksum = first.checksum
     FROM (SELECT external_id, (array_agg(target_id ORDER BY seq))[1] AS target_id,
                  encode(sha256(convert_to(string_agg(coalesce(checksum, ''), ',' ORDER BY seq), 'UTF8')), 'hex') AS checksum
           FROM ${STAGING}
           WHERE batch_id = $1::uuid AND file = $2 AND external_id IS NOT NULL GROUP BY external_id) first
     WHERE r.batch_id = $1::uuid AND r.file = $2 AND r.external_id = first.external_id`,
    batchId,
    file.file,
  )

/**
 * An id's rows travel together in a class S file: half a schedule or half a price list would read as the centre's real one.
 * Every row of an id with a skip becomes a skip, so the report lists what really stays behind.
 */
export const spreadSkips = async (tx: TenantTx, batchId: string, file: FormatFile): Promise<void> => {
  const rows = await tx.$queryRawUnsafe<{ seq: number }[]>(
    `SELECT r.seq FROM ${STAGING} r
     WHERE r.batch_id = $1::uuid AND r.file = $2 AND NOT coalesce(${HAS_SKIP}, false) AND r.external_id IN (
       SELECT external_id FROM ${STAGING} s
       WHERE s.batch_id = $1::uuid AND s.file = $2 AND s.problems @> '[{"severity":"skip"}]')`,
    batchId,
    file.file,
  )
  await addProblems(
    tx,
    batchId,
    file.entityType,
    rows.map(({ seq }) => ({ seq, problem: { code: 'CONFIG_INVALID', column: null, severity: 'skip' } })),
  )
}

/** Design §3.1: an id is the source's own and stable, so one on two rows of a file that doesn't allow it can't be told apart. */
export const findRepeatedIds = async (tx: TenantTx, batchId: string, file: FormatFile): Promise<void> => {
  const column = file.columns.some((candidate) => candidate.name === 'id') ? 'id' : (file.naturalKey?.[0] ?? null)
  const rows = await tx.$queryRawUnsafe<{ seq: number; severity: CheckSeverity }[]>(
    `SELECT r.seq, ${severitySql(file)} AS severity FROM ${STAGING} r
     WHERE r.batch_id = $1::uuid AND r.file = $2 AND r.external_id IS NOT NULL AND r.plan IS DISTINCT FROM 'tombstoned'
       AND r.external_id IN (SELECT external_id FROM ${STAGING} WHERE batch_id = $1::uuid AND file = $2 AND external_id IS NOT NULL
                             GROUP BY external_id HAVING count(*) > 1)`,
    batchId,
    file.file,
  )
  await addProblems(
    tx,
    batchId,
    file.entityType,
    rows.map(({ seq, severity }) => ({ seq, problem: { code: 'ID_REPEATED', column, severity } })),
  )
}

/** On a customer's raw row, as `check` left it: what a later check can no longer read from the e-mail, which is gone. */
export const ERASED_EMAIL_MARK = '_erased_email'
export const ERASED_EMAIL_NEW_ROW = 'new'
export const ERASED_EMAIL_LIVE_REF = 'live_ref'
/**
 * On a document's raw row, as an erasure since `stage` left it (`app_import_keep_erased_numbers`): its number and date, of nobody
 * any more. A check keeps the row out and the number in, which the closing stage still reads (design §7.6).
 */
export const ERASED_DOCUMENT_MARK = '_erased'
/** On a row's normalized values, for the length of one check: the row pass found this, and `settleErasedEmails` decides. */
export const ERASED_EMAIL_PENDING = '_erased_email'

/** A row of these names something still to happen, or money that is open (design §6). */
const OPEN_MONEY = `(m.file IN ('debts', 'passes', 'memberships')
  OR (m.file = 'bookings' AND m.normalized->>'status' = 'upcoming')
  OR (m.file = 'credit_balances' AND coalesce((m.normalized->>'balance')::bigint, 1) <> 0))`

/**
 * Design §10.3, §6, review H2. A new id with only the e-mail of someone erased here may be that person, or may be someone who
 * shared a mailbox with them, and a keyed hash can't tell. So it stays out, as an erasure asks, and it says so by row. A row with
 * a future booking or open money can't just stay out, because money is never dropped, and loading it unasked could bring an erased
 * person back: it blocks, and a person who can see the old system decides.
 */
export const settleErasedEmails = async (tx: TenantTx, batchId: string): Promise<void> => {
  const rows = await tx.$queryRawUnsafe<{ seq: number; open: boolean }[]>(
    `SELECT c.seq, EXISTS (SELECT 1 FROM ${STAGING} m
                           WHERE m.batch_id = c.batch_id AND m.subject_id = btrim(c.external_id) AND ${OPEN_MONEY}) AS open
     FROM ${STAGING} c
     WHERE c.batch_id = $1::uuid AND c.file = 'customers' AND c.plan = 'tombstoned'
       AND c.normalized->>'${ERASED_EMAIL_PENDING}' = 'true'`,
    batchId,
  )
  const problem = (open: boolean): CheckProblem =>
    open
      ? { code: 'ERASED_EMAIL_OPEN_MONEY', column: 'email', severity: 'blocker' }
      : { code: 'ERASED_EMAIL_NOT_MOVED', column: 'email', severity: 'warning' }
  await addProblems(
    tx,
    batchId,
    'customer_profile',
    rows.map(({ seq, open }) => ({ seq, problem: problem(open) })),
  )
  await tx.$executeRawUnsafe(
    `UPDATE ${STAGING} SET plan = NULL, normalized = '{}'::jsonb
     WHERE batch_id = $1::uuid AND file = 'customers' AND seq = ANY($2::int[])`,
    batchId,
    rows.filter(({ open }) => open).map(({ seq }) => seq),
  )
  await tx.$executeRawUnsafe(
    `UPDATE ${STAGING} SET raw = $3::jsonb, normalized = '{}'::jsonb
     WHERE batch_id = $1::uuid AND file = 'customers' AND seq = ANY($2::int[])`,
    batchId,
    rows.filter(({ open }) => !open).map(({ seq }) => seq),
    JSON.stringify({ [ERASED_EMAIL_MARK]: ERASED_EMAIL_NEW_ROW }),
  )
}

/**
 * G1: a new batch's id, and the plans it just got, aren't in the statistics, and the cross-row statements then plan nested loops
 * over the whole table. Its own transaction, short: it holds a lock another centre's ANALYZE waits on. Through the owner's
 * function, since `bts_import` has no MAINTAIN: that would also let it VACUUM FULL the table every centre shares.
 */
export const analyzeStaging = (tx: TenantTx): Promise<number> =>
  tx.$executeRawUnsafe(`SELECT app_import_analyze_staging()`)

/** Design §10.3: everything of a person erased here stays out, without a line of its own. Their customer row says how many. */
export const followTombstones = (tx: TenantTx, batchId: string): Promise<number> =>
  tx.$executeRawUnsafe(
    `UPDATE ${STAGING} r SET plan = 'tombstoned', problems = NULL
     FROM ${STAGING} c
     WHERE c.batch_id = $1::uuid AND c.file = 'customers' AND c.plan = 'tombstoned'
       AND r.batch_id = $1::uuid AND r.file <> 'customers' AND r.raw->>'customer_id' = c.external_id`,
    batchId,
  )

/**
 * Design §10.3: what `stage` wrote of someone erased here doesn't wait for the purge. Left of a row naming them: the link, so the
 * next check finds it again, a balance, the one figure the report states (`credit_of_erased`), a debt's amount, or `verify`
 * couldn't reconcile the old system's own total, and a document's number with its date, which name nobody, and which the closing
 * stage needs so as not to issue that number again (design §7.6). The customer's own row is emptied in the row pass. The mark of
 * a document an erasure kept since `stage` stays too, or the next check would read that row as one to load.
 */
export const scrubErased = (tx: TenantTx, batchId: string): Promise<number> =>
  tx.$executeRawUnsafe(
    `UPDATE ${STAGING} r
     SET raw = jsonb_strip_nulls(jsonb_build_object('customer_id', r.raw->'customer_id', 'balance', r.raw->'balance', 'number', r.raw->'number',
                                                  'amount', CASE WHEN r.file = 'debts' THEN r.raw->'amount' END,
                                                  'issued_at', CASE WHEN r.file = 'billing_documents' THEN r.raw->'issued_at' END,
                                                  '${ERASED_DOCUMENT_MARK}', r.raw->'${ERASED_DOCUMENT_MARK}')),
         normalized = jsonb_strip_nulls(jsonb_build_object('balance', r.normalized->'balance', 'number', r.normalized->'number',
                                                           'amount', CASE WHEN r.file = 'debts' THEN r.normalized->'amount' END,
                                                           'issued_at', CASE WHEN r.file = 'billing_documents' THEN r.normalized->'issued_at' END)),
         checksum = NULL
     WHERE r.batch_id = $1::uuid AND r.file <> 'customers' AND r.plan = 'tombstoned'`,
    batchId,
  )

const unknownCode = (target: string): CheckCode => {
  if (target === 'customers') return 'CUSTOMER_UNKNOWN'
  return target === 'resources' ? 'RESOURCE_UNKNOWN' : 'REFERENCE_UNKNOWN'
}

/**
 * Design §4: a reference resolves through this batch's staging or a ref of this source, and never as a raw uuid, so a file
 * naming another centre's id finds nothing. A target that won't load counts as missing. `RESOURCE_UNKNOWN` always blocks.
 */
export const findUnknownReferences = async (
  tx: TenantTx,
  scope: BatchScope,
  file: FormatFile,
  column: string,
  target: FormatFile,
): Promise<void> => {
  const code = unknownCode(target.file)
  const rows = await tx.$queryRawUnsafe<{ seq: number; severity: CheckSeverity; value: string }[]>(
    `SELECT r.seq, ${code === 'RESOURCE_UNKNOWN' ? `'blocker'` : severitySql(file)} AS severity, r.normalized->>$3 AS value
     FROM ${STAGING} r
     WHERE r.batch_id = $1::uuid AND r.file = $2 AND r.normalized->>$3 IS NOT NULL AND r.plan IS DISTINCT FROM 'tombstoned'
       AND NOT EXISTS (SELECT 1 FROM ${STAGING} t
                       WHERE t.batch_id = $1::uuid AND t.entity_type = $4 AND t.external_id = r.normalized->>$3
                         AND t.plan IS DISTINCT FROM 'skip')
       AND NOT EXISTS (SELECT 1 FROM import_external_ref x
                       WHERE x.source_id = $5::uuid AND x.entity_type::text = $4 AND x.external_id = r.normalized->>$3)`,
    scope.batchId,
    file.file,
    column,
    target.entityType,
    scope.sourceId,
  )
  await addProblems(
    tx,
    scope.batchId,
    file.entityType,
    rows.map(({ seq, severity, value }) => ({ seq, problem: { code, column, severity, args: { id: value } } })),
  )
}

/** Design §10.2: a number twice in the file, unless both rows are one person. */
export const findRepeatedNumbers = async (tx: TenantTx, batchId: string): Promise<void> => {
  const rows = await tx.$queryRawUnsafe<{ seq: number }[]>(
    `SELECT r.seq FROM ${STAGING} r
     WHERE r.batch_id = $1::uuid AND r.file = 'customers' AND r.plan IS DISTINCT FROM 'tombstoned'
       AND r.normalized->>'customer_number' IN (
         SELECT normalized->>'customer_number' FROM ${STAGING}
         WHERE batch_id = $1::uuid AND file = 'customers' AND normalized->>'customer_number' IS NOT NULL
           AND plan IS DISTINCT FROM 'tombstoned'
         GROUP BY 1 HAVING count(DISTINCT coalesce(normalized->>'_duplicate_of', external_id)) > 1)`,
    batchId,
  )
  await addProblems(
    tx,
    batchId,
    'customer_profile',
    rows.map(({ seq }) => ({
      seq,
      problem: { code: 'CUSTOMER_NUMBER_REPEATED', column: 'customer_number', severity: 'blocker' },
    })),
  )
}

interface EmailRow {
  seq: number
  row_no: number
  external_id: string | null
  normalized: Record<string, NormalizedValue>
}

const COMBINING_MARKS = /\p{M}/gu
const SPACES = /\s+/g

/** Case and diacritics apart, so "Novák" and "NOVAK" are one name (design §10.1). */
const foldedName = (row: EmailRow): string =>
  [row.normalized.first_name, row.normalized.last_name]
    .filter((part) => typeof part === 'string')
    .join(' ')
    .normalize('NFD')
    .replace(COMBINING_MARKS, '')
    .replace(SPACES, ' ')
    .trim()
    .toLowerCase()

const samePerson = (a: EmailRow, b: EmailRow): boolean =>
  foldedName(a) === foldedName(b) &&
  (a.normalized.phone === undefined || b.normalized.phone === undefined || a.normalized.phone === b.normalized.phone)

const lastVisit = (row: EmailRow): number =>
  typeof row.normalized.last_visit_at === 'string' ? new Date(row.normalized.last_visit_at).getTime() : 0

/** Latest visit first; with no visit to tell them apart, the first row of the file. */
const latestFirst = (a: EmailRow, b: EmailRow): number => lastVisit(b) - lastVisit(a) || a.seq - b.seq

const peopleOf = (rows: readonly EmailRow[]): EmailRow[][] => {
  const people: EmailRow[][] = []
  for (const row of [...rows].sort(latestFirst)) {
    const person = people.find((candidate) => candidate[0] && samePerson(candidate[0], row))
    if (person) person.push(row)
    else people.push([row])
  }
  return people
}

/** Values of the latest row, gaps filled from the others (design §10.1). */
const mergedValues = (person: readonly EmailRow[]): Record<string, NormalizedValue> =>
  Object.assign({}, ...[...person].reverse().map((row) => row.normalized)) as Record<string, NormalizedValue>

/**
 * Design §10.1, §20 case 4: here, not at commit, because `customer_profile_email_live` allows one holder. One person twice is
 * one profile; different people sharing a mailbox keep one holder, the latest visitor, and the others load with no e-mail.
 */
export const groupEmails = async (tx: TenantTx, batchId: string): Promise<void> => {
  const rows = await tx.$queryRawUnsafe<(EmailRow & { email: string })[]>(
    `SELECT r.seq, r.row_no, r.external_id, r.normalized, r.normalized->>'email' AS email FROM ${STAGING} r
     WHERE r.batch_id = $1::uuid AND r.file = 'customers' AND r.plan IS DISTINCT FROM 'tombstoned'
       AND r.normalized->>'email' IN (
         SELECT normalized->>'email' FROM ${STAGING}
         WHERE batch_id = $1::uuid AND file = 'customers' AND normalized->>'email' IS NOT NULL
           AND plan IS DISTINCT FROM 'tombstoned'
         GROUP BY 1 HAVING count(*) > 1)`,
    batchId,
  )
  const groups = new Map<string, EmailRow[]>()
  for (const row of rows) groups.set(row.email, [...(groups.get(row.email) ?? []), row])
  const findings: RowFinding[] = []
  const patches: RowPatch[] = []
  for (const group of groups.values()) {
    const people = peopleOf(group)
    const holder = people[0]?.[0]
    people.forEach((person, index) => {
      const [first, ...rest] = person
      if (!first) return
      const values = mergedValues(person)
      if (index > 0) {
        delete values.email
        for (const row of person) {
          findings.push({
            seq: row.seq,
            problem: {
              code: 'EMAIL_SHARED_DIFFERENT_NAMES',
              column: 'email',
              severity: 'warning',
              args: { row: String(holder?.row_no) },
            },
          })
        }
      } else if (people.length > 1) {
        findings.push({
          seq: first.seq,
          problem: {
            code: 'EMAIL_SHARED_DIFFERENT_NAMES',
            column: 'email',
            severity: 'warning',
            args: { row: String(first.row_no) },
          },
        })
      }
      patches.push({ seq: first.seq, normalized: values })
      for (const row of rest) {
        const { email: _email, ...own } = row.normalized
        patches.push({
          seq: row.seq,
          normalized: { ...own, _duplicate_of: first.external_id ?? '' },
          plan: 'adopt',
        })
        findings.push({
          seq: row.seq,
          problem: {
            code: 'CUSTOMER_DUPLICATE_MERGED',
            column: 'email',
            severity: 'warning',
            args: { row: String(first.row_no) },
          },
        })
      }
    })
  }
  await patchRows(tx, batchId, 'customer_profile', patches)
  await addProblems(tx, batchId, 'customer_profile', findings)
}

interface MembershipRow {
  seq: number
  row_no: number
  customer: string
  grp: string
  valid_from: string
  valid_until: string | null
}

/** Open-ended is the longest there is. */
const FOREVER = '9999-12-31'
const DAY_MS = 86_400_000
const lengthOf = (row: MembershipRow): number =>
  (new Date(row.valid_until ?? FOREVER).getTime() - new Date(row.valid_from).getTime()) / DAY_MS
const overlap = (a: MembershipRow, b: MembershipRow): boolean =>
  a.valid_from <= (b.valid_until ?? FOREVER) && b.valid_from <= (a.valid_until ?? FOREVER)

/** Design §7.6: overlaps per profile and group are resolved here, the longer wins, or the exclusion would fail at commit. */
export const resolveMembershipOverlaps = async (tx: TenantTx, batchId: string): Promise<void> => {
  const rows = await tx.$queryRawUnsafe<MembershipRow[]>(
    `SELECT r.seq, r.row_no, r.normalized->>'customer_id' AS customer, r.normalized->>'group_id' AS grp,
            r.normalized->>'valid_from' AS valid_from, r.normalized->>'valid_until' AS valid_until
     FROM ${STAGING} r
     WHERE r.batch_id = $1::uuid AND r.file = 'group_memberships' AND r.plan IS DISTINCT FROM 'tombstoned'
       AND r.normalized->>'valid_from' IS NOT NULL AND EXISTS (
         SELECT 1 FROM ${STAGING} o
         WHERE o.batch_id = r.batch_id AND o.file = r.file AND o.seq <> r.seq
           AND o.normalized->>'customer_id' = r.normalized->>'customer_id'
           AND o.normalized->>'group_id' = r.normalized->>'group_id'
           AND o.normalized->>'valid_from' IS NOT NULL
           AND daterange((o.normalized->>'valid_from')::date, (o.normalized->>'valid_until')::date, '[]')
            && daterange((r.normalized->>'valid_from')::date, (r.normalized->>'valid_until')::date, '[]'))
     ORDER BY r.seq`,
    batchId,
  )
  const groups = new Map<string, MembershipRow[]>()
  for (const row of rows) {
    const key = JSON.stringify([row.customer, row.grp])
    groups.set(key, [...(groups.get(key) ?? []), row])
  }
  const findings: RowFinding[] = []
  const patches: RowPatch[] = []
  for (const group of groups.values()) {
    const kept: MembershipRow[] = []
    for (const row of [...group].sort((a, b) => lengthOf(b) - lengthOf(a) || a.seq - b.seq)) {
      const winner = kept.find((other) => overlap(other, row))
      if (winner) patches.push({ seq: row.seq, plan: 'skip' })
      else kept.push(row)
      findings.push({
        seq: row.seq,
        problem: {
          code: 'MEMBERSHIP_OVERLAP',
          column: 'valid_from',
          severity: 'warning',
          args: { row: String(winner?.row_no ?? row.row_no) },
        },
      })
    }
  }
  await patchRows(tx, batchId, 'group_membership', patches)
  await addProblems(tx, batchId, 'group_membership', findings)
}

/**
 * Design §8.1: two future bookings of one court in the file, so the exclusion never has to refuse at commit. History may
 * overlap, and a cancelled booking holds no court.
 */
export const findBookingOverlaps = async (tx: TenantTx, batchId: string): Promise<void> => {
  const pairs = await tx.$queryRawUnsafe<{ a_seq: number; a_row: number; b_seq: number; b_row: number }[]>(
    `WITH future AS (
       SELECT seq, row_no, normalized->>'resource_id' AS resource_id,
              tstzrange((normalized->>'starts_at')::timestamptz, (normalized->>'ends_at')::timestamptz, '[)') AS during
       FROM ${STAGING}
       WHERE batch_id = $1::uuid AND file = 'bookings' AND plan IS DISTINCT FROM 'tombstoned'
         AND normalized->>'_future' = 'true' AND normalized->>'status' = 'upcoming'
         AND (normalized->>'starts_at')::timestamptz < (normalized->>'ends_at')::timestamptz)
     SELECT a.seq AS a_seq, a.row_no AS a_row, b.seq AS b_seq, b.row_no AS b_row
     FROM future a JOIN future b ON a.resource_id = b.resource_id AND a.seq < b.seq AND a.during && b.during`,
    batchId,
  )
  const problem = (row: number): CheckProblem => ({
    code: 'BOOKING_OVERLAP',
    column: 'starts_at',
    severity: 'blocker',
    args: { row: String(row) },
  })
  await addProblems(
    tx,
    batchId,
    'booking',
    pairs.flatMap(({ a_seq: aSeq, a_row: aRow, b_seq: bSeq, b_row: bRow }) => [
      { seq: aSeq, problem: problem(bRow) },
      { seq: bSeq, problem: problem(aRow) },
    ]),
  )
}
