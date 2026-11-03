import { CentreModuleEnum } from '../../tenancy/centre-modules'
import { CheckSeverity, LocatedProblem } from '../check/codes'
import { ReconciliationLine } from '../steps/step.types'
import { erasedCopy, MESSAGES, MODULE_NAMES, ReportLanguage } from './messages'

/** One sheet of text cells: there is nothing but strings in a report, so nothing in it can be a formula. */
export interface ReportSheet {
  name: string
  rows: string[][]
}

export interface EntityLine {
  file: string
  rows: number
  created: number
  adopted: number
  updated: number
  unchanged: number
  skipped: number
  blocked: number
}

export interface MoneyLine {
  kind:
    | 'customers'
    | 'future_bookings'
    | 'active_passes'
    | 'credit'
    | 'credit_of_erased'
    | 'debts'
    | 'vouchers'
    | 'future_charged'
    | 'future_settled'
    | 'past_payments'
  /** Source total, already text: a count, or major units with a dot. */
  source: string
  /** What would open or load. Null: this release loads none of it. */
  opens: string | null
  /** From the manifest. Null: the centre gave none. */
  control: string | null
}

export interface AfterGoLive {
  remindersFirstDay: number
  studentNoticesFortnight: number
  anonymisedFirstNight: number
  refusedForDebt: number
  samePhonePairs: number
  noEmail: number
}

/** What `verify` compares (design §8.4). `not_loaded` is a money file this release can't load: `commit` refused any rows of it. */
export type ReconciliationCheck =
  | 'counts'
  | 'customers_control'
  | 'future_bookings'
  | 'future_bookings_amount'
  | 'future_not_in_file'
  | 'past_bookings'
  | 'past_payments'
  | 'past_payments_amount'
  | 'ledger_unbalanced'
  | 'credit_amount'
  | 'credit_per_account'
  | 'credit_of_erased'
  | 'credit_control'
  | 'debts_amount'
  | 'debts_per_row'
  | 'debts_control'
  | 'vouchers_amount'
  | 'vouchers_per_row'
  | 'vouchers_control'
  | 'passes_uses'
  | 'passes_value'
  | 'passes_per_row'
  | 'passes_control'
  | 'equity_identity'
  | 'bookings_overpaid'
  | 'no_participant'
  | 'no_self_person'
  | 'outbox_created'
  | 'accounts_created'

/** One line of `ImportBatch.reconciliation`: `file` says what it is about, a file, or a court and a day. */
export interface VerifyLine extends ReconciliationLine {
  check: ReconciliationCheck
}

export interface ReportModel {
  entities: EntityLine[]
  problems: LocatedProblem[]
  money: MoneyLine[]
  afterGoLive: AfterGoLive
  erasedCount: number
}

interface Copy {
  sheetNames: Record<'summary' | CheckSeverity | 'money' | 'after', string>
  canRun: string
  cannotRun: (blockers: number) => string
  skipsToAccept: (skips: number) => string
  entityHeader: string[]
  problemHeader: string[]
  moneyHeader: string[]
  moneyKinds: Record<MoneyLine['kind'], string>
  notLoadedYet: string
  notConfirmed: string
  agrees: string
  differs: string
  afterHeader: string[]
  after: Record<keyof AfterGoLive, string>
  moduleOff: (module: string) => string
  batch: string
  none: string
}

const COPY: Readonly<Record<ReportLanguage, Copy>> = {
  cs: {
    sheetNames: {
      summary: 'Souhrn',
      blocker: 'Co opravit',
      skip: 'Co se nepřenese',
      warning: 'Upozornění',
      money: 'Peníze',
      after: 'Po spuštění',
    },
    canRun: 'Lze spustit: ano',
    cannotRun: (blockers) => `Lze spustit: ne, ${String(blockers)} věcí k opravě`,
    skipsToAccept: (skips) => `Řádků, které se nepřenesou a je třeba je potvrdit: ${String(skips)}`,
    entityHeader: ['Soubor', 'Řádků', 'Nové', 'Převzaté', 'Upravené', 'Beze změny', 'Nepřenese se', 'Blokuje'],
    problemHeader: ['Soubor', 'Řádek', 'ID', 'Sloupec', 'Poznámka'],
    moneyHeader: ['Co', 'Ve zdrojových datech', 'Přenese se', 'Podle starého systému', 'Porovnání'],
    moneyKinds: {
      customers: 'Zákazníci',
      future_bookings: 'Budoucí rezervace',
      active_passes: 'Platné permanentky',
      credit: 'Kredit',
      credit_of_erased: 'Kredit lidí, kteří tu byli smazáni',
      debts: 'Dluhy',
      vouchers: 'Zbývající hodnota poukazů',
      future_charged: 'Cena budoucích rezervací',
      future_settled: 'Zaplaceno za budoucí rezervace',
      past_payments: 'Minulé platby',
    },
    notLoadedYet: 'tato verze zatím nenahraje',
    notConfirmed: 'nezávisle nepotvrzeno',
    agrees: 'sedí',
    differs: 'nesedí',
    afterHeader: ['Co se stane po spuštění', 'Počet'],
    after: {
      remindersFirstDay: 'Připomínky rezervací, které odejdou během prvních 24 hodin',
      studentNoticesFortnight: 'Upozornění na konec studentského statusu v prvních 14 dnech',
      anonymisedFirstNight: 'Profily, které první noční úloha anonymizuje',
      refusedForDebt: 'Zákazníci, kterým se pro dluh odmítne online rezervace',
      samePhonePairs: 'Dvojice se stejným telefonem, které uvidí recepce',
      noEmail: 'Zákazníci bez e-mailu, kteří si profil nepřevezmou sami',
    },
    moduleOff: (module) => `Modul ${module} je vypnutý: řádků, kterých se to týká`,
    batch: 'celý import',
    none: 'Nic.',
  },
  en: {
    sheetNames: {
      summary: 'Summary',
      blocker: 'Fix before import',
      skip: 'Will not be moved',
      warning: 'Worth knowing',
      money: 'Money',
      after: 'After go-live',
    },
    canRun: 'Can run: yes',
    cannotRun: (blockers) => `Can run: no, ${String(blockers)} things to fix`,
    skipsToAccept: (skips) => `Rows that will not move and need accepting: ${String(skips)}`,
    entityHeader: ['File', 'Rows', 'New', 'Adopted', 'Updated', 'Unchanged', 'Not moved', 'Blocking'],
    problemHeader: ['File', 'Row', 'Id', 'Column', 'Note'],
    moneyHeader: ['What', 'In the source data', 'Will move', 'By the old system', 'Comparison'],
    moneyKinds: {
      customers: 'Customers',
      future_bookings: 'Future bookings',
      active_passes: 'Active passes',
      credit: 'Credit',
      credit_of_erased: 'Credit of people erased here',
      debts: 'Debts',
      vouchers: 'Remaining voucher value',
      future_charged: 'Price of future bookings',
      future_settled: 'Paid for future bookings',
      past_payments: 'Past payments',
    },
    notLoadedYet: 'not loaded in this release',
    notConfirmed: 'not independently confirmed',
    agrees: 'agrees',
    differs: 'differs',
    afterHeader: ['What the move will cause', 'Count'],
    after: {
      remindersFirstDay: 'Booking reminders going out in the first 24 hours',
      studentNoticesFortnight: 'Student status notices due in the first 14 days',
      anonymisedFirstNight: "Profiles the first night's job will anonymise",
      refusedForDebt: 'Customers refused online booking for a debt',
      samePhonePairs: 'Pairs with one phone that reception will see',
      noEmail: 'Customers with no e-mail, who cannot claim automatically',
    },
    moduleOff: (module) => `Module ${module} is off: rows it touches`,
    batch: 'the whole import',
    none: 'Nothing.',
  },
}

interface ReconciliationCopy {
  sheetName: string
  agrees: string
  differs: (differences: number) => string
  header: string[]
  checks: Record<ReconciliationCheck, string>
}

const RECONCILIATION_COPY: Readonly<Record<ReportLanguage, ReconciliationCopy>> = {
  cs: {
    sheetName: 'Kontrola po importu',
    agrees: 'Všechno sedí.',
    differs: (differences) => `Nesedí: ${String(differences)}. Centrum teď nejde spustit.`,
    header: ['Kontrola', 'Čeho se týká', 'Ve zdrojových datech', 'Nepřeneseno', 'Očekáváno', 'Nalezeno', 'Rozdíl'],
    checks: {
      counts: 'Počet řádků',
      customers_control: 'Zákazníci podle starého systému',
      future_bookings: 'Budoucí rezervace, počet',
      future_bookings_amount: 'Budoucí rezervace, cena',
      future_not_in_file: 'Budoucí rezervace, které v souboru nejsou',
      past_bookings: 'Minulé rezervace, počet',
      past_payments: 'Minulé platby, počet',
      past_payments_amount: 'Minulé platby, částka',
      ledger_unbalanced: 'Účetní transakce, které nedávají nulu',
      credit_amount: 'Kredit, částka',
      credit_per_account: 'Kredit, účty s jinou částkou',
      credit_of_erased: 'Kredit lidí tady vymazaných',
      credit_control: 'Kredit podle starého systému',
      debts_amount: 'Dluhy, částka',
      debts_per_row: 'Dluhy s jinou částkou',
      debts_control: 'Dluhy podle starého systému',
      vouchers_amount: 'Poukazy, zbývající hodnota',
      vouchers_per_row: 'Poukazy s jinou hodnotou',
      vouchers_control: 'Poukazy podle starého systému',
      passes_uses: 'Permanentky, zbývající vstupy podle aktivity',
      passes_value: 'Permanentky, zbývající hodnota',
      passes_per_row: 'Permanentky s jinými vstupy nebo hodnotou',
      passes_control: 'Permanentky podle starého systému',
      equity_identity: 'Peníze ze starého systému, účet migrace',
      bookings_overpaid: 'Rezervace, na kterých je víc peněz, než stojí',
      no_participant: 'Rezervace bez účastníka',
      no_self_person: 'Profily bez vlastní osoby',
      outbox_created: 'Zprávy vzniklé importem',
      accounts_created: 'Účty vzniklé importem',
    },
  },
  en: {
    sheetName: 'Reconciliation',
    agrees: 'Everything agrees.',
    differs: (differences) => `Differences: ${String(differences)}. The centre cannot open yet.`,
    header: ['Check', 'About', 'In the source data', 'Not moved', 'Expected', 'Found', 'Difference'],
    checks: {
      counts: 'Rows',
      customers_control: 'Customers by the old system',
      future_bookings: 'Future bookings, count',
      future_bookings_amount: 'Future bookings, price',
      future_not_in_file: 'Future bookings not in the file',
      past_bookings: 'Past bookings, count',
      past_payments: 'Past payments, count',
      past_payments_amount: 'Past payments, sum',
      ledger_unbalanced: 'Ledger transactions not summing to zero',
      credit_amount: 'Credit, sum',
      credit_per_account: 'Credit, accounts holding another sum',
      credit_of_erased: 'Credit of people erased here',
      credit_control: 'Credit by the old system',
      debts_amount: 'Debts, sum',
      debts_per_row: 'Debts holding another sum',
      debts_control: 'Debts by the old system',
      vouchers_amount: 'Vouchers, remaining value',
      vouchers_per_row: 'Vouchers holding another value',
      vouchers_control: 'Vouchers by the old system',
      passes_uses: 'Passes, remaining uses per activity',
      passes_value: 'Passes, remaining value',
      passes_per_row: 'Passes holding other uses or value',
      passes_control: 'Passes by the old system',
      equity_identity: 'Money from the old system, migration account',
      bookings_overpaid: 'Bookings holding more money than they cost',
      no_participant: 'Bookings with no participant',
      no_self_person: 'Profiles with no person of their own',
      outbox_created: 'Messages the import created',
      accounts_created: 'Accounts the import created',
    },
  },
}

const CONTROL_CHARACTERS = /\p{Cc}/gu
const ID_MAX = 200

/** A cell that XML can hold and a person can read. A source id is whatever the old system had. */
const safeCell = (text: string): string => text.replace(CONTROL_CHARACTERS, '?').slice(0, ID_MAX)

const detailOf = (problem: LocatedProblem, language: ReportLanguage): string => {
  const template = MESSAGES[problem.code].detail?.[language]
  if (!template) return ''
  return Object.entries(problem.args ?? {}).reduce((text, [key, value]) => text.replace(`{${key}}`, value), template)
}

const moduleOf = (problem: LocatedProblem): CentreModuleEnum | undefined =>
  Object.values(CentreModuleEnum).find((module) => module === problem.args?.module)

const headingOf = (problem: LocatedProblem, language: ReportLanguage): string => {
  const module = moduleOf(problem)
  const template = MESSAGES[problem.code][language]
  return module ? template.replace('{module}', MODULE_NAMES[module][language]) : template
}

/** Design §6: one heading per code with its row list beneath, so 1 200 bad phones read as one job. Per module, where it names one. */
const problemRows = (problems: readonly LocatedProblem[], language: ReportLanguage): string[][] => {
  const copy = COPY[language]
  if (problems.length === 0) return [[copy.none]]
  const byCode = new Map<string, LocatedProblem[]>()
  for (const problem of problems) {
    const key = `${problem.code}:${moduleOf(problem) ?? ''}`
    byCode.set(key, [...(byCode.get(key) ?? []), problem])
  }
  const rows: string[][] = []
  for (const list of byCode.values()) {
    const first = list[0]
    if (!first) continue
    rows.push([first.code, headingOf(first, language), String(list.length)])
    rows.push(copy.problemHeader)
    for (const problem of list) {
      rows.push([
        problem.file,
        problem.row === null ? copy.batch : String(problem.row),
        safeCell(problem.id ?? ''),
        problem.column ?? '',
        safeCell(detailOf(problem, language)),
      ])
    }
    rows.push([])
  }
  return rows
}

const comparison = (line: MoneyLine, copy: Copy): string => {
  if (line.control === null) return copy.notConfirmed
  return line.control === (line.opens ?? line.source) ? copy.agrees : copy.differs
}

const NO_CONTROL: readonly MoneyLine['kind'][] = [
  'credit_of_erased',
  'future_charged',
  'future_settled',
  'past_payments',
]

/** Centre modules design §12: one line per module that is off and has rows, so the centre isn't surprised. */
const moduleLines = (problems: readonly LocatedProblem[], language: ReportLanguage): string[][] =>
  Object.values(CentreModuleEnum).flatMap((module) => {
    const rows = new Set(
      problems.filter((problem) => moduleOf(problem) === module).map(({ file, row }) => `${file}:${String(row)}`),
    )
    return rows.size === 0 ? [] : [[COPY[language].moduleOff(MODULE_NAMES[module][language]), String(rows.size)]]
  })

/** Design §8.4: the report's last sheet. It holds figures and source ids only, as the rest of the report does. */
export const reconciliationSheet = (lines: readonly VerifyLine[], language: ReportLanguage): ReportSheet => {
  const copy = RECONCILIATION_COPY[language]
  const differences = lines.filter((line) => line.difference !== 0).length
  return {
    name: copy.sheetName,
    rows: [
      [differences === 0 ? copy.agrees : copy.differs(differences)],
      [],
      copy.header,
      ...lines.map((line) => [
        copy.checks[line.check],
        safeCell(line.file),
        ...[line.source, line.skipped, line.expected, line.found, line.difference].map(String),
      ]),
    ],
  }
}

/**
 * Data migration design §6: the six sheets, in one language. Pure, and the same model always gives the same cells, which is
 * what `reportSha256` hashes: an XLSX file differs by its own timestamps.
 */
export const buildSheets = (model: ReportModel, language: ReportLanguage): ReportSheet[] => {
  const copy = COPY[language]
  const ofSeverity = (severity: CheckSeverity) => model.problems.filter((problem) => problem.severity === severity)
  const blockers = ofSeverity('blocker').length
  const skips = ofSeverity('skip')
  const summary: string[][] = [
    [blockers === 0 ? copy.canRun : copy.cannotRun(blockers)],
    [copy.skipsToAccept(new Set(skips.map((problem) => `${problem.file}:${String(problem.row)}`)).size)],
    ...(model.erasedCount > 0 ? [[erasedCopy(language, model.erasedCount)]] : []),
    [],
    copy.entityHeader,
    ...model.entities.map((line) => [
      line.file,
      ...[line.rows, line.created, line.adopted, line.updated, line.unchanged, line.skipped, line.blocked].map(String),
    ]),
  ]
  return [
    { name: copy.sheetNames.summary, rows: summary },
    { name: copy.sheetNames.blocker, rows: problemRows(ofSeverity('blocker'), language) },
    { name: copy.sheetNames.skip, rows: problemRows(skips, language) },
    { name: copy.sheetNames.warning, rows: problemRows(ofSeverity('warning'), language) },
    {
      name: copy.sheetNames.money,
      rows: [
        copy.moneyHeader,
        ...model.money.map((line) => [
          copy.moneyKinds[line.kind],
          line.source,
          line.opens ?? copy.notLoadedYet,
          line.control ?? '',
          NO_CONTROL.includes(line.kind) ? '' : comparison(line, copy),
        ]),
      ],
    },
    {
      name: copy.sheetNames.after,
      rows: [
        copy.afterHeader,
        ...(Object.keys(copy.after) as (keyof AfterGoLive)[]).map((key) => [
          copy.after[key],
          String(model.afterGoLive[key]),
        ]),
        ...moduleLines(model.problems, language),
      ],
    },
  ]
}
