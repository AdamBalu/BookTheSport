import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'

import { $Enums } from '../../generated/prisma/client'
import { csvFileName, CURRENCY_DECIMALS, FORMAT_FILES } from '../../src/import/format/format'
import { FormatFile, ImportCurrency } from '../../src/import/format/format.types'
import { validateManifest } from '../../src/import/format/manifest'
import { parseMoney } from '../../src/import/format/parse-money'
import { renderTemplates } from '../../src/import/format/render-templates'
import { validateFileSet, validateHeader, validateRow } from '../../src/import/format/validate-row'

const CTX: { currency: ImportCurrency } = { currency: 'CZK' }
const DOCS_DIR = resolve(__dirname, '../../../docs/import')

const fileOf = (name: string): FormatFile => {
  const file = FORMAT_FILES.find((candidate) => candidate.file === name)
  if (!file) {
    throw new Error(`No format file ${name}`)
  }
  return file
}

const columnOf = (file: string, name: string) => {
  const column = fileOf(file).columns.find((candidate) => candidate.name === name)
  if (!column) {
    throw new Error(`No column ${file}.${name}`)
  }
  return column
}

const enumValues = (file: string, name: string): readonly string[] => {
  const { type } = columnOf(file, name)
  return type.kind === 'enum' ? type.values : []
}

const CUSTOMER = { id: 'c-1', last_name: 'Tester' }
const CONSENT = { customer_id: 'c-1', kind: 'marketing', granted: 'true' }
const PAST_BOOKING = {
  id: 'b-1',
  customer_id: 'c-1',
  resource_id: 'r-1',
  activity_id: 'a-1',
  starts_at: '2026-01-01T10:00',
  ends_at: '2026-01-01T11:00',
  status: 'played',
  amount: '100.00',
}

const rendered = (path: string): string => {
  const content = renderTemplates().get(path)
  if (content === undefined) {
    throw new Error(`Not rendered: ${path}`)
  }
  return content
}

const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    return statSync(path).isDirectory() ? walk(path) : [path]
  })

describe('import format', () => {
  describe('FORMAT_FILES', () => {
    it('declares the files in the commit order of design §3.3, with the reserved names of §13', () => {
      expect(FORMAT_FILES.map((file) => file.file)).toEqual([
        'centre_settings',
        'company',
        'number_series',
        'activities',
        'resources',
        'add_ons',
        'opening_hours',
        'opening_exceptions',
        'closures',
        'customer_groups',
        'price_lists',
        'benefit_providers',
        'products',
        'discount_codes',
        'customers',
        'persons',
        'consents',
        'customer_notes',
        'group_memberships',
        'passes',
        'memberships',
        'gift_vouchers',
        'bookings',
        'booking_participants',
        'due_parts',
        'visits',
        'debts',
        'credit_balances',
        'past_payments',
        'billing_documents',
      ])
    })

    it('stages never go backwards', () => {
      const stages = FORMAT_FILES.map((file) => file.stage)
      expect(stages).toEqual([...stages].sort())
    })

    it('holds the pending files of the plan and nothing else', () => {
      expect(
        FORMAT_FILES.filter((file) => file.status === 'pending')
          .map((file) => file.file)
          .sort(),
      ).toEqual(
        [
          'credit_balances',
          'debts',
          'billing_documents',
          'products',
          'discount_codes',
          'passes',
          'memberships',
          'gift_vouchers',
          'persons',
          'booking_participants',
          'due_parts',
        ].sort(),
      )
      expect(FORMAT_FILES.filter((file) => (file.status === 'pending') !== (file.waitsFor !== null))).toEqual([])
    })

    it('every reference points at an earlier file', () => {
      const wrong = FORMAT_FILES.flatMap((file, index) =>
        file.columns.flatMap((column) => {
          if (column.type.kind !== 'ref') {
            return []
          }
          const target = column.type.file
          return FORMAT_FILES.findIndex((candidate) => candidate.file === target) < index
            ? []
            : [`${file.file}.${column.name}`]
        }),
      )
      expect(wrong).toEqual([])
    })

    it('every natural key names columns of its file, and no column appears twice', () => {
      for (const file of FORMAT_FILES) {
        const names = file.columns.map((column) => column.name)
        expect(new Set(names).size).toEqual(names.length)
        expect((file.naturalKey ?? []).filter((name) => !names.includes(name))).toEqual([])
      }
    })

    it('every file and column has guide copy in both languages', () => {
      const guides = FORMAT_FILES.flatMap((file) => [file.guide, ...file.columns.map((column) => column.guide)])
      expect(guides.filter((guide) => !guide.cs.trim() || !guide.en.trim())).toEqual([])
    })

    it('value lists equal the schema enums they load into', () => {
      expect(enumValues('activities', 'sport')).toEqual([...Object.values($Enums.SportPreset), 'custom'])
      expect(enumValues('add_ons', 'unit')).toEqual(Object.values($Enums.ChargeUnit))
      expect(enumValues('opening_exceptions', 'kind')).toEqual(Object.values($Enums.OpeningExceptionKind))
      expect(enumValues('closures', 'reason_kind')).toEqual(Object.values($Enums.ClosureReasonKind))
      expect(enumValues('customer_groups', 'join_rule')).toEqual(Object.values($Enums.GroupJoinRule))
      expect(enumValues('customer_groups', 'validity_kind')).toEqual(Object.values($Enums.GroupValidityKind))
      expect(enumValues('price_lists', 'unit')).toEqual(Object.values($Enums.PriceUnit))
      expect(enumValues('company', 'country')).toEqual(Object.values($Enums.Country))
      expect(enumValues('customers', 'language')).toEqual(Object.values($Enums.Language))
      expect(enumValues('consents', 'kind')).toEqual(Object.values($Enums.ConsentKind))
      expect(enumValues('centre_settings', 'check_in_mode')).toEqual(Object.values($Enums.CheckInMode))
      expect(enumValues('number_series', 'kind')).toEqual(Object.values($Enums.BillingDocumentKind))
      expect(Object.keys(CURRENCY_DECIMALS)).toEqual(Object.values($Enums.Currency))
    })
  })

  describe('parseMoney', () => {
    it.each([
      ['1234.50', 123450],
      ['1234.5', 123450],
      ['1234', 123400],
      ['0.01', 1],
      ['0', 0],
      ['-0.00', 0],
      ['-12.34', -1234],
      ['21474836.47', 2147483647],
    ])('%s is %i minor units', (text, minor) => {
      expect(parseMoney(text, 2)).toBe(minor)
    })

    it('stays exact where a float would not', () => {
      // 0.1 + 0.2 and 1.15 * 100 are the classic float failures.
      expect(0.1 + 0.2).not.toBe(0.3)
      expect((parseMoney('0.1', 2) as number) + (parseMoney('0.2', 2) as number)).toBe(parseMoney('0.3', 2))
      expect(parseMoney('1.15', 2)).toBe(115)
      expect(parseMoney('4.35', 2)).toBe(435)
    })

    it.each([
      '1234,50',
      '1 234.50',
      '1,234.50',
      '12.',
      '.50',
      '+12.00',
      '1e3',
      'abc',
      '',
      '--1',
      '0x10',
      '21474836.48',
    ])('%p is refused as MONEY_INVALID', (text) => {
      expect(parseMoney(text, 2)).toEqual({ code: 'MONEY_INVALID', column: null, severity: 'blocker' })
    })

    it('more decimals than the currency allows is a blocker', () => {
      expect(parseMoney('12.345', 2)).toEqual({ code: 'MONEY_TOO_MANY_DECIMALS', column: null, severity: 'blocker' })
      expect(parseMoney('12.500', 2)).toEqual({ code: 'MONEY_TOO_MANY_DECIMALS', column: null, severity: 'blocker' })
    })
  })

  describe('validateRow', () => {
    it('normalises by type: trimmed text, minor units, absent empties', () => {
      expect(
        validateRow(
          fileOf('customers'),
          {
            ...CUSTOMER,
            first_name: '  Jana ',
            email: '',
            date_of_birth: '1990-02-28',
            created_at: '2026-01-01T10:00',
          },
          CTX,
        ),
      ).toEqual({
        normalized: {
          id: 'c-1',
          first_name: 'Jana',
          last_name: 'Tester',
          date_of_birth: '1990-02-28',
          created_at: '2026-01-01T10:00',
        },
        problems: [],
      })
    })

    it('a formula-like or injection-like value stays text', () => {
      const { normalized, problems } = validateRow(fileOf('customers'), { id: '=1+1', last_name: '<b>x</b>' }, CTX)
      expect(problems).toEqual([])
      expect(normalized).toEqual({ id: '=1+1', last_name: '<b>x</b>' })
    })

    it('required cell: missing, empty or blank', () => {
      const expected = [{ code: 'VALUE_REQUIRED', column: 'id', severity: 'blocker' }]
      expect(validateRow(fileOf('customers'), {}, CTX).problems).toEqual(expected)
      expect(validateRow(fileOf('customers'), { id: '' }, CTX).problems).toEqual(expected)
      expect(validateRow(fileOf('customers'), { id: '   ' }, CTX).problems).toEqual(expected)
    })

    it.each([
      // file, column, cell, base row, expected code
      ['customers', 'id', 'x'.repeat(201), {}, 'TEXT_TOO_LONG'],
      ['customers', 'first_name', 'x'.repeat(101), CUSTOMER, 'TEXT_TOO_LONG'],
      ['customers', 'first_name', 'a\u0000b', CUSTOMER, 'TEXT_INVALID'],
      ['customers', 'date_of_birth', '2026-02-30', CUSTOMER, 'DATE_INVALID'],
      ['customers', 'date_of_birth', '2025-02-29', CUSTOMER, 'DATE_INVALID'],
      ['customers', 'date_of_birth', '1.2.1990', CUSTOMER, 'DATE_INVALID'],
      ['customers', 'date_of_birth', '2026-13-01', CUSTOMER, 'DATE_INVALID'],
      ['customers', 'created_at', '2026-01-01', CUSTOMER, 'INSTANT_INVALID'],
      ['customers', 'created_at', '2026-01-01 10:00', CUSTOMER, 'INSTANT_INVALID'],
      ['customers', 'created_at', '2026-01-01T24:00', CUSTOMER, 'INSTANT_INVALID'],
      ['customers', 'created_at', '2026-02-30T10:00', CUSTOMER, 'INSTANT_INVALID'],
      ['customers', 'created_at', '2026-01-01T10:00:00', CUSTOMER, 'INSTANT_INVALID'],
      ['customers', 'created_at', '2026-01-01T10:00+15:00', CUSTOMER, 'INSTANT_INVALID'],
      ['customers', 'language', 'de', CUSTOMER, 'VALUE_NOT_ALLOWED'],
      ['consents', 'granted', 'yes', CONSENT, 'BOOL_INVALID'],
      [
        'opening_hours',
        'weekday',
        '8',
        { id: 's', valid_from: '2026-01-01', opens_at: '08:00', closes_at: '20:00' },
        'INT_OUT_OF_RANGE',
      ],
      [
        'opening_hours',
        'weekday',
        '1.5',
        { id: 's', valid_from: '2026-01-01', opens_at: '08:00', closes_at: '20:00' },
        'INT_INVALID',
      ],
      [
        'opening_hours',
        'opens_at',
        '25:00',
        { id: 's', valid_from: '2026-01-01', weekday: '1', closes_at: '20:00' },
        'TIME_INVALID',
      ],
      [
        'opening_hours',
        'closes_at',
        '24:01',
        { id: 's', valid_from: '2026-01-01', weekday: '1', opens_at: '08:00' },
        'TIME_INVALID',
      ],
      ['activities', 'offered_minutes', '60;x', { id: 'a', name: 'Tenis' }, 'INT_INVALID'],
      ['activities', 'offered_minutes', '60;0', { id: 'a', name: 'Tenis' }, 'INT_OUT_OF_RANGE'],
      [
        'billing_documents',
        'pdf_file',
        '../secret.pdf',
        { id: 'd', number: '1', kind: 'receipt', total: '1.00', issued_at: '2026-01-01T10:00' },
        'FILE_NAME_INVALID',
      ],
      [
        'billing_documents',
        'pdf_file',
        'a\\b.pdf',
        { id: 'd', number: '1', kind: 'receipt', total: '1.00', issued_at: '2026-01-01T10:00' },
        'FILE_NAME_INVALID',
      ],
      ['credit_balances', 'balance', '-1.00', { customer_id: 'c-1', as_of: '2026-01-01' }, 'CREDIT_NEGATIVE'],
      ['add_ons', 'price', '-1.00', { id: 'x', activity_id: 'a', name: 'Míč', unit: 'per_booking' }, 'MONEY_NEGATIVE'],
      ['add_ons', 'price', '1,50', { id: 'x', activity_id: 'a', name: 'Míč', unit: 'per_booking' }, 'MONEY_INVALID'],
    ])('%s.%s %p answers its code', (file, column, cell, base, code) => {
      const { problems } = validateRow(fileOf(file), { ...base, [column]: cell }, CTX)
      expect(problems.map((problem) => [problem.code, problem.column])).toEqual([[code, column]])
    })

    it('every value shape that is allowed loads', () => {
      const { normalized, problems } = validateRow(
        fileOf('opening_hours'),
        { id: 's', valid_from: '2024-02-29', weekday: '7', opens_at: '00:00', closes_at: '24:00' },
        CTX,
      )
      expect(problems).toEqual([])
      expect(normalized).toEqual({ id: 's', valid_from: '2024-02-29', weekday: 7, opens_at: 0, closes_at: 1440 })

      expect(validateRow(fileOf('activities'), { id: 'a', name: 'T', offered_minutes: '60; 90' }, CTX)).toEqual({
        normalized: { id: 'a', name: 'T', offered_minutes: [60, 90] },
        problems: [],
      })
      expect(
        validateRow(
          fileOf('past_payments'),
          { id: 'p', customer_id: 'c', paid_at: '2026-01-01T10:00:00.5Z', amount: '-5.00' },
          CTX,
        ),
      ).toEqual({
        normalized: { id: 'p', customer_id: 'c', paid_at: '2026-01-01T10:00:00.5Z', amount: -500 },
        problems: [],
      })
      expect(
        validateRow(fileOf('customers'), { ...CUSTOMER, created_at: '2026-01-01T10:00:30+01:00' }, CTX).problems,
      ).toEqual([])
    })

    it('a problem names a code and a column, never the value', () => {
      const canary = 'jana.canary@example.com'
      const { problems } = validateRow(
        fileOf('customers'),
        { ...CUSTOMER, date_of_birth: canary, card_token: canary },
        CTX,
      )
      expect(JSON.stringify(problems)).not.toContain(canary)
    })

    describe('unknown columns', () => {
      it.each(['password_hash', 'card_token', 'iban'])('%s is refused in a row, whatever the class', (column) => {
        const blocker = [{ code: 'COLUMN_UNKNOWN', column, severity: 'blocker' }]
        expect(validateRow(fileOf('customers'), { ...CUSTOMER, [column]: 'x' }, CTX).problems).toEqual(blocker)
        expect(validateRow(fileOf('consents'), { ...CONSENT, [column]: 'x' }, CTX).problems).toEqual(blocker)
      })

      it.each(['password_hash', 'card_token'])('%s is refused in the header', (column) => {
        expect(validateHeader(fileOf('customers'), ['id', column])).toEqual([
          { code: 'COLUMN_UNKNOWN', column, severity: 'blocker' },
        ])
      })

      it('a duplicated column and a missing required one are refused', () => {
        expect(validateHeader(fileOf('customers'), ['last_name', 'last_name'])).toEqual([
          { code: 'COLUMN_DUPLICATED', column: 'last_name', severity: 'blocker' },
          { code: 'COLUMN_MISSING', column: 'id', severity: 'blocker' },
        ])
      })

      it('only the columns of the declaration pass, in any order', () => {
        const names = fileOf('customers').columns.map((column) => column.name)
        expect(validateHeader(fileOf('customers'), [...names].reverse())).toEqual([])
      })
    })

    describe('BOM', () => {
      it('is tolerated in the header', () => {
        expect(validateHeader(fileOf('customers'), ['﻿id', 'last_name'])).toEqual([])
      })

      it('is tolerated on the first column of a row', () => {
        expect(validateRow(fileOf('customers'), { '﻿id': 'c-1', last_name: 'T' }, CTX)).toEqual({
          normalized: { id: 'c-1', last_name: 'T' },
          problems: [],
        })
      })
    })

    describe('currency', () => {
      const credit = { customer_id: 'c-1', balance: '10.00', as_of: '2026-01-01' }

      it('the same as the centre passes', () => {
        expect(validateRow(fileOf('credit_balances'), { ...credit, currency: 'CZK' }, CTX).problems).toEqual([])
      })

      it('a currency column that differs is a blocker, even on a class S file', () => {
        expect(validateRow(fileOf('credit_balances'), { ...credit, currency: 'EUR' }, CTX).problems).toEqual([
          { code: 'CURRENCY_MISMATCH', column: 'currency', severity: 'blocker' },
        ])
        expect(
          validateRow(
            fileOf('past_payments'),
            { id: 'p', customer_id: 'c', paid_at: '2026-01-01T10:00', amount: '1.00', currency: 'EUR' },
            CTX,
          ).problems,
        ).toEqual([{ code: 'CURRENCY_MISMATCH', column: 'currency', severity: 'blocker' }])
      })
    })

    describe('severity by class', () => {
      it('class M blocks, class S skips', () => {
        expect(validateRow(fileOf('customers'), { ...CUSTOMER, date_of_birth: 'x' }, CTX).problems[0]?.severity).toBe(
          'blocker',
        )
        expect(validateRow(fileOf('consents'), { ...CONSENT, given_at: 'x' }, CTX).problems[0]?.severity).toBe('skip')
      })

      it('too many decimals blocks even on a class S file', () => {
        const { problems } = validateRow(
          fileOf('past_payments'),
          { id: 'p', customer_id: 'c', paid_at: '2026-01-01T10:00', amount: '1.234' },
          CTX,
        )
        expect(problems).toEqual([{ code: 'MONEY_TOO_MANY_DECIMALS', column: 'amount', severity: 'blocker' }])
      })

      it('a booking is class M while upcoming, class S once past', () => {
        const bad = { ends_at: 'x' }
        expect(validateRow(fileOf('bookings'), { ...PAST_BOOKING, ...bad }, CTX).problems[0]?.severity).toBe('skip')
        expect(
          validateRow(fileOf('bookings'), { ...PAST_BOOKING, ...bad, status: 'upcoming', paid_amount: '0' }, CTX)
            .problems[0]?.severity,
        ).toBe('blocker')
      })

      it('a booking status nobody knows is blocker STATUS_UNKNOWN', () => {
        expect(validateRow(fileOf('bookings'), { ...PAST_BOOKING, status: 'zaplaceno' }, CTX).problems).toEqual([
          { code: 'STATUS_UNKNOWN', column: 'status', severity: 'blocker' },
        ])
      })
    })

    describe('paid_amount', () => {
      it('is required on an upcoming booking', () => {
        expect(validateRow(fileOf('bookings'), { ...PAST_BOOKING, status: 'upcoming' }, CTX).problems).toEqual([
          { code: 'VALUE_REQUIRED', column: 'paid_amount', severity: 'blocker' },
        ])
      })

      it('is not required on any other status', () => {
        for (const status of ['played', 'cancelled', 'no_show', 'on_hold']) {
          expect(validateRow(fileOf('bookings'), { ...PAST_BOOKING, status }, CTX).problems).toEqual([])
        }
      })
    })
  })

  describe('validateFileSet', () => {
    it('only customers is required, beside the manifest', () => {
      expect(FORMAT_FILES.filter((file) => file.requiredFile).map((file) => file.file)).toEqual(['customers'])
      expect(validateFileSet(['manifest.json', 'customers.csv'])).toEqual([])
      expect(validateFileSet(['manifest.json'])).toEqual([
        { code: 'FILE_MISSING', column: 'customers.csv', severity: 'blocker' },
      ])
      expect(validateFileSet(['customers.csv'])).toEqual([
        { code: 'FILE_MISSING', column: 'manifest.json', severity: 'blocker' },
      ])
    })

    it('every declared file and the PDF folder are allowed, and nothing else', () => {
      const all = ['manifest.json', 'billing_pdfs', ...FORMAT_FILES.map((file) => csvFileName(file.file))]
      expect(validateFileSet(all)).toEqual([])
      expect(validateFileSet([...all, 'health_records.csv'])).toEqual([
        { code: 'FILE_UNKNOWN', column: 'health_records.csv', severity: 'blocker' },
      ])
    })
  })

  describe('validateManifest', () => {
    const valid = JSON.parse(rendered('templates/manifest.json')) as Record<string, unknown>

    it('the published template is valid', () => {
      expect(validateManifest(valid)).toEqual({ manifest: valid, problems: [] })
    })

    it('control totals may be absent', () => {
      const { controlTotals: _totals, ...rest } = valid
      expect(validateManifest(rest)).toEqual({ manifest: { ...rest, controlTotals: {} }, problems: [] })
      expect(validateManifest({ ...rest, controlTotals: { customers: 12 } }).problems).toEqual([])
    })

    it.each([null, [], 'text', 1])('%p is not a manifest', (json) => {
      expect(validateManifest(json)).toEqual({
        manifest: null,
        problems: [{ code: 'MANIFEST_NOT_AN_OBJECT', column: null, severity: 'blocker' }],
      })
    })

    it.each([
      'formatVersion',
      'sourceLabel',
      'exportedAt',
      'cutoverAt',
      'defaultVatBp',
      'actingStaffMemberId',
      'fullExport',
    ])('%s is required', (field) => {
      const { [field]: _dropped, ...rest } = valid
      expect(validateManifest(rest)).toEqual({
        manifest: null,
        problems: [{ code: 'MANIFEST_FIELD_MISSING', column: field, severity: 'blocker' }],
      })
    })

    it.each([
      ['exportedAt', '2026-01-01'],
      ['cutoverAt', 'tomorrow'],
      ['defaultVatBp', 10001],
      ['defaultVatBp', '2100'],
      ['actingStaffMemberId', 'someone'],
      ['fullExport', 'yes'],
      ['sourceLabel', ' '],
      ['formatVersion', '1'],
      ['controlTotals', []],
    ])('%s %p is invalid', (field, value) => {
      expect(validateManifest({ ...valid, [field]: value }).problems).toEqual([
        { code: 'MANIFEST_FIELD_INVALID', column: field, severity: 'blocker' },
      ])
    })

    it('a money total is text, never a float', () => {
      expect(validateManifest({ ...valid, controlTotals: { totalCredit: 12.5 } }).problems).toEqual([
        { code: 'MANIFEST_FIELD_INVALID', column: 'controlTotals.totalCredit', severity: 'blocker' },
      ])
    })

    it('unknown fields are refused, at both levels', () => {
      expect(validateManifest({ ...valid, apiKey: 'x', controlTotals: { rogue: 1 } }).problems).toEqual([
        { code: 'MANIFEST_FIELD_UNKNOWN', column: 'apiKey', severity: 'blocker' },
        { code: 'MANIFEST_FIELD_UNKNOWN', column: 'controlTotals.rogue', severity: 'blocker' },
      ])
    })

    it('another format version is refused', () => {
      expect(validateManifest({ ...valid, formatVersion: 2 }).problems).toEqual([
        { code: 'MANIFEST_VERSION_UNSUPPORTED', column: 'formatVersion', severity: 'blocker' },
      ])
    })
  })

  describe('renderTemplates', () => {
    it('docs/import equals renderTemplates()', () => {
      // Git may check text out with CRLF on Windows; the declaration renders LF.
      const onDisk = new Map(
        // The runbook is the operator's, written by hand beside what the format renders.
        walk(DOCS_DIR)
          .filter((path) => !path.endsWith('runbook.md'))
          .map((path) => [
            relative(DOCS_DIR, path).replaceAll('\\', '/'),
            readFileSync(path, 'utf8').replaceAll('\r\n', '\n'),
          ]),
      )
      const all = renderTemplates()
      expect([...onDisk.keys()].sort()).toEqual([...all.keys()].sort())
      for (const [path, content] of all) {
        expect([path, onDisk.get(path)]).toEqual([path, content])
      }
    })

    it('a template holds the header and no data', () => {
      expect(renderTemplates().get('templates/credit_balances.csv')).toEqual('customer_id,balance,currency,as_of\n')
    })

    it('a template passes its own header check', () => {
      for (const file of FORMAT_FILES) {
        const header = rendered(`templates/${csvFileName(file.file)}`)
          .trim()
          .split(',')
        expect(validateHeader(file, header)).toEqual([])
      }
    })

    it('each guide names every file and column', () => {
      for (const guide of ['field-guide.cs.md', 'field-guide.en.md']) {
        const text = rendered(guide)
        for (const file of FORMAT_FILES) {
          expect(text).toContain(`## ${csvFileName(file.file)}`)
          expect(file.columns.filter((column) => !text.includes(`\`${column.name}\``))).toEqual([])
        }
      }
    })
  })
})
