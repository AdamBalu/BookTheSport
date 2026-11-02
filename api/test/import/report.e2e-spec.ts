import { INestApplicationContext } from '@nestjs/common'
import { CellValue, Workbook } from 'exceljs'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { seedDefaultBookingRules } from '../../prisma/seed/booking.seed'
import { seedCatalogue } from '../../prisma/seed/catalogue.seed'
import { CENTRE_IDS, seedCentres } from '../../prisma/seed/centres.seed'
import { seedIdentities } from '../../prisma/seed/identities.seed'
import { AppConfigService } from '../../src/config/app-config.service'
import { DocumentBytes } from '../../src/documents/document-bytes.service'
import { ImportCliModule } from '../../src/import/cli/import-cli.module'
import { ImportCliTask } from '../../src/import/cli/import-cli.task'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { createTestTaskContext } from '../create-app'
import { inCentre } from '../utils/centre.utils'
import { changeManifest, fixtureCopy, folderOf, importHarness, removeFolder } from '../utils/import.utils'
import { createSupportGrant, deleteSupportGrants } from '../utils/support.utils'

const JIH = CENTRE_IDS.jih
const OUT_DIR = mkdtempSync(join(tmpdir(), 'bts-report-'))
const HEADER = 'id,first_name,last_name,email,phone,customer_number,created_at,last_visit_at'
const BOOKING_HEADER = 'id,customer_id,resource_id,activity_id,starts_at,ends_at,status,amount,paid_amount'
const CUTOVER = '2030-03-23T22:00:00+01:00'
/** From the fixture: names, e-mails and phones, none of which may reach a report, the console or a log. */
const CANARIES = [
  'Božena',
  'Modelová',
  'bozena.modelova.1@example.com',
  '700 000 001',
  'lucie.smyslena.306@example.com',
  'Smyšlená',
  'Šárka',
  'sarka.testovska.308@example.com',
  '+420700000308',
  'FAKE-POUKAZ',
]

const cellText = (value: CellValue): string => (typeof value === 'string' ? value : JSON.stringify(value ?? ''))

/** Every sheet of the file as text, and every cell that isn't a plain string. */
const readWorkbook = async (path: string) => {
  const workbook = new Workbook()
  await workbook.xlsx.readFile(path)
  const notText: string[] = []
  const sheets = workbook.worksheets.map((sheet) => {
    const rows: string[][] = []
    sheet.eachRow((row) => {
      const cells: string[] = []
      row.eachCell({ includeEmpty: true }, (cell) => {
        if (typeof cell.value !== 'string' && cell.value !== null) notText.push(cell.address)
        cells.push(cellText(cell.value))
      })
      rows.push(cells)
    })
    return { name: sheet.name, rows }
  })
  return { sheets, notText }
}

/** Data migration design §6, §17.2: six sheets a centre can act on, with no person's value in them, nor in the logs. */
describe('The import report', () => {
  let context: INestApplicationContext
  let db: ExtendedPrismaClient
  let harness: ReturnType<typeof importHarness>
  let staffId: string
  const folders: string[] = []

  const stageAndCheck = async (dir: string) => {
    folders.push(dir)
    changeManifest(dir, { actingStaffMemberId: staffId })
    const grantId = await createSupportGrant(db, 'active', { centreId: JIH })
    const { batchId } = await harness.stage({ centreSlug: 'jih', grantId, dir })
    const result = await harness.check({ batchId, outDir: OUT_DIR })
    return { batchId, grantId, result, ...(await readWorkbook(result.reportPath)) }
  }
  const setLanguage = (defaultLanguage: 'cs' | 'en') =>
    db.centre.update({ where: { id: JIH }, data: { defaultLanguage } })
  const sheet = (sheets: { name: string; rows: string[][] }[], name: string): string[][] => {
    const found = sheets.find((candidate) => candidate.name === name)
    if (!found) throw new Error(`No sheet ${name}`)
    return found.rows
  }
  const flat = (rows: string[][]): string => rows.map((row) => row.join('\t')).join('\n')
  const afterRow = (rows: string[][], label: string): string =>
    rows.find((row) => row[0]?.startsWith(label))?.[1] ?? 'missing'

  beforeAll(async () => {
    ;({ context, db } = await createTestTaskContext(ImportCliModule))
    harness = importHarness(context)
    await seedCentres(db)
    await seedIdentities(db)
    await db.centre.update({ where: { id: JIH }, data: { status: 'prelive' } })
    await seedCatalogue(db)
    await seedDefaultBookingRules(db)
    const staff = await inCentre(db, JIH, (tx) =>
      tx.staffMember.findFirstOrThrow({ where: { centreId: JIH, role: 'centre_admin', deactivatedAt: null } }),
    )
    staffId = staff.id
  }, 120_000)

  afterEach(async () => {
    jest.restoreAllMocks()
    await inCentre(db, JIH, async (tx) => {
      await tx.$executeRaw`DELETE FROM import_staging."row" WHERE centre_id = ${JIH}::uuid`
      await tx.importBatch.deleteMany({ where: { centreId: JIH } })
      await tx.importSource.deleteMany({ where: { centreId: JIH } })
      await tx.document.deleteMany({ where: { centreId: JIH, kind: 'import_report' } })
    })
    await deleteSupportGrants(db)
    await db.centre.update({ where: { id: JIH }, data: { status: 'prelive' } })
    await setLanguage('cs')
    folders.splice(0).forEach(removeFolder)
  })

  afterAll(async () => {
    rmSync(OUT_DIR, { recursive: true, force: true })
    await context.close()
  })

  describe('the sheets', () => {
    it('in Czech, with the verdict in one line and rows grouped under one heading', async () => {
      const { sheets, result } = await stageAndCheck(fixtureCopy())

      expect(sheets.map((found) => found.name)).toEqual([
        'Souhrn',
        'Co opravit',
        'Co se nepřenese',
        'Upozornění',
        'Peníze',
        'Po spuštění',
      ])
      const summary = sheet(sheets, 'Souhrn')
      expect(summary[0]).toEqual([`Lze spustit: ne, ${String(result.blockerCount)} věcí k opravě`])
      expect(summary[1]).toEqual([`Řádků, které se nepřenesou a je třeba je potvrdit: ${String(result.skipCount)}`])
      expect(summary.find((row) => row[0] === 'Soubor')).toEqual([
        'Soubor',
        'Řádků',
        'Nové',
        'Převzaté',
        'Upravené',
        'Beze změny',
        'Nepřenese se',
        'Blokuje',
      ])
      expect(summary.find((row) => row[0] === 'customers')?.[1]).toBe('327')

      const fix = flat(sheet(sheets, 'Co opravit'))
      expect(fix).toContain('NAME_MISSING\tChybí jméno. Doplňte ho, nebo řádek odstraňte.\t1')
      expect(fix).toContain('customers\t317\tK-BEZ-JMENA\tlast_name')
      expect(fix).toContain('bookings\t3014\tB-PREKRYV-1\tstarts_at\tPřekrývá se s řádkem 3015.')
      expect(fix).toContain('bookings\t3016\tB-KURT-NENI\tresource_id\tKurt ')
      expect(flat(sheet(sheets, 'Co se nepřenese'))).toContain('HOLD_NOT_MOVED\tRezervace čeká na platbu.')
      expect(flat(sheet(sheets, 'Upozornění'))).toContain('PHONE_INVALID\tTelefon nejde přečíst.')
      expect(flat(sheet(sheets, 'Upozornění'))).toContain('FILE_NOT_LOADABLE_YET')
    }, 120_000)

    it('in English when that is the centre’s language', async () => {
      await setLanguage('en')
      const { sheets, result } = await stageAndCheck(fixtureCopy())

      expect(sheets.map((found) => found.name)).toEqual([
        'Summary',
        'Fix before import',
        'Will not be moved',
        'Worth knowing',
        'Money',
        'After go-live',
      ])
      expect(sheet(sheets, 'Summary')[0]).toEqual([`Can run: no, ${String(result.blockerCount)} things to fix`])
      expect(flat(sheet(sheets, 'Fix before import'))).toContain(
        'NAME_MISSING\tThe name is missing. Add it or remove the row.\t1',
      )
      expect(flat(sheet(sheets, 'Fix before import'))).not.toContain('Chybí')
    }, 120_000)

    it('a clean folder can run', async () => {
      const { sheets, result } = await stageAndCheck(
        folderOf({ customers: `${HEADER}\nK1,Jana,Nová,,,,,\n` }, { cutoverAt: CUTOVER }),
      )
      expect(result).toMatchObject({ blockerCount: 0, skipCount: 0 })
      expect(sheet(sheets, 'Souhrn')[0]).toEqual(['Lze spustit: ano'])
      expect(sheet(sheets, 'Co opravit')).toEqual([['Nic.']])
    })

    it('money: source totals beside the old system’s figures, a pending file not loaded', async () => {
      const { sheets } = await stageAndCheck(fixtureCopy())
      const money = sheet(sheets, 'Peníze')
      const credit = money.find((row) => row[0] === 'Kredit')
      expect(credit?.[2]).toMatch(/^\d+\.\d{2}$/)
      expect(credit?.[3]).toBe('22135.50')
      const vouchers = money.find((row) => row[0] === 'Zbývající hodnota poukazů')
      expect(vouchers?.[2]).toBe('tato verze zatím nenahraje')
      expect(['sedí', 'nesedí']).toContain(credit?.[4])
      const paid = money.find((row) => row[0] === 'Zaplaceno za budoucí rezervace')
      expect(paid?.[1]).toMatch(/^\d+\.\d{2}$/)
    }, 120_000)

    it('a total the centre gave none of says so', async () => {
      const { sheets } = await stageAndCheck(
        folderOf({ customers: `${HEADER}\nK1,Jana,Nová,,,,,\n` }, { cutoverAt: CUTOVER, controlTotals: {} }),
      )
      expect(sheet(sheets, 'Peníze').find((row) => row[0] === 'Zákazníci')?.[4]).toBe('nezávisle nepotvrzeno')
    })

    it('someone erased here is a count, with no line of their own', async () => {
      const dir = () =>
        folderOf({ customers: `${HEADER}\nK-SMAZANY,Jana,Nová,,,,,\nK2,Petr,Starý,,,,,\n` }, { cutoverAt: CUTOVER })
      const first = await stageAndCheck(dir())
      const { sourceId } = await inCentre(db, JIH, (tx) =>
        tx.importBatch.findUniqueOrThrow({ where: { id: first.batchId } }),
      )
      await inCentre(db, JIH, (tx) =>
        tx.importTombstone.create({
          data: { centreId: JIH, sourceId, kind: 'external_id', hash: harness.tombstone(JIH, sourceId, 'K-SMAZANY') },
        }),
      )
      const { sheets } = await stageAndCheck(dir())
      expect(flat(sheet(sheets, 'Souhrn'))).toContain(
        '1 lidí bylo u nás smazáno na jejich žádost, proto se znovu nepřenesou.',
      )
      expect(flat(sheets.flatMap((found) => found.rows))).not.toContain('K-SMAZANY')
      await inCentre(db, JIH, (tx) => tx.importTombstone.deleteMany({ where: { centreId: JIH } }))
    })
  })

  describe('After go-live', () => {
    it('counts what the jobs will do, by each job’s own rule', async () => {
      const { sheets } = await stageAndCheck(
        folderOf(
          {
            centre_settings: 'reminder_lead_hours,anonymise_after_months\n24,36\n',
            customers: [
              HEADER,
              'K1,Jana,Nová,jana@example.com,+420700000111,,2020-01-01T10:00,2030-03-01T10:00',
              'K2,Petr,Starý,,+420700000111,,2020-01-01T10:00,2030-03-01T10:00',
              'K3,Ema,Malá,ema@example.com,,,2020-01-01T10:00,2020-02-01T10:00',
              'K4,Ota,Bílý,ota@example.com,,,2020-01-01T10:00,2020-02-01T10:00',
              '',
            ].join('\n'),
            customer_groups:
              'id,name,sort_order,join_rule,validity_kind\nG1,Studenti,1,desk_verified,document\nG2,Klub,2,manual,permanent\n',
            group_memberships: [
              'customer_id,group_id,valid_from,valid_until',
              'K1,G1,2029-09-01,2030-04-07',
              'K2,G1,2029-09-01,2030-08-01',
              'K3,G1,2029-09-01,2030-03-28',
              'K1,G2,2029-09-01,2030-04-01',
              '',
            ].join('\n'),
            activities: 'id,name\nAKT,Aktivita\n',
            resources: 'id,name,activity_id,sort_order\nKURT,Kurt,AKT,1\n',
            bookings: [
              BOOKING_HEADER,
              'B1,K1,KURT,AKT,2030-03-24T10:00,2030-03-24T11:00,upcoming,100.00,0.00',
              'B2,K2,KURT,AKT,2030-03-24T12:00,2030-03-24T13:00,upcoming,100.00,0.00',
              'B3,K1,KURT,AKT,2030-03-25T15:00,2030-03-25T16:00,upcoming,100.00,0.00',
              'B5,K1,KURT,AKT,2030-03-25T18:00,2030-03-25T19:00,upcoming,100.00,0.00',
              'B4,K1,KURT,AKT,2030-04-20T15:00,2030-04-20T16:00,upcoming,100.00,0.00',
              'R1,K4,KURT,AKT,2030-03-01T15:00,2030-03-01T16:00,played,100.00,',
              '',
            ].join('\n'),
            debts:
              'id,customer_id,amount,due_at,kind\nD1,K1,50.00,2030-03-01T10:00,charge\nD2,K2,50.00,2030-05-01T10:00,charge\n',
          },
          { cutoverAt: CUTOVER },
        ),
      )
      const after = sheet(sheets, 'Po spuštění')
      // B3 and B5 fall within 24 h + the 24 h lead. B1 starts inside its lead of the cutover, its date of booking when the file
      // has none, so its customer was told then; B2's customer has no e-mail; B4 is weeks away.
      expect(afterRow(after, 'Připomínky')).toBe('2')
      // The document group only: K1's ends in the 11 to 28 days the job's first 14 days reach. K3's is too soon for any notice.
      expect(afterRow(after, 'Upozornění na konec')).toBe('1')
      // K3 only: K4 has a booking inside the period, K1 and K2 a recent visit.
      expect(afterRow(after, 'Profily')).toBe('1')
      expect(afterRow(after, 'Zákazníci, kterým')).toBe('1')
      expect(afterRow(after, 'Dvojice')).toBe('1')
      expect(afterRow(after, 'Zákazníci bez e-mailu')).toBe('1')
    })
  })

  describe('personal values', () => {
    it('canary: no fixture name, e-mail or phone in the XLSX or the logs', async () => {
      const written: string[] = []
      const capture = (chunk: unknown): boolean => {
        written.push(String(chunk))
        return true
      }
      const dir = fixtureCopy()
      folders.push(dir)
      changeManifest(dir, { actingStaffMemberId: staffId })
      const grant = await createSupportGrant(db, 'active', { centreId: JIH })
      const { batchId } = await harness.stage({ centreSlug: 'jih', grantId: grant, dir })
      jest.spyOn(process.stdout, 'write').mockImplementation(capture)
      jest.spyOn(process.stderr, 'write').mockImplementation(capture)
      await harness.inCls(() =>
        context.get(ImportCliTask).execute({ command: 'check', flags: { batch: batchId, out: OUT_DIR } }),
      )
      jest.restoreAllMocks()

      const path = join(OUT_DIR, `import-report-${batchId}.xlsx`)
      const { sheets } = await readWorkbook(path)
      const everything = `${flat(sheets.flatMap((found) => found.rows))}\n${written.join('')}`
      expect(written.join('')).toContain('Blockers:')
      expect(sheets.length).toBe(6)
      for (const canary of CANARIES) expect(everything).not.toContain(canary)
    }, 120_000)

    it('no formula cell, =1+1 stays text', async () => {
      const { sheets, notText } = await stageAndCheck(
        folderOf(
          { customers: `${HEADER}\n=1+1,,,,,,,\n"=HYPERLINK(""http://example.com"",""x"")",,,,,,,\n` },
          { cutoverAt: CUTOVER },
        ),
      )
      expect(notText).toEqual([])
      const fix = sheet(sheets, 'Co opravit')
      expect(fix.some((row) => row[2] === '=1+1')).toBe(true)
    })

    it('a control character in a source id cannot break the file', async () => {
      const { sheets } = await stageAndCheck(
        folderOf({ customers: `${HEADER}\nK\u00011,,,,,,,\n` }, { cutoverAt: CUTOVER }),
      )
      expect(flat(sheet(sheets, 'Co opravit'))).toContain('K?1')
    })
  })

  describe('the document', () => {
    const documentOf = async (batchId: string) => {
      const batch = await inCentre(db, JIH, (tx) =>
        tx.importBatch.findUniqueOrThrow({ where: { id: batchId }, include: { reportDocument: true } }),
      )
      if (!batch.reportDocument) throw new Error('No report document')
      return batch.reportDocument
    }

    it('is an internal import_report kept 120 days, with the same bytes as the working copy', async () => {
      const { batchId, result } = await stageAndCheck(
        folderOf({ customers: `${HEADER}\nK1,Jana,Nová,,,,,\n` }, { cutoverAt: CUTOVER }),
      )
      const document = await documentOf(batchId)
      expect(document).toMatchObject({
        kind: 'import_report',
        sensitivity: 'internal',
        subjectProfileId: null,
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      })
      const days = Math.round((document.retainUntil?.getTime() ?? 0) / 86_400_000 - Date.now() / 86_400_000)
      expect(days).toBeGreaterThanOrEqual(119)
      expect(days).toBeLessThanOrEqual(120)
      const stored = await context.get(DocumentBytes).read(document.storageKey)
      expect(stored.equals(readFileSync(result.reportPath))).toBe(true)
    })

    it('a second check replaces it: row and bytes', async () => {
      const { batchId } = await stageAndCheck(
        folderOf({ customers: `${HEADER}\nK1,Jana,Nová,,,,,\n` }, { cutoverAt: CUTOVER }),
      )
      const first = await documentOf(batchId)
      await harness.check({ batchId, outDir: OUT_DIR })
      const second = await documentOf(batchId)
      expect(second.id).not.toBe(first.id)
      expect(await inCentre(db, JIH, (tx) => tx.document.count({ where: { id: first.id } }))).toBe(0)
      await expect(context.get(DocumentBytes).exists(first.storageKey)).resolves.toBe(false)
    })

    it('corrupt report dir fails cleanly: the batch stays as it was and no document is left', async () => {
      const dir = folderOf({ customers: `${HEADER}\nK1,Jana,Nová,,,,,\n` }, { cutoverAt: CUTOVER })
      folders.push(dir)
      changeManifest(dir, { actingStaffMemberId: staffId })
      const grant = await createSupportGrant(db, 'active', { centreId: JIH })
      const { batchId } = await harness.stage({ centreSlug: 'jih', grantId: grant, dir })
      const notADir = join(OUT_DIR, 'a-file')
      writeFileSync(notADir, 'x')

      await expect(harness.check({ batchId, outDir: notADir })).rejects.toMatchObject({ code: 'REPORT_NOT_WRITTEN' })

      const batch = await inCentre(db, JIH, (tx) => tx.importBatch.findUniqueOrThrow({ where: { id: batchId } }))
      expect(batch).toMatchObject({ status: 'staged', reportDocumentId: null, reportSha256: null, checkedAt: null })
      expect(
        await inCentre(db, JIH, (tx) => tx.document.count({ where: { centreId: JIH, kind: 'import_report' } })),
      ).toBe(0)
    })

    it('the report never reaches the import store', async () => {
      const { batchId } = await stageAndCheck(
        folderOf({ customers: `${HEADER}\nK1,Jana,Nová,,,,,\n` }, { cutoverAt: CUTOVER }),
      )
      const files = readdirSync(join(context.get(AppConfigService).importStoreDir, batchId))
      expect(files.filter((name) => name.endsWith('.xlsx'))).toEqual([])
    })
  })
})
