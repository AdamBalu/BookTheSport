import { GuideText, ProblemCode, RowProblem } from './format.types'
import { isInstant } from './values'

const FORMAT_VERSION = 1
const LABEL_MAX = 100
const MAX_VAT_BP = 10_000
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const PLAIN_MONEY = /^\d+(?:\.\d+)?$/

/** The figures the centre reads from the old system's own screens, not from the export (design §3.1). */
interface ControlTotals {
  customers?: number
  futureBookings?: number
  activePasses?: number
  /** Money stays text here: `check` parses it with `parseMoney`, knowing the centre's currency. */
  totalCredit?: string
  totalDebts?: string
  remainingVoucherValue?: string
}

export interface Manifest {
  formatVersion: number
  sourceLabel: string
  exportedAt: string
  cutoverAt: string
  defaultVatBp: number
  actingStaffMemberId: string
  fullExport: boolean
  controlTotals: ControlTotals
}

interface ManifestField {
  name: string
  required: boolean
  isValid: (value: unknown) => boolean
  example: unknown
  guide: GuideText
}

const isInstantText = (value: unknown): boolean => typeof value === 'string' && isInstant(value)
const isCount = (value: unknown): boolean => Number.isSafeInteger(value) && (value as number) >= 0
const isMoneyText = (value: unknown): boolean => typeof value === 'string' && PLAIN_MONEY.test(value)

const countTotal = (name: string, example: number, cs: string, en: string): ManifestField => ({
  name,
  required: false,
  isValid: isCount,
  example,
  guide: { cs, en },
})

const moneyTotal = (name: string, example: string, cs: string, en: string): ManifestField => ({
  name,
  required: false,
  isValid: isMoneyText,
  example,
  guide: { cs, en },
})

export const CONTROL_TOTAL_FIELDS: readonly ManifestField[] = [
  countTotal('customers', 0, 'Počet zákazníků.', 'Number of customers.'),
  countTotal('futureBookings', 0, 'Počet budoucích rezervací.', 'Number of future bookings.'),
  countTotal('activePasses', 0, 'Počet platných permanentek.', 'Number of active passes.'),
  moneyTotal('totalCredit', '0.00', 'Kredit celkem.', 'Total credit.'),
  moneyTotal('totalDebts', '0.00', 'Dluhy celkem.', 'Total debts.'),
  moneyTotal('remainingVoucherValue', '0.00', 'Zbývající hodnota poukazů.', 'Remaining voucher value.'),
]

export const MANIFEST_FIELDS: readonly ManifestField[] = [
  {
    name: 'formatVersion',
    required: true,
    isValid: (value) => Number.isInteger(value),
    example: FORMAT_VERSION,
    guide: { cs: 'Verze tohoto formátu.', en: 'Version of this format.' },
  },
  {
    name: 'sourceLabel',
    required: true,
    isValid: (value) => typeof value === 'string' && value.trim() !== '' && value.length <= LABEL_MAX,
    example: 'old-system',
    guide: { cs: 'Název starého systému.', en: 'Name of the old system.' },
  },
  {
    name: 'exportedAt',
    required: true,
    isValid: isInstantText,
    example: '2026-01-01T20:00:00+01:00',
    guide: { cs: 'Kdy export vznikl.', en: 'When the export was made.' },
  },
  {
    name: 'cutoverAt',
    required: true,
    isValid: isInstantText,
    example: '2026-01-01T20:00:00+01:00',
    guide: {
      cs: 'Okamžik přechodu. Dělí minulé a budoucí rezervace.',
      en: 'The moment of the move. It splits past and future bookings.',
    },
  },
  {
    name: 'defaultVatBp',
    required: true,
    isValid: (value) => Number.isInteger(value) && (value as number) >= 0 && (value as number) <= MAX_VAT_BP,
    example: 2100,
    guide: {
      cs: 'DPH řádků, které ji nemají, v setinách procenta.',
      en: 'VAT for rows that have none, in hundredths of a percent.',
    },
  },
  {
    name: 'actingStaffMemberId',
    required: true,
    isValid: (value) => typeof value === 'string' && UUID.test(value),
    example: '00000000-0000-0000-0000-000000000000',
    guide: {
      cs: 'Kdo z centra import schválil, jeho ID u nás.',
      en: 'Who at the centre approved the import, by their id here.',
    },
  },
  {
    name: 'fullExport',
    required: true,
    isValid: (value) => typeof value === 'boolean',
    example: true,
    guide: {
      cs: 'Je to úplný export? Jen u úplného se chybějící řádek bere jako smazaný.',
      en: 'Is it a full export? Only then a missing row counts as deleted.',
    },
  },
]

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const problem = (code: ProblemCode, column: string | null): RowProblem => ({ code, column, severity: 'blocker' })

const checkFields = (record: Record<string, unknown>, fields: readonly ManifestField[], prefix = ''): RowProblem[] => {
  const problems = Object.keys(record)
    .filter((name) => prefix !== '' || name !== 'controlTotals')
    .filter((name) => !fields.some((field) => field.name === name))
    .map((name) => problem('MANIFEST_FIELD_UNKNOWN', `${prefix}${name}`))
  for (const field of fields) {
    const value = record[field.name]
    if (value === undefined) {
      if (field.required) {
        problems.push(problem('MANIFEST_FIELD_MISSING', `${prefix}${field.name}`))
      }
    } else if (!field.isValid(value)) {
      problems.push(problem('MANIFEST_FIELD_INVALID', `${prefix}${field.name}`))
    }
  }
  return problems
}

/** `manifest.json`, already parsed. Unknown fields are refused, as unknown columns are; totals may be absent (design §3.1). */
export const validateManifest = (json: unknown): { manifest: Manifest | null; problems: RowProblem[] } => {
  if (!isRecord(json)) {
    return { manifest: null, problems: [problem('MANIFEST_NOT_AN_OBJECT', null)] }
  }
  const problems = checkFields(json, MANIFEST_FIELDS)
  const totals = json.controlTotals ?? {}
  if (isRecord(totals)) {
    problems.push(...checkFields(totals, CONTROL_TOTAL_FIELDS, 'controlTotals.'))
  } else {
    problems.push(problem('MANIFEST_FIELD_INVALID', 'controlTotals'))
  }
  if (Number.isInteger(json.formatVersion) && json.formatVersion !== FORMAT_VERSION) {
    problems.push(problem('MANIFEST_VERSION_UNSUPPORTED', 'formatVersion'))
  }
  if (problems.length > 0) {
    return { manifest: null, problems }
  }
  return { manifest: { ...json, controlTotals: totals } as unknown as Manifest, problems }
}
