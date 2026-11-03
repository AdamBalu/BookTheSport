import { INestApplicationContext } from '@nestjs/common'
import { Workbook } from 'exceljs'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { seedCentres } from '../../prisma/seed/centres.seed'
import { seedIdentities } from '../../prisma/seed/identities.seed'
import { AppConfigService } from '../../src/config/app-config.service'
import { PaymentsPersonalData } from '../../src/customer-data/steps/payments-personal-data'
import { DocumentBytes } from '../../src/documents/document-bytes.service'
import { PDF_BYTES_MAX } from '../../src/import/check/row-pass'
import { ImportCliModule } from '../../src/import/cli/import-cli.module'
import { IMPORT_STATUS_SETTLE_MS } from '../../src/import/revert/revert.service'
import { IMPORT_STEPS } from '../../src/import/steps/import-steps'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { formatNumber, numberMatcher } from '../../src/sales/billing/number-pattern'
import { NumberSeriesService } from '../../src/sales/billing/number-series.service'
import { TenantDb } from '../../src/tenancy/tenant-db.service'
import { createTestTaskContext } from '../create-app'
import { inCentre } from '../utils/centre.utils'
import { stagedRows } from '../utils/import.utils'
import {
  commitHarness,
  csv,
  customersCsv,
  FreshCentre,
  freshCentre,
  loadableFixture,
  profileOf,
  writesOf,
} from '../utils/import-commit.utils'
import { eraseProfile } from '../utils/import-erasure.utils'

const HEADER = 'id,number,kind,customer_id,order_id,total,currency,issued_at,pdf_file'
const PDF = Buffer.from('%PDF-1.4 invented for a test\n')
const SERIES = (receipt: string) =>
  csv(
    'kind,pattern,year,start_number',
    `receipt,${receipt},2030,1`,
    'invoice,F{YYYY}-{NNNN},2030,1',
    'credit_note,O{YYYY}-{NNNN},2030,1',
  )
const CUSTOMERS = customersCsv({ id: 'K1', last_name: 'Modelová', email: 'k1@example.test' })

/** Data migration design §3.3 stage F, §7.6, §10.3, §12, plan P8: documents keep their number; the series go on above it. */
describe('Commit: billing documents and the closing stage', () => {
  let context: INestApplicationContext
  let db: ExtendedPrismaClient
  let harness: ReturnType<typeof commitHarness>
  let bytes: DocumentBytes

  const folderWith = (
    rows: readonly string[],
    pdfs: Readonly<Record<string, Buffer>> = {},
    series: string = SERIES('U{YYYY}{NNNNN}'),
  ): string => {
    const dir = harness.folder({ customers: CUSTOMERS, number_series: series, billing_documents: csv(HEADER, ...rows) })
    if (Object.keys(pdfs).length > 0) mkdirSync(join(dir, 'billing_pdfs'))
    for (const [name, content] of Object.entries(pdfs)) writeFileSync(join(dir, 'billing_pdfs', name), content)
    return dir
  }

  const documentsOf = (centreId: string) =>
    inCentre(db, centreId, (tx) =>
      tx.billingDocument.findMany({ where: { centreId }, orderBy: { number: 'asc' }, include: { document: true } }),
    )

  const nextOf = (centreId: string, kind: 'receipt' | 'invoice' | 'credit_note' = 'receipt') =>
    inCentre(db, centreId, async (tx) => tx.numberSeries.findFirstOrThrow({ where: { centreId, kind } }))

  const problemsOf = async (centre: FreshCentre, batchId: string) => {
    const rows = await stagedRows(db, centre.id, batchId)
    return rows
      .filter(({ file }) => file === 'billing_documents')
      .map(({ external_id: id, plan, problems }) => ({ id, plan, codes: problems?.map(({ code }) => code) ?? [] }))
  }

  beforeAll(async () => {
    ;({ context, db } = await createTestTaskContext(ImportCliModule, seedCentres, [
      { provide: IMPORT_STATUS_SETTLE_MS, useValue: 0 },
    ]))
    await seedIdentities(db)
    harness = commitHarness(context, db)
    bytes = context.get(DocumentBytes)
  }, 120_000)

  afterAll(async () => {
    harness.cleanup()
    await context.close()
  })

  it('number kept: no series, no order, its own retention, nothing for the worker to render', async () => {
    const centre = await freshCentre(db)
    await harness.commitFolder(
      centre,
      folderWith([
        'D1,U202900007,receipt,K1,OBJ-1,320.00,CZK,2029-11-11T12:00,',
        'D2,U202900008,credit_note,,,-120.50,CZK,2029-11-12T12:00,',
      ]),
    )
    const [first, second] = await documentsOf(centre.id)
    const profile = await profileOf(db, centre.id, 'K1')
    expect(first).toMatchObject({
      number: 'U202900007',
      kind: 'receipt',
      totalMinor: 32000,
      currency: 'CZK',
      numberSeriesId: null,
      orderId: null,
      paymentId: null,
      refundId: null,
      subjectProfileId: profile.id,
      documentId: null,
      buyer: null,
      snapshot: null,
      vatBreakdown: [],
      language: 'cs',
      testMode: false,
    })
    expect(first?.renderedAt).toEqual(expect.any(Date))
    expect(first?.issuedAt.toISOString()).toBe('2029-11-11T11:00:00.000Z')
    expect(first?.retainUntil?.toISOString().slice(0, 10)).toBe('2039-12-31')
    expect(second).toMatchObject({
      number: 'U202900008',
      kind: 'credit_note',
      totalMinor: -12050,
      subjectProfileId: null,
    })
    const pending = await inCentre(db, centre.id, (tx) =>
      tx.billingDocument.count({ where: { centreId: centre.id, renderedAt: null } }),
    )
    expect(pending).toBe(0)
  }, 60_000)

  it('a PDF comes over as a Document with its bytes, under the row id, encrypted copy untouched', async () => {
    const centre = await freshCentre(db)
    await harness.commitFolder(
      centre,
      folderWith(
        [
          'D1,U202900001,invoice,K1,,320.00,CZK,2029-11-11T12:00,doklad.pdf',
          'D2,U202900002,receipt,,,1.00,CZK,2029-11-11T12:00,nikoho.pdf',
        ],
        { 'doklad.pdf': PDF, 'nikoho.pdf': PDF },
      ),
    )
    const [named, nobody] = await documentsOf(centre.id)
    expect(named?.documentId).toBe(named?.id)
    expect(named?.document).toMatchObject({
      kind: 'invoice_pdf',
      sensitivity: 'personal',
      subjectProfileId: named?.subjectProfileId,
      contentType: 'application/pdf',
      byteSize: PDF.length,
      storageKey: `${centre.id}/${named?.id ?? ''}.pdf`,
    })
    expect(named?.document?.retainUntil?.toISOString().slice(0, 10)).toBe('2039-12-31')
    expect(await bytes.read(named?.document?.storageKey ?? '')).toEqual(PDF)
    expect(nobody?.document).toMatchObject({ kind: 'receipt_pdf', sensitivity: 'internal', subjectProfileId: null })
  }, 60_000)

  it('path traversal refused: the row is a skip and nothing is read', async () => {
    const centre = await freshCentre(db)
    const outside = join(context.get(AppConfigService).importStoreDir, '..', 'mimo.pdf')
    const { batchId } = await harness.commitFolder(
      centre,
      folderWith([
        `D1,U202900001,receipt,,,1.00,CZK,2029-11-11T12:00,../../mimo.pdf`,
        `D2,U202900002,receipt,,,1.00,CZK,2029-11-11T12:00,a\\b.pdf`,
        `D3,U202900003,receipt,,,1.00,CZK,2029-11-11T12:00,..`,
      ]),
    )
    expect(await problemsOf(centre, batchId)).toEqual([
      { id: 'D1', plan: 'skip', codes: ['FILE_NAME_INVALID'] },
      { id: 'D2', plan: 'skip', codes: ['FILE_NAME_INVALID'] },
      { id: 'D3', plan: 'skip', codes: ['FILE_NAME_INVALID'] },
    ])
    expect(await documentsOf(centre.id)).toEqual([])
    expect(existsSync(outside)).toBe(false)
  }, 60_000)

  it('oversized PDF refused, a missing one and one that is no PDF too: skips, with the others loaded', async () => {
    const centre = await freshCentre(db)
    const { batchId } = await harness.commitFolder(
      centre,
      folderWith(
        [
          'D1,U202900001,receipt,,,1.00,CZK,2029-11-11T12:00,velky.pdf',
          'D2,U202900002,receipt,,,1.00,CZK,2029-11-11T12:00,chybi.pdf',
          'D3,U202900003,receipt,,,1.00,CZK,2029-11-11T12:00,obrazek.pdf',
          'D4,U202900004,receipt,,,1.00,CZK,2029-11-11T12:00,dobry.pdf',
          'D5,U202900005,receipt,,,1.00,CZK,2029-11-11T12:00,prazdny.pdf',
        ],
        {
          'velky.pdf': Buffer.concat([PDF, Buffer.alloc(PDF_BYTES_MAX)]),
          'obrazek.pdf': Buffer.from('<script>'),
          'dobry.pdf': PDF,
          'prazdny.pdf': Buffer.alloc(0),
        },
      ),
    )
    expect(await problemsOf(centre, batchId)).toEqual([
      { id: 'D1', plan: 'skip', codes: ['PDF_TOO_LARGE'] },
      { id: 'D2', plan: 'skip', codes: ['PDF_NOT_FOUND'] },
      { id: 'D3', plan: 'skip', codes: ['PDF_INVALID'] },
      { id: 'D4', plan: 'create', codes: [] },
      { id: 'D5', plan: 'skip', codes: ['PDF_INVALID'] },
    ])
    expect((await documentsOf(centre.id)).map(({ number }) => number)).toEqual(['U202900004'])
  }, 120_000)

  it('a total an int4 cannot hold is a skip, not a stopped commit', async () => {
    const centre = await freshCentre(db)
    const { batchId } = await harness.commitFolder(
      centre,
      folderWith(['D1,U202900001,invoice,,,21474836.48,CZK,2029-11-11T12:00,']),
    )
    expect(await problemsOf(centre, batchId)).toEqual([{ id: 'D1', plan: 'skip', codes: ['MONEY_INVALID'] }])
  }, 60_000)

  it('a number twice in the file: the first moves, and neither stops the commit', async () => {
    const centre = await freshCentre(db)
    const { batchId } = await harness.commitFolder(
      centre,
      folderWith([
        'D1,U202900001,receipt,,,1.00,CZK,2029-11-11T12:00,',
        'D2,U202900001,invoice,,,2.00,CZK,2029-11-11T12:00,',
      ]),
    )
    expect(await problemsOf(centre, batchId)).toEqual([
      { id: 'D1', plan: 'create', codes: [] },
      { id: 'D2', plan: 'skip', codes: ['DOCUMENT_NUMBER_REPEATED'] },
    ])
    expect(await documentsOf(centre.id)).toHaveLength(1)
  }, 60_000)

  it('a number three times, and another twice: only the first of each moves', async () => {
    const centre = await freshCentre(db)
    const { batchId } = await harness.prepare(
      centre,
      folderWith([
        'D1,U202900001,receipt,,,1.00,CZK,2029-11-11T12:00,',
        'D2,U202900002,receipt,,,1.00,CZK,2029-11-11T12:00,',
        'D3,U202900001,receipt,,,1.00,CZK,2029-11-11T12:00,',
        'D4,U202900002,receipt,,,1.00,CZK,2029-11-11T12:00,',
        'D5,U202900001,receipt,,,1.00,CZK,2029-11-11T12:00,',
      ]),
    )
    expect(await problemsOf(centre, batchId)).toEqual([
      { id: 'D1', plan: 'create', codes: [] },
      { id: 'D2', plan: 'create', codes: [] },
      { id: 'D3', plan: 'skip', codes: ['DOCUMENT_NUMBER_REPEATED'] },
      { id: 'D4', plan: 'skip', codes: ['DOCUMENT_NUMBER_REPEATED'] },
      { id: 'D5', plan: 'skip', codes: ['DOCUMENT_NUMBER_REPEATED'] },
    ])
  }, 60_000)

  describe('series next above the imported', () => {
    it('a pattern without a year, at its width', async () => {
      const centre = await freshCentre(db)
      await harness.commitFolder(
        centre,
        folderWith(
          ['D1,R-0099,receipt,,,1.00,CZK,2029-11-11T12:00,', 'D2,R-0045,receipt,,,1.00,CZK,2029-11-11T12:00,'],
          {},
          SERIES('R-{NNNN}'),
        ),
      )
      expect((await nextOf(centre.id)).nextNumber).toBe(100)
    }, 60_000)

    it('a number issued in the year of the series, and only that pattern moves', async () => {
      const centre = await freshCentre(db)
      await harness.commitFolder(
        centre,
        folderWith([
          'D1,U203000041,receipt,,,1.00,CZK,2030-01-11T12:00,',
          'D2,U202999999,receipt,,,1.00,CZK,2029-11-11T12:00,',
          'D3,X-000000900,receipt,,,1.00,CZK,2029-11-11T12:00,',
        ]),
      )
      expect(await nextOf(centre.id)).toMatchObject({ year: 2030, nextNumber: 42 })
      expect((await nextOf(centre.id, 'invoice')).nextNumber).toBe(1)
    }, 60_000)

    it('a later year than the series says, up to the cutover, moves it on to that year', async () => {
      const centre = await freshCentre(db)
      const series = SERIES('U{YYYY}{NNNNN}').replace('receipt,U{YYYY}{NNNNN},2030', 'receipt,U{YYYY}{NNNNN},2029')
      await harness.commitFolder(centre, folderWith(['D1,U203000005,receipt,,,1.00,CZK,2030-01-11T12:00,'], {}, series))
      expect(await nextOf(centre.id)).toMatchObject({ year: 2030, nextNumber: 6 })
    }, 60_000)

    it('the year of a number is the centre’s own: the first minutes of a year in Prague count as that year', async () => {
      const centre = await freshCentre(db)
      const { batchId } = await harness.commitFolder(
        centre,
        folderWith(['D1,U203000007,receipt,,,1.00,CZK,2030-01-01T00:30,']),
      )
      expect(await nextOf(centre.id)).toMatchObject({ year: 2030, nextNumber: 8 })
      expect(await problemsOf(centre, batchId)).toEqual([{ id: 'D1', plan: 'create', codes: [] }])
    }, 60_000)

    describe('a stray number loads, moves no series, and the report names its row', () => {
      const warningRows = async (path: string): Promise<string[]> => {
        const workbook = new Workbook()
        await workbook.xlsx.readFile(path)
        const rows: string[] = []
        workbook.getWorksheet('Upozornění')?.eachRow((row) => {
          rows.push((row.values as unknown[]).map(String).join('|'))
        })
        return rows
      }

      it.each([
        ['a year past the cutover, as its own date says', 'U209900001', '2099-01-11T12:00', 'U{YYYY}{NNNNN}'],
        ['a year its own date does not say', 'U209900001', '2030-01-11T12:00', 'U{YYYY}{NNNNN}'],
        ['the cutover’s year on a document of the year before', 'U203000050', '2029-11-11T12:00', 'U{YYYY}{NNNNN}'],
        ['undelimited, read as year 7000', 'U70001234', '2030-01-11T12:00', 'U{YYYY}{NNNNN}'],
        ['undelimited, read as a digit short', 'U20301234', '2030-01-11T12:00', 'U{YYYY}{NNNNN}'],
        ['a digit too many', 'U2030000009', '2030-01-11T12:00', 'U{YYYY}{NNNNN}'],
        ['no year in the pattern, too few digits', 'R-123', '2029-11-11T12:00', 'R-{NNNN}'],
        ['no year in the pattern, past its width', 'R-12345', '2029-11-11T12:00', 'R-{NNNN}'],
      ])(
        '%s',
        async (_name, number, issuedAt, pattern) => {
          const centre = await freshCentre(db)
          const dir = folderWith([`D1,${number},receipt,,,1.00,CZK,${issuedAt},`], {}, SERIES(pattern))
          const { batchId, report } = await harness.prepare(centre, dir)

          expect(report.blockerCount).toBe(0)
          expect(await problemsOf(centre, batchId)).toEqual([
            { id: 'D1', plan: 'create', codes: ['DOCUMENT_NUMBER_STRAY'] },
          ])
          const warnings = await warningRows(report.reportPath)
          expect(warnings.some((row) => row.includes('DOCUMENT_NUMBER_STRAY'))).toBe(true)
          expect(warnings.find((row) => row.includes('D1'))).toContain('billing_documents')

          await harness.commit({ batchId, reportSha8: report.reportSha8, acceptSkips: report.skipCount })
          expect(await nextOf(centre.id)).toMatchObject({ year: 2030, nextNumber: 1 })
          expect((await documentsOf(centre.id)).map((document) => document.number)).toEqual([number])
        },
        60_000,
      )

      it('a pattern the file brings is the one read, and a good number beside a stray still raises', async () => {
        const centre = await freshCentre(db)
        const { batchId } = await harness.commitFolder(
          centre,
          folderWith(
            [
              'D1,X-2099-001,receipt,,,1.00,CZK,2030-01-11T12:00,',
              'D2,X-2030-041,receipt,,,1.00,CZK,2030-01-11T12:00,',
            ],
            {},
            SERIES('X-{YYYY}-{NNN}'),
          ),
        )
        expect(await problemsOf(centre, batchId)).toEqual([
          { id: 'D1', plan: 'create', codes: ['DOCUMENT_NUMBER_STRAY'] },
          { id: 'D2', plan: 'create', codes: [] },
        ])
        expect(await nextOf(centre.id)).toMatchObject({ year: 2030, nextNumber: 42 })
      }, 60_000)

      it('an old year the series has left is no stray: it could not move it', async () => {
        const centre = await freshCentre(db)
        const { batchId } = await harness.commitFolder(
          centre,
          folderWith(['D1,U202800001,receipt,,,1.00,CZK,2029-01-11T12:00,']),
        )
        expect(await problemsOf(centre, batchId)).toEqual([{ id: 'D1', plan: 'create', codes: [] }])
      }, 60_000)

      it('a skipped row’s stray is named too; an erased person’s moves nothing and has no line', async () => {
        const centre = await freshCentre(db)
        const { batchId } = await harness.prepare(
          centre,
          folderWith([
            'D1,U209900001,receipt,,,1.00,CZK,2030-01-11T12:00,../x.pdf',
            'D2,U209900002,receipt,K1,,1.00,CZK,2030-01-11T12:00,',
          ]),
        )
        await inCentre(db, centre.id, async (tx) => {
          const { sourceId } = await tx.importBatch.findUniqueOrThrow({ where: { id: batchId } })
          await tx.importTombstone.create({
            data: {
              centreId: centre.id,
              sourceId,
              kind: 'external_id',
              hash: harness.tombstone(centre.id, sourceId, 'K1'),
            },
          })
        })
        const report = await harness.check({ batchId, outDir: harness.outDir })
        expect(await problemsOf(centre, batchId)).toEqual([
          { id: 'D1', plan: 'skip', codes: ['FILE_NAME_INVALID', 'DOCUMENT_NUMBER_STRAY'] },
          { id: 'D2', plan: 'tombstoned', codes: [] },
        ])
        await harness.commit({ batchId, reportSha8: report.reportSha8, acceptSkips: report.skipCount })
        expect(await nextOf(centre.id)).toMatchObject({ year: 2030, nextNumber: 1 })
      }, 60_000)
    })

    it('by the pattern, not the kind: a receipt printed in the invoice pattern moves the invoices', async () => {
      const centre = await freshCentre(db)
      await harness.commitFolder(centre, folderWith(['D1,F2030-0300,receipt,,,1.00,CZK,2030-01-11T12:00,']))
      expect((await nextOf(centre.id, 'invoice')).nextNumber).toBe(301)
    }, 60_000)

    it('a skipped document and an erased person’s still hold their numbers', async () => {
      const centre = await freshCentre(db)
      const { batchId } = await harness.prepare(
        centre,
        folderWith([
          'D1,U203000900,receipt,,,1.00,CZK,2030-01-11T12:00,../x.pdf',
          'D2,U203000010,receipt,K1,,1.00,CZK,2030-01-11T12:00,',
        ]),
      )
      await inCentre(db, centre.id, async (tx) => {
        const source = await tx.importBatch.findUniqueOrThrow({ where: { id: batchId }, select: { sourceId: true } })
        await tx.importTombstone.create({
          data: {
            centreId: centre.id,
            sourceId: source.sourceId,
            kind: 'external_id',
            hash: harness.tombstone(centre.id, source.sourceId, 'K1'),
          },
        })
      })
      const report = await harness.check({ batchId, outDir: harness.outDir })
      expect(await problemsOf(centre, batchId)).toEqual([
        { id: 'D1', plan: 'skip', codes: ['FILE_NAME_INVALID'] },
        { id: 'D2', plan: 'tombstoned', codes: [] },
      ])
      await harness.commit({ batchId, reportSha8: report.reportSha8, acceptSkips: report.skipCount })
      expect(await documentsOf(centre.id)).toEqual([])
      expect((await nextOf(centre.id)).nextNumber).toBe(901)
      const rows = await stagedRows(db, centre.id, batchId)
      expect(rows.find(({ external_id: id }) => id === 'D2')?.normalized).toEqual({
        number: 'U203000010',
        issued_at: '2030-01-11T11:00:00.000Z',
      })
    }, 60_000)

    describe('review of a4d6416a H1: an erasure after stage never loses a number, so a new document never reprints it', () => {
      /** K1 is a customer here, and the next export's highest receipt is K1's. */
      const erasedHolds = async () => {
        const centre = await freshCentre(db)
        await harness.commitFolder(centre, harness.folder({ customers: CUSTOMERS }))
        const profileId = (await profileOf(db, centre.id, 'K1')).id
        const dir = folderWith([
          'D1,U203000040,receipt,,,1.00,CZK,2030-01-11T12:00,',
          'D2,U203000041,receipt,K1,,1.00,CZK,2030-01-12T12:00,',
        ])
        return { centre, dir, erase: () => eraseProfile(context, harness, centre.id, profileId) }
      }

      /**
       * What a sale at the desk takes next, in the centre's own tenant transaction (its RLS picks the series): `next` reads
       * nothing but the transaction it is given.
       */
      const firstNewNumber = (centreId: string) =>
        harness.inCls(() =>
          context.get(TenantDb, { strict: false }).run(centreId, async (tx) => {
            const series = new NumberSeriesService(undefined as never, undefined as never, undefined as never)
            return (await series.next(tx, 'receipt', new Date('2030-03-24T10:00:00.000Z'), 'Europe/Prague')).number
          }),
        )

      const expectKept = async (centre: FreshCentre, batchId: string) => {
        expect((await documentsOf(centre.id)).map((document) => document.number)).toEqual(['U203000040'])
        expect(await nextOf(centre.id)).toMatchObject({ year: 2030, nextNumber: 42 })
        const kept = (await stagedRows(db, centre.id, batchId)).find(({ external_id: id }) => id === 'D2')
        // Nothing of K1 stays: no id, no amount, no kind; the number and its date name nobody.
        expect(kept).toMatchObject({
          plan: 'tombstoned',
          raw: { number: 'U203000041', issued_at: '2030-01-12T12:00', _erased: 'true' },
          normalized: { number: 'U203000041', issued_at: '2030-01-12T11:00:00.000Z' },
        })
        expect(Object.keys(kept?.raw ?? {}).sort()).toEqual(['_erased', 'issued_at', 'number'])
        expect(await firstNewNumber(centre.id)).toBe('U203000042')
      }

      it('erased before the first check', async () => {
        const { centre, dir, erase } = await erasedHolds()
        const { batchId } = await harness.stageFolder(centre, dir)
        await erase()

        const first = await harness.check({ batchId, outDir: harness.outDir })
        // A second check reads the row the first one left: still out, still holding its number.
        const report = await harness.check({ batchId, outDir: harness.outDir })

        expect([first.blockerCount, report.blockerCount, report.skipCount]).toEqual([0, 0, first.skipCount])
        expect(await problemsOf(centre, batchId)).toEqual([
          { id: 'D1', plan: 'create', codes: [] },
          { id: 'D2', plan: 'tombstoned', codes: [] },
        ])
        await harness.commit({ batchId, reportSha8: report.reportSha8, acceptSkips: report.skipCount })
        await expectKept(centre, batchId)
      }, 120_000)

      it('erased after the check: commit asks for a new one, which keeps the number', async () => {
        const { centre, dir, erase } = await erasedHolds()
        const { batchId, report } = await harness.prepare(centre, dir)
        await erase()
        await expect(
          harness.commit({ batchId, reportSha8: report.reportSha8, acceptSkips: report.skipCount }),
        ).rejects.toMatchObject({ code: 'REPORT_STALE' })

        const again = await harness.check({ batchId, outDir: harness.outDir })
        await harness.commit({ batchId, reportSha8: again.reportSha8, acceptSkips: again.skipCount })

        await expectKept(centre, batchId)
      }, 120_000)

      it('erased while a commit was half done, before its resume', async () => {
        const { centre, dir, erase } = await erasedHolds()
        const { batchId, report } = await harness.prepare(centre, dir)
        const input = { batchId, reportSha8: report.reportSha8, acceptSkips: report.skipCount }
        const documents = IMPORT_STEPS.find((step) => step.file === 'billing_documents')
        if (!documents) throw new Error('No billing documents step')
        jest.spyOn(documents, 'commit').mockRejectedValueOnce(new Error('injected'))
        await harness.commit(input).catch(() => undefined)
        // As a killed process leaves it, which resumes on its plans without a new check.
        await inCentre(db, centre.id, (tx) =>
          tx.importBatch.update({ where: { id: batchId }, data: { status: 'committing', failureCode: null } }),
        )
        await erase()

        await harness.commit(input)

        await expectKept(centre, batchId)
      }, 120_000)
    })

    it('a number too long for the series is no number of it', async () => {
      const centre = await freshCentre(db)
      await harness.commitFolder(
        centre,
        folderWith(
          [
            'D1,R-99999999999999,receipt,,,1.00,CZK,2029-11-11T12:00,',
            'D2,R-3000000000,receipt,,,1.00,CZK,2029-11-11T12:00,',
          ],
          {},
          SERIES('R-{NNNN}'),
        ),
      )
      expect((await nextOf(centre.id)).nextNumber).toBe(1)
    }, 60_000)

    it('the matcher reads what formatNumber prints, in any order of the tokens', () => {
      for (const pattern of ['D{YYYY}-{NNNNN}', '{NNN}/{YYYY}', 'a.b-c_d/{N}', '{YYYY}{NN}']) {
        const { regex, yearGroup, numberGroup } = numberMatcher(pattern)
        const found = new RegExp(regex.replaceAll('\\/', '/')).exec(formatNumber(pattern, 2030, 42))
        expect(found?.[numberGroup]).toMatch(/^0*42$/)
        if (yearGroup !== null) expect(found?.[yearGroup]).toBe('2030')
      }
    })
  })

  it('re-run writes nothing: the same folder again, with a PDF, all zero, series and file as they were', async () => {
    const centre = await freshCentre(db)
    const rows = ['D1,U203000005,invoice,K1,,320.00,CZK,2030-01-11T12:00,doklad.pdf']
    await harness.commitFolder(centre, folderWith(rows, { 'doklad.pdf': PDF }))
    const before = await nextOf(centre.id)
    const [document] = await documentsOf(centre.id)
    const again = await harness.commitFolder(centre, folderWith(rows, { 'doklad.pdf': PDF }))
    expect(writesOf(again.result)).toBe(0)
    expect(await documentsOf(centre.id)).toHaveLength(1)
    const after = await nextOf(centre.id)
    expect(after.nextNumber).toBe(before.nextNumber)
    expect(after.updatedAt).toEqual(before.updatedAt)
    expect((await documentsOf(centre.id))[0]?.updatedAt).toEqual(document?.updatedAt)
  }, 120_000)

  it('a changed row stays as it was issued, and says so', async () => {
    const centre = await freshCentre(db)
    await harness.commitFolder(centre, folderWith(['D1,U203000005,receipt,,,1.00,CZK,2030-01-11T12:00,']))
    const { batchId } = await harness.commitFolder(
      centre,
      folderWith(['D1,U203000005,receipt,,,9.00,CZK,2030-01-11T12:00,']),
    )
    expect(await problemsOf(centre, batchId)).toEqual([
      { id: 'D1', plan: 'unchanged', codes: ['HISTORY_CHANGED_KEPT'] },
    ])
    expect((await documentsOf(centre.id))[0]?.totalMinor).toBe(100)
  }, 120_000)

  it('a new source id for a number that is here adopts it and writes nothing', async () => {
    const centre = await freshCentre(db)
    await harness.commitFolder(centre, folderWith(['D1,U203000005,receipt,,,1.00,CZK,2030-01-11T12:00,']))
    const { batchId } = await harness.commitFolder(
      centre,
      folderWith(['JINE-ID,U203000005,receipt,,,1.00,CZK,2030-01-11T12:00,']),
    )
    expect(await problemsOf(centre, batchId)).toEqual([{ id: 'JINE-ID', plan: 'adopt', codes: [] }])
    expect(await documentsOf(centre.id)).toHaveLength(1)
  }, 120_000)

  it('restore keeps the higher value, and a revert takes the bytes with the rows', async () => {
    const centre = await freshCentre(db)
    const { batchId } = await harness.commitFolder(
      centre,
      folderWith(['D1,U203000900,invoice,K1,,1.00,CZK,2030-01-11T12:00,doklad.pdf'], { 'doklad.pdf': PDF }),
    )
    const [document] = await documentsOf(centre.id)
    const key = document?.document?.storageKey ?? ''
    expect(await bytes.exists(key)).toBe(true)
    expect((await nextOf(centre.id)).nextNumber).toBe(901)
    await harness.revert({ batchId })
    expect(await documentsOf(centre.id)).toEqual([])
    expect(await bytes.exists(key)).toBe(false)
    expect((await nextOf(centre.id)).nextNumber).toBe(901)
  }, 120_000)

  it('a run that stopped between file and row: its revert removes the file', async () => {
    const centre = await freshCentre(db)
    const { batchId, report } = await harness.prepare(
      centre,
      folderWith(['D1,U203000900,invoice,,,1.00,CZK,2030-01-11T12:00,doklad.pdf'], { 'doklad.pdf': PDF }),
    )
    const target = (await stagedRows(db, centre.id, batchId)).find(
      ({ file }) => file === 'billing_documents',
    )?.target_id
    const key = `${centre.id}/${target ?? ''}.pdf`
    // A number the check could not have seen stops the chunk after its file was written.
    await inCentre(db, centre.id, (tx) =>
      tx.billingDocument.create({
        data: {
          centreId: centre.id,
          number: 'U203000900',
          kind: 'invoice',
          totalMinor: 1,
          currency: 'CZK',
          vatBreakdown: [],
          language: 'cs',
          issuedAt: new Date('2030-01-11T11:00:00Z'),
          renderedAt: new Date('2030-01-11T11:00:00Z'),
        },
      }),
    )
    await expect(
      harness.commit({ batchId, reportSha8: report.reportSha8, acceptSkips: report.skipCount }),
    ).rejects.toMatchObject({ code: 'CHUNK_FAILED' })
    expect(await bytes.exists(key)).toBe(true)
    await harness.revert({ batchId })
    expect(await bytes.exists(key)).toBe(false)
  }, 120_000)

  it('a changed stored file stops the commit before anything is written of it', async () => {
    const centre = await freshCentre(db)
    const { batchId, report } = await harness.prepare(
      centre,
      folderWith(['D1,U203000900,invoice,,,1.00,CZK,2030-01-11T12:00,doklad.pdf'], { 'doklad.pdf': PDF }),
    )
    await inCentre(
      db,
      centre.id,
      (tx) =>
        tx.$executeRaw`UPDATE import_staging."row" SET normalized = normalized || '{"_pdf_sha256":"00"}'::jsonb
                     WHERE batch_id = ${batchId}::uuid AND file = 'billing_documents'`,
    )
    await expect(
      harness.commit({ batchId, reportSha8: report.reportSha8, acceptSkips: report.skipCount }),
    ).rejects.toMatchObject({ code: 'CHUNK_FAILED' })
    expect(await documentsOf(centre.id)).toEqual([])
  }, 60_000)

  describe('the customer', () => {
    const importTwo = async () => {
      const centre = await freshCentre(db)
      await harness.commitFolder(
        centre,
        folderWith(
          [
            'D1,U201000005,invoice,K1,,320.00,CZK,2010-01-11T12:00,stary.pdf',
            'D2,U203000005,invoice,K1,,320.00,CZK,2030-01-11T12:00,novy.pdf',
          ],
          { 'stary.pdf': PDF, 'novy.pdf': PDF },
        ),
      )
      const { id: profileId } = await profileOf(db, centre.id, 'K1')
      return { centre, profileId }
    }

    it('document in the customer’s copy', async () => {
      const { centre, profileId } = await importTwo()
      const copy = await inCentre(db, centre.id, (tx) =>
        new PaymentsPersonalData().export(tx, {
          profileIds: new Set([profileId]),
          accountId: null,
          now: new Date(),
          timezone: 'Europe/Prague',
        } as never),
      )
      expect(
        (copy.billingDocuments as { number: string; subjectProfileId: string }[]).map((row) => row.number),
      ).toEqual(['U201000005', 'U203000005'])
      expect((copy.billingDocuments as { subjectProfileId: string }[])[0]?.subjectProfileId).toBe(profileId)
    }, 90_000)

    it('erased per retention: the number stays, a PDF past its years goes, one within them stays, the refs go', async () => {
      const { centre, profileId } = await importTwo()
      const [old, recent] = await documentsOf(centre.id)
      const oldKey = old?.document?.storageKey ?? ''
      const recentKey = recent?.document?.storageKey ?? ''
      const erased = await eraseProfile(context, harness, centre.id, profileId)
      const [oldAfter, recentAfter] = await documentsOf(centre.id)
      expect(oldAfter).toMatchObject({ number: 'U201000005', totalMinor: 32000, documentId: null, document: null })
      expect(erased?.storageKeys).toEqual([oldKey])
      expect(recentAfter).toMatchObject({ number: 'U203000005', documentId: recent?.id })
      expect(erased?.storageKeys).not.toContain(recentKey)
      await inCentre(db, centre.id, async (tx) => {
        expect(await tx.externalRef.count({ where: { centreId: centre.id, entityType: 'billing_document' } })).toBe(0)
      })
    }, 90_000)
  })

  it('the fixture: its documents load, the number kept', async () => {
    const centre = await freshCentre(db)
    const { result } = await harness.commitFolder(centre, loadableFixture())
    expect(result.steps.find(({ file }) => file === 'billing_documents')).toEqual({
      file: 'billing_documents',
      inserted: 20,
      updated: 0,
      refs: 20,
    })
    const documents = await documentsOf(centre.id)
    expect(documents.map(({ number }) => number).slice(0, 2)).toEqual(['U202900001', 'U202900002'])
    expect(documents.every(({ renderedAt }) => renderedAt !== null)).toBe(true)
  }, 180_000)
})
