import { parse } from 'csv-parse/sync'
import { Workbook } from 'exceljs'
import { encode } from 'iconv-lite'
import { parsePhoneNumberFromString } from 'libphonenumber-js'
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { adapt } from '../../src/import/adapt/adapt'
import { AdaptError, parseProfile } from '../../src/import/adapt/profile'
import { csvFileName, FORMAT_FILES } from '../../src/import/format/format'
import { validateManifest } from '../../src/import/format/manifest'
import { validateFileSet, validateHeader, validateRow } from '../../src/import/format/validate-row'

const FIXTURE = resolve(__dirname, '../fixtures/import/fake-centre')
const SOURCE = join(FIXTURE, 'source')
const CANONICAL = join(FIXTURE, 'canonical')
const PROFILE = join(FIXTURE, 'profile.json')
const CTX = { currency: 'CZK' } as const
const EXPECTED_ROWS = JSON.parse(readFileSync(join(FIXTURE, 'expected/rows.json'), 'utf8')) as Record<string, number>

interface Defect {
  code: string
  severity: string
  layer: string
  file: string
  row: number
  id: string
  column: string
}

const readDefects = (): Defect[] => {
  const section =
    readFileSync(join(FIXTURE, 'defects.md'), 'utf8').split('## Defects')[1]?.split('## Not rows')[0] ?? ''
  return section
    .split('\n')
    .filter((line) => line.startsWith('| ') && !line.startsWith('| Code') && !line.startsWith('| ---'))
    .map((line) => {
      const [code = '', severity = '', layer = '', file = '', row = '', id = '', column = ''] = line
        .split('|')
        .slice(1)
        .map((cell) => cell.trim())
      return { code, severity, layer, file, row: Number(row), id, column }
    })
}

const readRows = (file: string): Record<string, string>[] =>
  parse<Record<string, string>>(readFileSync(join(CANONICAL, csvFileName(file))), { columns: true })

const problemKey = (file: string, row: number, code: string, column: string | null, severity: string): string =>
  [file, row, code, column ?? '', severity].join(' / ')

describe('adapt', () => {
  let work: string

  beforeEach(() => {
    work = mkdtempSync(join(tmpdir(), 'bts-adapt-'))
  })

  afterEach(() => {
    rmSync(work, { recursive: true, force: true })
  })

  const refusal = async (options: Parameters<typeof adapt>[0]): Promise<AdaptError> => {
    const error: unknown = await adapt(options).then(
      () => new Error('adapt did not refuse'),
      (err: unknown) => err,
    )
    expect(error).toBeInstanceOf(AdaptError)
    return error as AdaptError
  }

  /** A folder and profile of one small Windows-1250 CSV source, for what the big fixture cannot show. */
  const smallSource = (csv: string, columns: Record<string, unknown>) => {
    const dir = join(work, 'in')
    cpSync(join(SOURCE, 'manifest.json'), join(dir, 'manifest.json'), { recursive: true })
    writeFileSync(join(dir, 'lide.csv'), encode(csv, 'windows-1250'))
    const profile = join(work, 'profile.json')
    writeFileSync(
      profile,
      JSON.stringify({
        decimalComma: true,
        dateFormats: ['d.M.yyyy'],
        files: [
          {
            target: 'customers',
            source: { file: 'lide.csv', encoding: 'windows-1250', delimiter: ';' },
            columns: { id: { from: 'Id' }, ...columns },
          },
        ],
      }),
    )
    return { profile, in: dir, out: join(work, 'out') }
  }

  describe('the fixture', () => {
    it('fixture source becomes canonical exactly', async () => {
      const out = join(work, 'out')
      const { rows } = await adapt({ profile: PROFILE, in: SOURCE, out })

      expect(rows).toEqual(EXPECTED_ROWS)
      expect(readdirSync(out).sort()).toEqual(readdirSync(CANONICAL).sort())
      for (const name of readdirSync(CANONICAL)) {
        expect(readFileSync(join(out, name), 'utf8')).toEqual(readFileSync(join(CANONICAL, name), 'utf8'))
      }
    }, 120_000)

    it('is about 300 customers and 3 000 bookings', () => {
      expect(EXPECTED_ROWS.customers).toBeGreaterThanOrEqual(300)
      expect(EXPECTED_ROWS.customers).toBeLessThan(350)
      expect(EXPECTED_ROWS.bookings).toBeGreaterThanOrEqual(3000)
      expect(EXPECTED_ROWS.bookings).toBeLessThan(3100)
    })

    it('canonical is a folder the format accepts: its file set, its manifest and its headers', () => {
      const names = readdirSync(CANONICAL)
      expect(validateFileSet(names)).toEqual([])
      expect(validateManifest(JSON.parse(readFileSync(join(CANONICAL, 'manifest.json'), 'utf8'))).problems).toEqual([])
      for (const file of FORMAT_FILES.filter((candidate) => names.includes(csvFileName(candidate.file)))) {
        const [header = ''] = readFileSync(join(CANONICAL, csvFileName(file.file)), 'utf8').split('\n')
        expect(validateHeader(file, header.split(','))).toEqual([])
      }
    })

    it('canonical passes validateRow except the listed defects', () => {
      const names = readdirSync(CANONICAL)
      const found: string[] = []
      for (const file of FORMAT_FILES.filter((candidate) => names.includes(csvFileName(candidate.file)))) {
        readRows(file.file).forEach((row, index) => {
          for (const problem of validateRow(file, row, CTX).problems) {
            found.push(problemKey(file.file, index + 1, problem.code, problem.column, problem.severity))
          }
        })
      }
      const listed = readDefects()
        .filter((defect) => defect.layer === 'format')
        .map((defect) => problemKey(defect.file, defect.row, defect.code, defect.column, defect.severity))

      expect(found.sort()).toEqual(listed.sort())
    })

    it('every defect row is where defects.md says, and no loading row names a removed one', () => {
      const defects = readDefects()
      expect(defects.length).toBeGreaterThan(30)
      const removed = new Set<string>()
      for (const defect of defects) {
        const row = readRows(defect.file)[defect.row - 1]
        expect(row?.id ?? row?.customer_id).toEqual(defect.id)
        if (defect.layer !== 'live' && ['blocker', 'skip'].includes(defect.severity)) {
          removed.add(`${defect.file}/${defect.id}`)
        }
      }
      const defectRows = new Set(defects.map((defect) => `${defect.file}/${String(defect.row)}`))
      for (const [file, column] of [
        ['bookings', 'customer_id'],
        ['credit_balances', 'customer_id'],
        ['debts', 'customer_id'],
        ['passes', 'customer_id'],
        ['visits', 'booking_id'],
        ['past_payments', 'booking_id'],
      ] as const) {
        const target = column === 'customer_id' ? 'customers' : 'bookings'
        readRows(file).forEach((row, index) => {
          if (!defectRows.has(`${file}/${String(index + 1)}`)) {
            expect(removed.has(`${target}/${row[column] ?? ''}`)).toBe(false)
          }
        })
      }
    })

    it('holds nothing but invented contacts', () => {
      for (const row of readRows('customers')) {
        expect(['', 'neni-to-mail'].includes(row.email ?? '') || row.email?.endsWith('@example.com')).toBe(true)
        const phone = row.phone ?? ''
        expect(['', '123'].includes(phone) || parsePhoneNumberFromString(phone, 'CZ')?.isValid()).toBe(true)
      }
    })
  })

  describe('value maps', () => {
    it('unmapped value refused, naming file, row and column, no value', async () => {
      const options = smallSource('Id;Příjmení;Jazyk\nK1;Vzorný;Česky\nK2;Vzorná;Klingonsky\n', {
        last_name: { from: 'Příjmení' },
        language: { from: 'Jazyk', map: { Česky: 'cs' } },
      })

      const error = await refusal(options)

      expect(error.code).toEqual('VALUE_UNMAPPED')
      expect(error.message).toEqual(
        'lide.csv, row 3, column "Jazyk": the value is not in the map of customers.language.',
      )
      expect(error.message).not.toContain('Klingonsky')
      expect(error.message).not.toContain('Vzorná')
    })

    it('leaves no file behind when it refuses', async () => {
      const options = smallSource('Id;Jazyk\nK1;Klingonsky\n', { language: { from: 'Jazyk', map: { Česky: 'cs' } } })

      await refusal(options)

      expect(readdirSync(options.out)).toEqual([])
    })

    it('a map is not reached through an inherited name', async () => {
      const options = smallSource('Id;Jazyk\nK1;constructor\n', { language: { from: 'Jazyk', map: { Česky: 'cs' } } })

      expect((await refusal(options)).code).toEqual('VALUE_UNMAPPED')
    })

    it('an empty cell stays empty unless the map names it', async () => {
      const options = smallSource('Id;Jazyk\nK1;\n', { language: { from: 'Jazyk', map: { Česky: 'cs' } } })

      await adapt(options)

      expect(readFileSync(join(options.out, 'customers.csv'), 'utf8')).toEqual('id,language\nK1,\n')
    })
  })

  describe('cells', () => {
    it('reads Windows-1250, a fixed value, a decimal comma, grouping and day-first dates', async () => {
      const options = smallSource('Id;Příjmení;Narozen\nK1;Příkladná ;1.2.1990\n', {
        last_name: { from: 'Příjmení' },
        language: { value: 'cs' },
        date_of_birth: { from: 'Narozen' },
      })

      await adapt(options)

      expect(readFileSync(join(options.out, 'customers.csv'), 'utf8')).toEqual(
        'id,last_name,language,date_of_birth\nK1,Příkladná,cs,1990-02-01\n',
      )
    })

    it('a cell that fits no format is left for check, not guessed', async () => {
      const options = smallSource('Id;Narozen\nK1;loni\n', { date_of_birth: { from: 'Narozen' } })

      await adapt(options)

      expect(readFileSync(join(options.out, 'customers.csv'), 'utf8')).toEqual('id,date_of_birth\nK1,loni\n')
    })
  })

  describe('what must not ride along', () => {
    it('a password column in the source never leaves adapt', async () => {
      const out = join(work, 'out')
      expect(readFileSync(join(SOURCE, 'zakaznici.csv'), 'latin1')).toContain('fake-hash-')
      expect(readFileSync(join(SOURCE, 'zakaznici.csv'), 'latin1')).toContain('fake-card-token-')

      await adapt({ profile: PROFILE, in: SOURCE, out })

      for (const name of readdirSync(out)) {
        const text = readFileSync(join(out, name), 'utf8')
        expect(text).not.toContain('fake-hash-')
        expect(text).not.toContain('fake-card-token-')
      }
    }, 120_000)

    it('a profile cannot map one through', async () => {
      const options = smallSource('Id;Heslo\nK1;x\n', { password_hash: { from: 'Heslo' } })

      const error = await refusal(options)

      expect(error.code).toEqual('PROFILE_INVALID')
      expect(error.message).toEqual('customers: "password_hash" is not a column of the format.')
    })
  })

  describe('files', () => {
    const profileNaming = (name: string): string => {
      const options = smallSource('Id\nK1\n', {})
      const json = JSON.parse(readFileSync(options.profile, 'utf8')) as { files: { source: { file: string } }[] }
      const [first] = json.files
      if (first) {
        first.source.file = name
      }
      writeFileSync(options.profile, JSON.stringify(json))
      return options.profile
    }

    it.each([['../secret.csv'], ['..\\secret.csv'], ['/etc/passwd'], ['C:\\secret.csv'], ['..'], ['a:stream']])(
      'path traversal in a named file refused: %s',
      async (name) => {
        const profile = profileNaming(name)

        const error = await refusal({ profile, in: join(work, 'in'), out: join(work, 'out') })

        expect(error.code).toEqual('FILE_NOT_ALLOWED')
        expect(existsSync(join(work, 'out'))).toBe(false)
      },
    )

    it('a file the profile names but the folder lacks is refused', async () => {
      const profile = profileNaming('neni.csv')

      const error = await refusal({ profile, in: join(work, 'in'), out: join(work, 'out') })

      expect(error.code).toEqual('SOURCE_MISSING')
      expect(error.message).toEqual('neni.csv is not a file in the input folder.')
    })

    it('oversized file refused', async () => {
      const options = smallSource(`Id\n${'K1\n'.repeat(1000)}`, {})

      const error = await refusal({ ...options, maxFileBytes: 2000 })

      expect(error.code).toEqual('FILE_TOO_LARGE')
      expect(error.message).toEqual('lide.csv is larger than the limit of 2000 bytes.')
    })

    it('a folder holding files already is refused, so nothing stale can be staged', async () => {
      const options = smallSource('Id\nK1\n', {})
      cpSync(join(options.in, 'manifest.json'), join(options.out, 'manifest.json'), { recursive: true })

      expect((await refusal(options)).code).toEqual('OUT_NOT_EMPTY')
    })

    it('a manifest the format refuses stops it, naming the field and no value', async () => {
      const options = smallSource('Id\nK1\n', {})
      writeFileSync(join(options.in, 'manifest.json'), JSON.stringify({ formatVersion: 1, heslo: 'tajne' }))

      const error = await refusal(options)

      expect(error.code).toEqual('MANIFEST_INVALID')
      expect(error.message).toContain('MANIFEST_FIELD_UNKNOWN heslo')
      expect(error.message).not.toContain('tajne')
    })
  })

  describe('corrupt sources', () => {
    const workbookOptions = (bytes: Buffer) => {
      const dir = join(work, 'in')
      cpSync(join(SOURCE, 'manifest.json'), join(dir, 'manifest.json'), { recursive: true })
      writeFileSync(join(dir, 'evidence.xlsx'), bytes)
      const profile = join(work, 'profile.json')
      writeFileSync(
        profile,
        JSON.stringify({
          files: [
            { target: 'customers', source: { file: 'evidence.xlsx', sheet: 'Lidé' }, columns: { id: { from: 'Id' } } },
          ],
        }),
      )
      return { profile, in: dir, out: join(work, 'out') }
    }

    it('corrupt XLSX fails cleanly: bytes that are no workbook', async () => {
      const error = await refusal(workbookOptions(Buffer.from('tohle není sešit, Testovský '.repeat(100))))

      expect(error.code).toEqual('SOURCE_UNREADABLE')
      expect(error.message).toEqual('evidence.xlsx is not a readable workbook.')
      expect(existsSync(join(work, 'out'))).toBe(false)
    })

    it('corrupt XLSX fails cleanly: a workbook cut in half', async () => {
      const whole = readFileSync(join(SOURCE, 'evidence.xlsx'))

      const error = await refusal(workbookOptions(whole.subarray(0, Math.floor(whole.length / 2))))

      expect(error.code).toEqual('SOURCE_UNREADABLE')
    })

    it('corrupt XLSX fails cleanly: a workbook with garbage in the middle', async () => {
      const damaged = Buffer.from(readFileSync(join(SOURCE, 'evidence.xlsx')))
      damaged.fill(0x41, Math.floor(damaged.length / 4), Math.floor(damaged.length / 2))

      const error = await refusal(workbookOptions(damaged))

      expect(error.code).toEqual('SOURCE_UNREADABLE')
    })

    it('a workbook that unpacks far past the limit is refused', async () => {
      const workbook = new Workbook()
      const sheet = workbook.addWorksheet('Lidé')
      for (let row = 0; row < 20_000; row += 1) {
        sheet.addRow(['stejná buňka', 'stejná buňka', 'stejná buňka'])
      }
      const bytes = Buffer.from(await workbook.xlsx.writeBuffer())

      const error = await refusal({ ...workbookOptions(bytes), maxFileBytes: bytes.length + 1000 })

      expect(error.code).toEqual('FILE_TOO_LARGE')
      expect(error.message).toEqual('evidence.xlsx unpacks to more than the limit allows.')
    }, 60_000)

    it('a sheet the workbook lacks is refused by name', async () => {
      const error = await refusal(workbookOptions(readFileSync(join(SOURCE, 'evidence.xlsx'))))

      expect(error.code).toEqual('SHEET_MISSING')
      expect(error.message).toEqual('evidence.xlsx has no sheet "Lidé".')
    }, 60_000)

    it('a broken CSV record names the line and no cell', async () => {
      const options = smallSource('Id;Příjmení\nK1;Vzorný\nK2;Vzorná;navíc\n', { last_name: { from: 'Příjmení' } })

      const error = await refusal(options)

      expect(error.code).toEqual('SOURCE_UNREADABLE')
      expect(error.message).toEqual('lide.csv could not be read at line 3 (CSV_RECORD_INCONSISTENT_FIELDS_LENGTH).')
      expect(error.message).not.toContain('Vzorná')
    })
  })

  describe('the profile', () => {
    it.each([
      ['no files', {}, 'The profile needs a list of "files".'],
      [
        'an unknown setting, such as a transform function',
        { files: [{ target: 'customers', transform: 'x' }] },
        'files[0]: "transform" is not a profile setting.',
      ],
      ['an unknown target', { files: [{ target: 'hesla' }] }, 'files[0]: "target" is not a file of the format.'],
      [
        'a required column with no mapping',
        { files: [{ target: 'customers', source: { file: 'a.xlsx', sheet: 's' }, columns: {} }] },
        'customers: required column "id" has no mapping.',
      ],
      [
        'both a source column and a fixed value',
        {
          files: [
            { target: 'customers', source: { file: 'a.xlsx', sheet: 's' }, columns: { id: { from: 'a', value: 'b' } } },
          ],
        },
        'customers, id: name exactly one of "from" and "value".',
      ],
      [
        'a CSV with no encoding',
        { files: [{ target: 'customers', source: { file: 'a.csv', delimiter: ';' }, columns: {} }] },
        'customers: a CSV source needs a known "encoding" and a "delimiter".',
      ],
      [
        'a date format it cannot read',
        {
          dateFormats: ['den měsíc'],
          files: [{ target: 'customers', source: { file: 'a.xlsx', sheet: 's' }, columns: { id: { from: 'a' } } }],
        },
        'customers: a date format is not readable.',
      ],
      [
        'one file filled twice',
        {
          files: [
            { target: 'customers', source: { file: 'a.xlsx', sheet: 's' }, columns: { id: { from: 'a' } } },
            { target: 'customers', source: { file: 'b.xlsx', sheet: 's' }, columns: { id: { from: 'a' } } },
          ],
        },
        'customers: only one source may fill a file.',
      ],
    ])('refuses %s', (_name, json, message) => {
      expect(() => parseProfile(json)).toThrow(new AdaptError('PROFILE_INVALID', message))
    })
  })
})
