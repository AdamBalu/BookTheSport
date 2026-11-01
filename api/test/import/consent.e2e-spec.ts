import { INestApplicationContext } from '@nestjs/common'

import { seedCentres } from '../../prisma/seed/centres.seed'
import { seedIdentities } from '../../prisma/seed/identities.seed'
import { ImportCliModule } from '../../src/import/cli/import-cli.module'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { createTestTaskContext } from '../create-app'
import { inCentre } from '../utils/centre.utils'
import { stagedRows } from '../utils/import.utils'
import { commitHarness, csv, customersCsv, freshCentre, profileOf, writesOf } from '../utils/import-commit.utils'

const HEADER = 'customer_id,kind,granted,given_at'
const CUSTOMER = customersCsv({ id: 'K', last_name: 'Souhlasná' })

/** Data migration design §10.3's table, row by row: what carries over, and that nothing is ever fabricated. */
describe('Commit: consents', () => {
  let context: INestApplicationContext
  let db: ExtendedPrismaClient
  let harness: ReturnType<typeof commitHarness>

  beforeAll(async () => {
    ;({ context, db } = await createTestTaskContext(ImportCliModule))
    await seedCentres(db)
    await seedIdentities(db)
    harness = commitHarness(context, db)
  }, 120_000)

  afterAll(async () => {
    harness.cleanup()
    await context.close()
  })

  it('marketing yes with a date: granted, imported, the original date, this batch', async () => {
    const centre = await freshCentre(db)
    const { batchId } = await harness.commitFolder(
      centre,
      harness.folder({ customers: CUSTOMER, consents: csv(HEADER, 'K,marketing,true,2028-03-04T10:00') }),
    )
    const { consents } = await profileOf(db, centre.id, 'K')
    expect(consents).toEqual([
      expect.objectContaining({
        kind: 'marketing',
        granted: true,
        source: 'imported',
        givenAt: new Date('2028-03-04T09:00:00.000Z'),
        importBatchId: batchId,
        termsVersion: null,
      }),
    ])
  }, 90_000)

  it('marketing withdrawn with a date: a withdrawal survives the move', async () => {
    const centre = await freshCentre(db)
    await harness.commitFolder(
      centre,
      harness.folder({ customers: CUSTOMER, consents: csv(HEADER, 'K,marketing,false,2028-03-04T10:00') }),
    )
    expect((await profileOf(db, centre.id, 'K')).consents).toEqual([
      expect.objectContaining({ kind: 'marketing', granted: false, source: 'imported' }),
    ])
  }, 90_000)

  it('marketing yes with no date: nothing, with a warning, and no skip to accept', async () => {
    const centre = await freshCentre(db)
    const { batchId, report } = await harness.commitFolder(
      centre,
      harness.folder({ customers: CUSTOMER, consents: csv(HEADER, 'K,marketing,true,') }),
    )
    expect((await profileOf(db, centre.id, 'K')).consents).toEqual([])
    expect(report.skipCount).toBe(0)
    const [row] = (await stagedRows(db, centre.id, batchId)).filter(({ file }) => file === 'consents')
    expect(row?.problems).toEqual([{ code: 'CONSENT_WITHOUT_DATE', column: 'given_at', severity: 'warning' }])
  }, 90_000)

  it('terms or privacy with a date: evidence, with no terms version, so it is not acceptance of the new terms', async () => {
    const centre = await freshCentre(db)
    await harness.commitFolder(
      centre,
      harness.folder({
        customers: CUSTOMER,
        consents: csv(HEADER, 'K,terms,true,2028-03-04T10:00', 'K,privacy,true,2028-03-04T10:00'),
      }),
    )
    const { consents } = await profileOf(db, centre.id, 'K')
    expect(consents.map((consent) => [consent.kind, consent.termsVersion, consent.source]).sort()).toEqual([
      ['privacy', null, 'imported'],
      ['terms', null, 'imported'],
    ])
  }, 90_000)

  it('no record: nothing is fabricated', async () => {
    const centre = await freshCentre(db)
    await harness.commitFolder(centre, harness.folder({ customers: CUSTOMER }))
    expect((await profileOf(db, centre.id, 'K')).consents).toEqual([])
  }, 90_000)

  it('one person twice in the source writes a consent once; a consent is its customer, kind and date', async () => {
    const centre = await freshCentre(db)
    const mail = 'dvojce@example.com'
    await harness.commitFolder(
      centre,
      harness.folder({
        customers: customersCsv(
          { id: 'A', first_name: 'Jana', last_name: 'Nová', email: mail, last_visit_at: '2030-01-01T10:00' },
          { id: 'B', first_name: 'Jana', last_name: 'Nová', email: mail, last_visit_at: '2029-01-01T10:00' },
        ),
        consents: csv(
          HEADER,
          'A,marketing,true,2028-03-04T10:00',
          'B,marketing,true,2028-03-04T10:00',
          'B,marketing,false,2029-03-04T10:00',
        ),
      }),
    )
    const { consents } = await profileOf(db, centre.id, 'A')
    expect(consents.map((consent) => consent.granted)).toEqual(expect.arrayContaining([true, false]))
    expect(consents).toHaveLength(2)
  }, 90_000)

  it('a re-run writes none again, and reads as unchanged in the report', async () => {
    const centre = await freshCentre(db)
    const files = { customers: CUSTOMER, consents: csv(HEADER, 'K,marketing,true,2028-03-04T10:00') }
    await harness.commitFolder(centre, harness.folder(files))
    const { batchId, result } = await harness.commitFolder(centre, harness.folder(files))

    expect(writesOf(result)).toBe(0)
    expect((await profileOf(db, centre.id, 'K')).consents).toHaveLength(1)
    const [row] = (await stagedRows(db, centre.id, batchId)).filter(({ file }) => file === 'consents')
    expect(row?.plan).toBe('unchanged')
    expect(await inCentre(db, centre.id, (tx) => tx.consentRecord.count({ where: { centreId: centre.id } }))).toBe(1)
  }, 180_000)
})
