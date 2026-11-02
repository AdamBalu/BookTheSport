import { LocalDate } from '../../catalogue/availability/local-time'
import { CentreModuleEnum } from '../../tenancy/centre-modules'
import { TenantTx } from '../db/import-db.service'
import { CheckCode, CheckProblem } from './codes'
import { STAGING } from './cross-row.sql'

/** A row that writes something: an adopted or unchanged one moves nothing, so "will move" would promise what no run does. */
const WRITES = `r.plan IN ('create', 'update')`
/** A row that stays out has nothing live, whatever it says: a person erased here, or a skip counted in the report. */
const NOT_LEFT_OUT = `r.plan IS DISTINCT FROM 'skip' AND r.plan IS DISTINCT FROM 'tombstoned'`
const NOT_ENDED = `(r.normalized->>'valid_until' IS NULL OR (r.normalized->>'valid_until')::date >= cutover.day)`
const SHORT_OF_AMOUNT = `(r.normalized->>'amount')::bigint > coalesce((r.normalized->>'paid_amount')::bigint, 0)`
const INTO_DOCUMENT_GROUP = `EXISTS (
  SELECT 1 FROM ${STAGING} g
  WHERE g.batch_id = r.batch_id AND g.file = 'customer_groups' AND g.external_id = r.normalized->>'group_id'
    AND g.normalized->>'validity_kind' = 'document')`

interface ModuleRule {
  file: string
  module: CentreModuleEnum
  /** Which rows of the file the rule is about, when it isn't all of them. */
  about?: string
  /** SQL over the staged row `r` and the local day `cutover.day`. Null: this file blocks never. */
  live: string | null
  /** What every other row gets. Null: nothing. */
  otherwise: Extract<CheckCode, 'MODULE_OFF_HISTORY' | 'MODULE_OFF_CONFIG'> | null
}

const config = (file: string, module: CentreModuleEnum, about?: string): ModuleRule => ({
  file,
  module,
  ...(about === undefined ? {} : { about }),
  live: null,
  otherwise: 'MODULE_OFF_CONFIG',
})

/** Centre modules design §12's table. A file it doesn't name has nothing to say about a module. */
export const MODULE_RULES: readonly ModuleRule[] = [
  {
    file: 'bookings',
    module: CentreModuleEnum.RESERVATIONS,
    live: `r.normalized->>'status' = 'upcoming' OR (r.normalized->>'status' = 'played' AND ${SHORT_OF_AMOUNT})`,
    otherwise: 'MODULE_OFF_HISTORY',
  },
  {
    file: 'passes',
    module: CentreModuleEnum.PASSES,
    live: `(r.normalized->>'uses_remaining')::bigint > 0 AND ${NOT_ENDED}`,
    otherwise: 'MODULE_OFF_HISTORY',
  },
  { file: 'memberships', module: CentreModuleEnum.PASSES, live: NOT_ENDED, otherwise: 'MODULE_OFF_HISTORY' },
  {
    file: 'gift_vouchers',
    module: CentreModuleEnum.VOUCHERS,
    live: `(r.normalized->>'remaining_value')::bigint > 0 AND ${NOT_ENDED}`,
    otherwise: 'MODULE_OFF_HISTORY',
  },
  {
    file: 'credit_balances',
    module: CentreModuleEnum.CREDIT,
    live: `(r.normalized->>'balance')::bigint > 0`,
    otherwise: null,
  },
  // A debt comes from a booking, and §5 says Rezervace can't be off over one.
  { file: 'debts', module: CentreModuleEnum.RESERVATIONS, live: 'true', otherwise: null },
  config('products', CentreModuleEnum.PASSES, `r.normalized->>'kind' IN ('pass', 'membership')`),
  config('products', CentreModuleEnum.VOUCHERS, `r.normalized->>'kind' = 'gift_voucher'`),
  config('discount_codes', CentreModuleEnum.VOUCHERS),
  config('benefit_providers', CentreModuleEnum.BENEFIT_CARDS),
  config('resources', CentreModuleEnum.RESERVATIONS),
  config('add_ons', CentreModuleEnum.RESERVATIONS),
  config('closures', CentreModuleEnum.RESERVATIONS),
  config('price_lists', CentreModuleEnum.RESERVATIONS),
  {
    file: 'group_memberships',
    module: CentreModuleEnum.STUDENT_STATUS,
    about: INTO_DOCUMENT_GROUP,
    live: null,
    otherwise: 'MODULE_OFF_HISTORY',
  },
]

const problemOf = (code: CheckCode, severity: CheckProblem['severity'], module: CentreModuleEnum): string => {
  const problem: CheckProblem = { code, column: null, severity, args: { module } }
  return JSON.stringify([problem])
}

/**
 * Centre modules design §12: what an off module means for a row. It runs after the plan pass, because it has to know which rows
 * stay out and which write, and a staged group's kind is in another file. A blocked row loses its plan, as every blocked row does.
 */
export const applyModuleRules = async (
  tx: TenantTx,
  batchId: string,
  modulesOff: readonly CentreModuleEnum[],
  cutoverDay: LocalDate,
): Promise<void> => {
  const add = (rule: ModuleRule, problems: string, plan: string, where: string): Promise<number> =>
    tx.$executeRawUnsafe(
      `UPDATE ${STAGING} r SET problems = coalesce(r.problems, '[]'::jsonb) || $4::jsonb, plan = ${plan}
       FROM (SELECT $3::date AS day) cutover
       WHERE r.batch_id = $1::uuid AND r.file = $2 AND ${rule.about ?? 'true'} AND ${where}`,
      batchId,
      rule.file,
      cutoverDay,
      problems,
    )
  for (const rule of MODULE_RULES.filter(({ module }) => modulesOff.includes(module))) {
    const isLive = rule.live === null ? 'false' : `coalesce((${rule.live}), false)`
    if (rule.otherwise) {
      const problems = problemOf(rule.otherwise, 'warning', rule.module)
      await add(rule, problems, 'r.plan', `${WRITES} AND NOT ${isLive}`)
    }
    if (rule.live) {
      await add(rule, problemOf('MODULE_OFF_LIVE', 'blocker', rule.module), 'NULL', `${NOT_LEFT_OUT} AND ${isLive}`)
    }
  }
}
