import { csvFileName, FORMAT_FILES } from './format'
import { ColumnType, FormatColumn, FormatFile } from './format.types'
import { CONTROL_TOTAL_FIELDS, MANIFEST_FIELDS } from './manifest'

type GuideLanguage = 'cs' | 'en'

const JSON_INDENT = 2

interface GuideCopy {
  title: string
  intro: string[]
  manifestHeading: string
  totalsHeading: string
  fileHeading: string
  columnHeader: string
  required: { yes: string; no: string; future: string; requiredFile: string; optionalFile: string }
  pendingFile: string
  repeatsId: string
  mustLoad: string
  mayBeSkipped: string
  futureMustLoad: string
  kinds: Record<Exclude<ColumnType['kind'], 'enum' | 'ref' | 'text' | 'int' | 'int_list'>, string>
  ref: (file: string) => string
  text: (max: number) => string
  int: (min: number, max: number) => string
  intList: (min: number, max: number) => string
  oneOf: (values: string) => string
}

const COPY: Record<GuideLanguage, GuideCopy> = {
  cs: {
    title: 'Formát importu: průvodce soubory',
    intro: [
      'Export je složka se souborem `manifest.json` a jedním CSV za každý druh dat. Povinný je jen `customers.csv`.',
      'CSV je v UTF-8, oddělené čárkou, s hlavičkou s názvy sloupců z tohoto průvodce. Sloupec, který tu není, se odmítne.',
      'Prázdná buňka znamená, že údaj chybí.',
      'Soubor, který se zatím nedá nahrát, kontrola přečte a uvede jeho součty, ale import s ním neproběhne.',
    ],
    manifestHeading: 'manifest.json',
    totalsHeading: 'controlTotals: součty přečtené přímo ve starém systému, nepovinné',
    fileHeading: 'Sloupec | Typ | Povinný | Popis',
    columnHeader: '--- | --- | --- | ---',
    required: {
      yes: 'ano',
      no: 'ne',
      future: 'u stavu upcoming',
      requiredFile: 'Povinný soubor.',
      optionalFile: 'Nepovinný soubor.',
    },
    pendingFile: 'Tato verze ho zatím nedokáže nahrát.',
    repeatsId: 'Jedno ID může mít víc řádků.',
    mustLoad: 'Vadný řádek zastaví import.',
    mayBeSkipped: 'Vadný řádek se může přeskočit, když to potvrdíte.',
    futureMustLoad: 'Vadný řádek budoucí rezervace zastaví import, minulou lze přeskočit.',
    kinds: {
      id: 'text do 200 znaků',
      file_name: 'název souboru bez cesty',
      bool: '`true` nebo `false`',
      date: 'datum `YYYY-MM-DD`',
      instant: 'čas ISO 8601 s posunem, nebo místní `YYYY-MM-DDTHH:mm`',
      time: 'čas `HH:mm`',
      money: 'částka s tečkou, například `1234.50`',
      currency: 'kód měny',
    },
    ref: (file) => `ID ze souboru \`${file}\``,
    text: (max) => `text do ${String(max)} znaků`,
    int: (min, max) => `celé číslo ${String(min)} až ${String(max)}`,
    intList: (min, max) => `celá čísla ${String(min)} až ${String(max)} oddělená středníkem`,
    oneOf: (values) => `jedna z hodnot ${values}`,
  },
  en: {
    title: 'Import format: file guide',
    intro: [
      'An export is a folder holding `manifest.json` and one CSV per kind of data. Only `customers.csv` is required.',
      'CSV is UTF-8, comma-separated, with a header row using the column names in this guide. A column not listed here is refused.',
      'An empty cell means the value is absent.',
      'A file this version cannot load yet is read and totalled by the check, but no import runs with it.',
    ],
    manifestHeading: 'manifest.json',
    totalsHeading: 'controlTotals: figures read from the old system itself, optional',
    fileHeading: 'Column | Type | Required | Description',
    columnHeader: '--- | --- | --- | ---',
    required: {
      yes: 'yes',
      no: 'no',
      future: 'for status upcoming',
      requiredFile: 'Required file.',
      optionalFile: 'Optional file.',
    },
    pendingFile: 'This version cannot load it yet.',
    repeatsId: 'One id may span several rows.',
    mustLoad: 'A bad row stops the import.',
    mayBeSkipped: 'A bad row may be skipped once you confirm it.',
    futureMustLoad: 'A bad row of a future booking stops the import, a past one may be skipped.',
    kinds: {
      id: 'text up to 200 characters',
      file_name: 'file name with no path',
      bool: '`true` or `false`',
      date: 'date `YYYY-MM-DD`',
      instant: 'ISO 8601 time with an offset, or local `YYYY-MM-DDTHH:mm`',
      time: 'time `HH:mm`',
      money: 'amount with a dot, such as `1234.50`',
      currency: 'currency code',
    },
    ref: (file) => `id from \`${file}\``,
    text: (max) => `text up to ${String(max)} characters`,
    int: (min, max) => `whole number ${String(min)} to ${String(max)}`,
    intList: (min, max) => `whole numbers ${String(min)} to ${String(max)} separated by semicolons`,
    oneOf: (values) => `one of ${values}`,
  },
}

const describeType = (type: ColumnType, copy: GuideCopy): string => {
  switch (type.kind) {
    case 'ref':
      return copy.ref(type.file)
    case 'text':
      return copy.text(type.max)
    case 'int':
      return copy.int(type.min, type.max)
    case 'int_list':
      return copy.intList(type.min, type.max)
    case 'enum':
      return copy.oneOf(type.values.map((value) => `\`${value}\``).join(', '))
    default:
      return copy.kinds[type.kind]
  }
}

const describeRequired = (column: FormatColumn, copy: GuideCopy): string => {
  if (column.required === 'future') {
    return copy.required.future
  }
  return column.required ? copy.required.yes : copy.required.no
}

const renderFile = (file: FormatFile, language: GuideLanguage): string[] => {
  const copy = COPY[language]
  const classLine = { M: copy.mustLoad, S: copy.mayBeSkipped, 'future-M-past-S': copy.futureMustLoad }[file.importClass]
  const notes = [
    file.guide[language],
    file.requiredFile ? copy.required.requiredFile : copy.required.optionalFile,
    classLine,
    ...(file.idRepeats ? [copy.repeatsId] : []),
    ...(file.status === 'pending' ? [copy.pendingFile] : []),
  ]
  return [
    `## ${csvFileName(file.file)}`,
    '',
    notes.join(' '),
    '',
    copy.fileHeading,
    copy.columnHeader,
    ...file.columns.map(
      (column) =>
        `\`${column.name}\` | ${describeType(column.type, copy)} | ${describeRequired(column, copy)} | ${column.guide[language]}`,
    ),
    '',
  ]
}

const renderFields = (fields: typeof MANIFEST_FIELDS, language: GuideLanguage): string[] =>
  fields.map((field) => `- \`${field.name}\`: ${field.guide[language]}`)

const renderGuide = (language: GuideLanguage): string => {
  const copy = COPY[language]
  const lines = [
    `# ${copy.title}`,
    '',
    ...copy.intro.map((line) => `- ${line}`),
    '',
    `## ${copy.manifestHeading}`,
    '',
    ...renderFields(MANIFEST_FIELDS, language),
    '',
    `### ${copy.totalsHeading}`,
    '',
    ...renderFields(CONTROL_TOTAL_FIELDS, language),
    '',
    ...FORMAT_FILES.flatMap((file) => renderFile(file, language)),
  ]
  return lines.join('\n')
}

const exampleOf = (fields: typeof MANIFEST_FIELDS): Record<string, unknown> =>
  Object.fromEntries(fields.map((field) => [field.name, field.example]))

const renderManifest = (): string =>
  `${JSON.stringify(
    { ...exampleOf(MANIFEST_FIELDS), controlTotals: exampleOf(CONTROL_TOTAL_FIELDS) },
    null,
    JSON_INDENT,
  )}\n`

/** What `templates` writes to `docs/import/`, by relative path: a header-only CSV per file, the manifest, the guides. */
export const renderTemplates = (): Map<string, string> =>
  new Map<string, string>([
    ['field-guide.cs.md', renderGuide('cs')],
    ['field-guide.en.md', renderGuide('en')],
    ['templates/manifest.json', renderManifest()],
    ...FORMAT_FILES.map((file): [string, string] => [
      `templates/${csvFileName(file.file)}`,
      `${file.columns.map((column) => column.name).join(',')}\n`,
    ]),
  ])
