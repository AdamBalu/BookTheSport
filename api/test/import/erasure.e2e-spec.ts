import { INestApplicationContext } from '@nestjs/common'

import { seedCentres } from '../../prisma/seed/centres.seed'
import { seedIdentities } from '../../prisma/seed/identities.seed'
import { AppConfigService } from '../../src/config/app-config.service'
import { ImportCliModule } from '../../src/import/cli/import-cli.module'
import { ArchiveSourceService } from '../../src/import/source/archive-source'
import { RestoreService } from '../../src/platform/snapshots/restore.service'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { createTestTaskContext } from '../create-app'
import { accountIdOf } from '../utils/auth.utils'
import { inCentre } from '../utils/centre.utils'
import { changeManifest, stagedRows } from '../utils/import.utils'
import {
  bookingOf,
  bookingsCsv,
  commitHarness,
  csv,
  customersCsv,
  FreshCentre,
  freshCentre,
  loadableFixture,
  profileOf,
  writesOf,
} from '../utils/import-commit.utils'
import { BYSTANDER, eraseProfile, mergeProfiles, personWithRows } from '../utils/import-erasure.utils'

const EMAIL = 'jana.smazana@example.com'
const PERSON = { first_name: 'Jana', last_name: 'Smazaná' }

/** Data migration design §10.3, §17.2, plan P13, M21, M22: the erased stay erased through every way back. */
describe('Import: erasure', () => {
  let context: INestApplicationContext
  let db: ExtendedPrismaClient
  let harness: ReturnType<typeof commitHarness>

  const erase = (centreId: string, profileId: string) => eraseProfile(context, harness, centreId, profileId)
  const profiles = (centreId: string) =>
    inCentre(db, centreId, (tx) => tx.customerProfile.count({ where: { centreId } }))
  const tombstones = (centreId: string) =>
    inCentre(db, centreId, (tx) => tx.importTombstone.findMany({ where: { centreId }, orderBy: { id: 'asc' } }))
  const planOf = async (centreId: string, batchId: string, externalId: string) =>
    (await stagedRows(db, centreId, batchId)).find((row) => row.file === 'customers' && row.external_id === externalId)
      ?.plan

  /** Commits one person and someone else, and erases the person. */
  const committedAndErased = async (id = 'K-1', email = EMAIL) => {
    const centre = await freshCentre(db)
    const first = await harness.commitFolder(centre, harness.folder(personWithRows(id, email)))
    const { id: profileId } = await profileOf(db, centre.id, id)
    await erase(centre.id, profileId)
    return { centre, profileId, firstBatch: first.batchId }
  }

  /** Stages and checks a later export; a commit of it must write this person nothing. */
  const reimport = async (centre: FreshCentre, rows: Readonly<Record<string, string>>, sourceLabel = 'fake') => {
    const before = await profiles(centre.id)
    const { batchId, report } = await harness.prepare(
      centre,
      harness.folder({ customers: customersCsv(rows, BYSTANDER) }),
      sourceLabel,
    )
    expect(report.blockerCount).toBe(0)
    await harness.commit({ batchId, reportSha8: report.reportSha8, acceptSkips: report.skipCount })
    expect(await profiles(centre.id)).toBe(before)
    return { batchId, report }
  }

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

  describe('a re-import', () => {
    it('not back by id: the same id with another e-mail', async () => {
      const { centre } = await committedAndErased()
      const { batchId } = await reimport(centre, { id: 'K-1', ...PERSON, email: 'jina@example.com' })
      expect(await planOf(centre.id, batchId, 'K-1')).toBe('tombstoned')
    }, 90_000)

    it('not back by e-mail with a new id', async () => {
      const { centre } = await committedAndErased()
      const { batchId } = await reimport(centre, { id: 'K-NOVE', ...PERSON, email: EMAIL })
      expect(await planOf(centre.id, batchId, 'K-NOVE')).toBe('tombstoned')
    }, 90_000)

    it('not back under a new source label (M22): the e-mail is read against every unarchived source', async () => {
      const { centre } = await committedAndErased()
      const { batchId } = await reimport(centre, { id: 'K-1', ...PERSON, email: EMAIL }, 'jiny-export')
      expect(await planOf(centre.id, batchId, 'K-1')).toBe('tombstoned')
    }, 90_000)

    it('an e-mail in another case still matches, because both sides are normalised', async () => {
      const { centre } = await committedAndErased()
      const { batchId } = await reimport(centre, { id: 'K-NOVE', ...PERSON, email: ' JANA.Smazana@Example.COM ' })
      expect(await planOf(centre.id, batchId, 'K-NOVE')).toBe('tombstoned')
    }, 90_000)

    it('review M5: nothing of hers stays in staging after a re-stage, also after a second check', async () => {
      const { centre } = await committedAndErased()
      const { batchId, report } = await harness.prepare(
        centre,
        harness.folder({
          ...personWithRows('K-1', EMAIL),
          customers: customersCsv(
            { id: 'K-1', ...PERSON, email: EMAIL, phone: '+420601234567', date_of_birth: '1990-01-02' },
            BYSTANDER,
          ),
          credit_balances: csv('customer_id,balance,as_of', 'K-1,250.00,2030-03-23'),
        }),
      )
      const canary = async () => {
        const rows = await stagedRows(db, centre.id, batchId)
        const hers = rows.filter((row) => row.external_id === 'K-1' || row.raw.customer_id === 'K-1')
        expect(hers.map((row) => [row.file, row.plan])).toEqual([
          ['consents', 'tombstoned'],
          ['credit_balances', 'tombstoned'],
          ['customer_notes', 'tombstoned'],
          ['customers', 'tombstoned'],
        ])
        for (const value of [EMAIL, PERSON.last_name, '+420601234567', '1990-01-02', 'Poznámka o ní', '2028-03-04']) {
          expect(JSON.stringify(hers)).not.toContain(value)
        }
        // What is left of her: the link, and the one figure the report states (design §10.3).
        expect(hers.find((row) => row.file === 'credit_balances')).toMatchObject({
          raw: { customer_id: 'K-1', balance: '250.00' },
          normalized: { balance: 25_000 },
        })
        // Nobody else's row loses a thing.
        expect(JSON.stringify(rows)).toContain(BYSTANDER.last_name)
        expect(JSON.stringify(rows)).toContain('Poznámka o někom jiném')
      }
      expect(report.blockerCount).toBe(0)
      await canary()

      const again = await harness.check({ batchId, outDir: harness.outDir })

      await canary()
      expect(again).toMatchObject({ blockerCount: 0, skipCount: report.skipCount, warningCount: report.warningCount })
      const batch = await inCentre(db, centre.id, (tx) => tx.importBatch.findUniqueOrThrow({ where: { id: batchId } }))
      expect((batch.counts as { check: { erasedCount: number } }).check.erasedCount).toBe(1)
    }, 120_000)

    it('K-SMAZANA and what names her: nothing written', async () => {
      const centre = await freshCentre(db)
      await harness.commitFolder(centre, harness.remember(loadableFixture()))
      await erase(centre.id, (await profileOf(db, centre.id, 'K-SMAZANA')).id)

      const before = await profiles(centre.id)
      const { batchId, report } = await harness.prepare(centre, harness.remember(loadableFixture()))
      const named = (await stagedRows(db, centre.id, batchId)).filter(
        (row) => row.external_id === 'K-SMAZANA' || row.raw.customer_id === 'K-SMAZANA',
      )
      expect(named.length).toBeGreaterThan(0)
      expect(named.filter((row) => row.plan !== 'tombstoned')).toEqual([])
      const result = await harness.commit({ batchId, reportSha8: report.reportSha8, acceptSkips: report.skipCount })
      expect(writesOf(result)).toBe(0)
      expect(await profiles(centre.id)).toBe(before)
    }, 240_000)

    it('every ref of what the booking steps wrote goes, history stands, and a payment record keeps only its sum', async () => {
      const centre = await freshCentre(db)
      await harness.commitFolder(
        centre,
        harness.folder({
          activities: 'id,name\nAKT,Aktivita\n',
          resources: 'id,name,activity_id,sort_order\nKURT,Kurt,AKT,1\n',
          customers: customersCsv({ id: 'K-1', ...PERSON, email: EMAIL }),
          bookings: bookingsCsv({
            id: 'R-1',
            order_id: 'O-1',
            customer_id: 'K-1',
            resource_id: 'KURT',
            activity_id: 'AKT',
            starts_at: '2030-03-10T10:00',
            ends_at: '2030-03-10T11:00',
            status: 'played',
            amount: '300.00',
          }),
          visits: csv('id,customer_id,booking_id,day', 'V-1,K-1,R-1,2030-03-10'),
          past_payments: csv(
            'id,customer_id,booking_id,paid_at,amount,method_label,reference',
            'P-1,K-1,R-1,2030-03-10T09:00,300.00,Kartou,DOK-1',
          ),
        }),
      )
      const { id: profileId } = await profileOf(db, centre.id, 'K-1')

      await erase(centre.id, profileId)

      await inCentre(db, centre.id, async (tx) => {
        const where = { centreId: centre.id }
        const left = await tx.externalRef.findMany({
          where: { ...where, externalId: { in: ['K-1', 'R-1', 'O-1', 'V-1', 'P-1'] } },
        })
        expect(left).toEqual([])
        expect(await tx.booking.findMany({ where })).toEqual([
          expect.objectContaining({ origin: 'imported_history', status: 'completed', bookerProfileId: profileId }),
        ])
        expect(await tx.importedPayment.findMany({ where })).toEqual([
          expect.objectContaining({ amountMinor: 30_000, methodLabel: null, reference: null }),
        ])
      })
    }, 120_000)

    it('someone else whose id equals an erased person’s booking id is not hidden: only a customer’s id is hashed', async () => {
      const centre = await freshCentre(db)
      await harness.commitFolder(centre, harness.folder(personWithRows('K-1', EMAIL)))
      const { id: profileId } = await profileOf(db, centre.id, 'K-1')
      await inCentre(db, centre.id, async (tx) => {
        const source = await tx.importSource.findFirstOrThrow({ where: { centreId: centre.id } })
        const batch = await tx.importBatch.findFirstOrThrow({ where: { centreId: centre.id } })
        const person = await tx.person.findFirstOrThrow({ where: { customerProfileId: profileId } })
        // A row of hers under a source id another customer holds as their own.
        await tx.externalRef.create({
          data: {
            centreId: centre.id,
            sourceId: source.id,
            lastBatchId: batch.id,
            entityType: 'person',
            externalId: 'K-JINY',
            entityId: person.id,
            checksum: 'a'.repeat(64),
          },
        })
      })
      await erase(centre.id, profileId)
      expect(await inCentre(db, centre.id, (tx) => tx.externalRef.count({ where: { externalId: 'K-JINY' } }))).toBe(0)

      const { batchId } = await harness.prepare(
        centre,
        harness.folder({ customers: customersCsv({ id: 'K-JINY', first_name: 'Karel', last_name: 'Jiný' }) }),
      )
      expect(await planOf(centre.id, batchId, 'K-JINY')).toBe('create')
    }, 90_000)

    it('someone erased after the check: commit asks for a new check, and then writes nobody back', async () => {
      const centre = await freshCentre(db)
      await harness.commitFolder(centre, harness.folder(personWithRows('K-1', EMAIL)))
      const { batchId, report } = await harness.prepare(
        centre,
        harness.folder({ customers: customersCsv({ id: 'K-NOVE', ...PERSON, email: EMAIL }) }),
      )
      await erase(centre.id, (await profileOf(db, centre.id, 'K-1')).id)

      await expect(
        harness.commit({ batchId, reportSha8: report.reportSha8, acceptSkips: report.skipCount }),
      ).rejects.toMatchObject({ code: 'REPORT_STALE' })

      const before = await profiles(centre.id)
      const again = await harness.check({ batchId, outDir: harness.outDir })
      const result = await harness.commit({ batchId, reportSha8: again.reportSha8, acceptSkips: again.skipCount })
      expect(writesOf(result)).toBe(0)
      expect(await profiles(centre.id)).toBe(before)
    }, 90_000)
  })

  describe('a mailbox two people shared (review H2)', () => {
    const FAMILY = 'rodina@example.com'
    const CONFIG = {
      activities: csv(
        'id,name,sort_order,slot_minutes,min_minutes,max_minutes,offered_minutes,horizon_days,pay_later_allowed',
        'SQ,Squash,1,30,30,120,30;60,14,false',
      ),
      resources: csv('id,name,activity_id,sort_order,surface,indoor,floodlights', 'K4,Kurt 4,SQ,1,carpet,true,false'),
    }
    const ANNA = {
      id: 'K-A',
      first_name: 'Anna',
      last_name: 'Rodinná',
      email: FAMILY,
      last_visit_at: '2030-01-02T10:00',
    }
    const BEDA = {
      id: 'K-B',
      first_name: 'Běda',
      last_name: 'Rodinný',
      email: FAMILY,
      last_visit_at: '2030-01-01T10:00',
    }
    const PAID = {
      id: 'R-1',
      customer_id: 'K-B',
      resource_id: 'K4',
      activity_id: 'SQ',
      starts_at: '2030-03-26T10:00',
      ends_at: '2030-03-26T11:00',
      status: 'upcoming',
      amount: '300.00',
      paid_amount: '300.00',
    }
    const rowOf = async (centre: FreshCentre, batchId: string, id: string) => {
      const rows = await stagedRows(db, centre.id, batchId)
      const row = rows.find(({ file, external_id: externalId }) => file === 'customers' && externalId === id)
      if (!row) throw new Error('The row is staged.')
      return row
    }
    const erasedOf = async (centre: FreshCentre, batchId: string) => {
      const batch = await inCentre(db, centre.id, (tx) => tx.importBatch.findUniqueOrThrow({ where: { id: batchId } }))
      return (batch.counts as { check: { erasedCount: number } }).check.erasedCount
    }
    const holdersOf = (centre: FreshCentre) =>
      inCentre(db, centre.id, (tx) =>
        tx.customerProfile.count({ where: { centreId: centre.id, emailNormalized: FAMILY } }),
      )
    /** Anna holds it, Běda loaded with none, Anna is erased. */
    const annaErased = async () => {
      const centre = await freshCentre(db)
      await harness.commitFolder(centre, harness.folder({ customers: customersCsv(ANNA, BEDA) }))
      expect((await profileOf(db, centre.id, 'K-B')).emailNormalized).toBeNull()
      await erase(centre.id, (await profileOf(db, centre.id, 'K-A')).id)
      expect(await holdersOf(centre)).toBe(0)
      return centre
    }

    it('someone with a live ref stays, with no e-mail, and her new paid booking loads', async () => {
      const centre = await annaErased()
      const { id: bedaId } = await profileOf(db, centre.id, 'K-B')

      const dir = harness.folder({ ...CONFIG, customers: customersCsv(ANNA, BEDA), bookings: bookingsCsv(PAID) })
      changeManifest(dir, { controlTotals: {} })
      const { batchId, report } = await harness.commitFolder(centre, dir)

      expect(report.blockerCount).toBe(0)
      expect(await rowOf(centre, batchId, 'K-A')).toMatchObject({ plan: 'tombstoned' })
      const beda = await rowOf(centre, batchId, 'K-B')
      expect(beda.plan).toBe('unchanged')
      expect(beda.problems).toEqual([expect.objectContaining({ code: 'ERASED_EMAIL_DROPPED', severity: 'warning' })])
      expect(JSON.stringify(beda)).not.toContain(FAMILY)
      expect(await erasedOf(centre, batchId)).toBe(1)
      const booking = await bookingOf(db, centre.id, 'R-1')
      expect(booking).toMatchObject({ bookerProfileId: bedaId, status: 'confirmed_paid' })
      expect(await holdersOf(centre)).toBe(0)
      expect((await harness.verify(batchId)).differences).toBe(0)
    }, 120_000)

    it('a second check says the same, though the e-mail is gone from staging', async () => {
      const centre = await annaErased()
      const { batchId } = await harness.prepare(centre, harness.folder({ customers: customersCsv(ANNA, BEDA) }))
      const first = await rowOf(centre, batchId, 'K-B')

      await harness.check({ batchId, outDir: harness.outDir })

      expect(await rowOf(centre, batchId, 'K-B')).toMatchObject({
        plan: first.plan,
        checksum: first.checksum,
        problems: first.problems,
      })
      expect(await erasedOf(centre, batchId)).toBe(1)
    }, 120_000)

    it('a change of hers follows, and the e-mail does not come with it', async () => {
      const centre = await annaErased()

      const { batchId } = await harness.commitFolder(
        centre,
        harness.folder({ customers: customersCsv(ANNA, { ...BEDA, phone: '+420601234567' }) }),
      )

      expect((await rowOf(centre, batchId, 'K-B')).plan).toBe('update')
      expect(await profileOf(db, centre.id, 'K-B')).toMatchObject({ phoneE164: '+420601234567', emailNormalized: null })
      expect(await holdersOf(centre)).toBe(0)
    }, 120_000)

    it('a new id with her e-mail and nothing open stays out, and the report names the row, not an erased person', async () => {
      const centre = await annaErased()

      const { batchId, report } = await harness.prepare(
        centre,
        harness.folder({ customers: customersCsv({ ...BEDA, id: 'K-N', last_name: 'Nová' }) }),
      )

      expect(report.blockerCount).toBe(0)
      const row = await rowOf(centre, batchId, 'K-N')
      expect(row.plan).toBe('tombstoned')
      expect(row.problems).toEqual([expect.objectContaining({ code: 'ERASED_EMAIL_NOT_MOVED', severity: 'warning' })])
      expect(JSON.stringify(row)).not.toContain('Nová')
      expect(JSON.stringify(row)).not.toContain(FAMILY)
      expect(await erasedOf(centre, batchId)).toBe(0)

      await harness.check({ batchId, outDir: harness.outDir })

      expect((await rowOf(centre, batchId, 'K-N')).problems).toEqual(row.problems)
    }, 120_000)

    it.each([
      ['a future booking', { bookings: bookingsCsv({ ...PAID, customer_id: 'K-N' }) }],
      ['credit', { credit_balances: csv('customer_id,balance,as_of', 'K-N,250.00,2030-03-23') }],
    ])(
      'a new id with her e-mail and %s blocks: money is never dropped, and a person says who it is',
      async (_, files) => {
        const centre = await annaErased()
        const person = { ...BEDA, id: 'K-N', last_name: 'Nová' }

        const { batchId, report } = await harness.prepare(
          centre,
          harness.folder({ ...CONFIG, customers: customersCsv(person), ...files }),
        )

        expect(report.blockerCount).toBe(1)
        const row = await rowOf(centre, batchId, 'K-N')
        expect(row.problems).toEqual([
          expect.objectContaining({ code: 'ERASED_EMAIL_OPEN_MONEY', column: 'email', severity: 'blocker' }),
        ])
        expect(row.plan).toBeNull()
        expect(await erasedOf(centre, batchId)).toBe(0)
      },
      120_000,
    )

    it('credit of nothing is no open money', async () => {
      const centre = await annaErased()

      const { batchId, report } = await harness.prepare(
        centre,
        harness.folder({
          customers: customersCsv({ ...BEDA, id: 'K-N' }),
          credit_balances: csv('customer_id,balance,as_of', 'K-N,0.00,2030-03-23'),
        }),
      )

      expect(report.blockerCount).toBe(0)
      expect((await rowOf(centre, batchId, 'K-N')).plan).toBe('tombstoned')
    }, 120_000)

    it('the way out the message gives: with the e-mail blank in the file, the row and its money load', async () => {
      const centre = await annaErased()
      const person = { ...BEDA, id: 'K-N', last_name: 'Nová', email: '' }

      const { report } = await harness.commitFolder(
        centre,
        harness.folder({
          ...CONFIG,
          customers: customersCsv(person),
          bookings: bookingsCsv({ ...PAID, customer_id: 'K-N' }),
        }),
      )

      expect(report.blockerCount).toBe(0)
      expect((await bookingOf(db, centre.id, 'R-1')).status).toBe('confirmed_paid')
      expect(await holdersOf(centre)).toBe(0)
    }, 120_000)
  })

  describe('what the erasure leaves', () => {
    it('refs gone, also of what she owned, and the card has nothing to read', async () => {
      const { centre, profileId } = await committedAndErased()
      await inCentre(db, centre.id, async (tx) => {
        expect(await tx.externalRef.count({ where: { entityId: profileId } })).toBe(0)
        const others = await tx.externalRef.findMany({
          where: { centreId: centre.id, entityType: 'customer_profile' },
          select: { externalId: true },
        })
        expect(others).toEqual([{ externalId: BYSTANDER.id }])
      })
    }, 90_000)

    it("staging rows gone: hers and whatever names her, in every batch of the source, and nobody else's", async () => {
      const { centre, firstBatch } = await committedAndErased()
      const rows = await stagedRows(db, centre.id, firstBatch)
      expect(rows.map((row) => [row.file, row.external_id ?? row.raw.customer_id]).sort()).toEqual([
        ['consents', BYSTANDER.id],
        ['customer_notes', 'N-ZUSTAVA'],
        ['customers', BYSTANDER.id],
      ])
    }, 90_000)

    it('staged and checked but not yet committed: the rows of an adopted person go by the target', async () => {
      const centre = await freshCentre(db)
      await harness.commitFolder(centre, harness.folder(personWithRows('K-1', EMAIL)))
      const { batchId } = await harness.prepare(centre, harness.folder(personWithRows('K-NOVE', EMAIL)), 'jiny-export')
      await erase(centre.id, (await profileOf(db, centre.id, 'K-1')).id)
      const rows = await stagedRows(db, centre.id, batchId)
      expect(rows.filter((row) => JSON.stringify(row.raw).includes('K-NOVE'))).toEqual([])
      expect(rows.filter((row) => JSON.stringify(row.raw).includes(BYSTANDER.id)).length).toBeGreaterThan(0)
    }, 90_000)

    it("the same id under another source is someone else: that source's staged rows stay", async () => {
      const centre = await freshCentre(db)
      await harness.commitFolder(centre, harness.folder(personWithRows('K-1', EMAIL)))
      const { batchId } = await harness.prepare(
        centre,
        harness.folder({
          customers: customersCsv({ id: 'K-1', first_name: 'Karel', last_name: 'Jiný', email: 'karel@example.com' }),
          consents: csv('customer_id,kind,granted,given_at', 'K-1,marketing,true,2028-03-04T10:00'),
        }),
        'jiny-export',
      )
      await erase(centre.id, (await profileOf(db, centre.id, 'K-1')).id)
      expect(await stagedRows(db, centre.id, batchId)).toHaveLength(2)
    }, 90_000)

    it('tombstones hold no plain value, and are exactly the hashes check reads', async () => {
      const { centre } = await committedAndErased()
      const rows = await tombstones(centre.id)
      const [source] = await inCentre(db, centre.id, (tx) =>
        tx.importSource.findMany({ where: { centreId: centre.id } }),
      )
      if (!source) throw new Error('The commit made a source.')
      expect(rows.map(({ kind, hash, sourceId }) => ({ kind, hash, sourceId }))).toEqual([
        { kind: 'external_id', hash: harness.tombstone(centre.id, source.id, 'K-1'), sourceId: source.id },
        { kind: 'email', hash: harness.tombstone(centre.id, source.id, EMAIL), sourceId: source.id },
      ])
      const stored = JSON.stringify(rows.map(({ hash }) => hash))
      const key = context.get(AppConfigService, { strict: false }).importTombstoneKey.toString('hex')
      for (const value of ['K-1', EMAIL, 'jana', 'Smazan', key]) expect(stored).not.toContain(value)
    }, 90_000)

    it('a past payment stays, with its amount and no method or reference', async () => {
      const { centre, profileId } = await committedAndErased()
      const batch = await inCentre(db, centre.id, (tx) =>
        tx.importBatch.findFirstOrThrow({ where: { centreId: centre.id } }),
      )
      const other = await profileOf(db, centre.id, BYSTANDER.id)
      await inCentre(db, centre.id, (tx) =>
        tx.importedPayment.createMany({
          data: [profileId, other.id].map((customerProfileId) => ({
            centreId: centre.id,
            customerProfileId,
            importBatchId: batch.id,
            paidAt: new Date(),
            amountMinor: 5_000,
            currency: 'CZK' as const,
            methodLabel: 'Hotově',
            reference: 'VS-1',
          })),
        }),
      )
      await erase(centre.id, other.id)
      const rows = await inCentre(db, centre.id, (tx) =>
        tx.importedPayment.findMany({ where: { customerProfileId: other.id } }),
      )
      expect(rows).toEqual([expect.objectContaining({ amountMinor: 5_000, methodLabel: null, reference: null })])
    }, 90_000)

    it('merged duplicates: both ids and both e-mails, and the refs of both go', async () => {
      const centre = await freshCentre(db)
      await harness.commitFolder(
        centre,
        harness.folder({
          customers: customersCsv(
            { id: 'K-A', ...PERSON, email: 'a@example.com' },
            { id: 'K-B', first_name: 'Jana', last_name: 'Jinak', email: 'b@example.com' },
          ),
        }),
      )
      const survivor = await profileOf(db, centre.id, 'K-A')
      const duplicate = await profileOf(db, centre.id, 'K-B')
      await mergeProfiles(db, centre.id, survivor.id, duplicate.id)

      await erase(centre.id, survivor.id)

      const rows = await tombstones(centre.id)
      expect(rows.map(({ kind }) => kind).sort()).toEqual(['email', 'email', 'external_id', 'external_id'])
      expect(await inCentre(db, centre.id, (tx) => tx.externalRef.count({ where: { centreId: centre.id } }))).toBe(0)
      const { batchId } = await harness.prepare(
        centre,
        harness.folder({ customers: customersCsv({ id: 'K-B', first_name: 'Jana', last_name: 'Jinak' }) }),
      )
      expect(await planOf(centre.id, batchId, 'K-B')).toBe('tombstoned')
    }, 90_000)

    it('one person twice in the source: both ids', async () => {
      const centre = await freshCentre(db)
      await harness.commitFolder(
        centre,
        harness.folder({
          customers: customersCsv({ id: 'K-A', ...PERSON, email: EMAIL }, { id: 'K-B', ...PERSON, email: EMAIL }),
        }),
      )
      await erase(centre.id, (await profileOf(db, centre.id, 'K-A')).id)
      const rows = await tombstones(centre.id)
      expect(rows.map(({ kind }) => kind).sort()).toEqual(['email', 'external_id', 'external_id'])
    }, 90_000)

    it('a person who was never imported: the e-mail is remembered while a source is unarchived', async () => {
      const centre = await freshCentre(db)
      await harness.commitFolder(centre, harness.folder({ customers: customersCsv(BYSTANDER) }))
      const native = await inCentre(db, centre.id, async (tx) => {
        const created = await tx.customerProfile.create({
          data: { centreId: centre.id, language: 'cs', emailNormalized: EMAIL },
        })
        await tx.person.create({
          data: { centreId: centre.id, customerProfileId: created.id, firstName: 'Jana', lastName: 'Živá' },
        })
        return created
      })
      await erase(centre.id, native.id)
      expect((await tombstones(centre.id)).map(({ kind }) => kind)).toEqual(['email'])
    }, 90_000)
  })

  describe('with no source to protect against', () => {
    it('no ImportSource, no tombstone', async () => {
      const centre = await freshCentre(db)
      const native = await inCentre(db, centre.id, async (tx) => {
        const created = await tx.customerProfile.create({
          data: { centreId: centre.id, language: 'cs', emailNormalized: EMAIL },
        })
        await tx.person.create({
          data: { centreId: centre.id, customerProfileId: created.id, firstName: 'Jana', lastName: 'Živá' },
        })
        return created
      })
      const erased = await erase(centre.id, native.id)
      expect(erased?.profileIds).toEqual([native.id])
      expect(await tombstones(centre.id)).toEqual([])
    }, 90_000)
  })

  describe('a restore', () => {
    const suspend = (centreId: string) =>
      db.centre.update({ where: { id: centreId }, data: { status: 'suspended', suspendedAt: new Date() } })
    const prelive = (centreId: string) =>
      db.centre.update({ where: { id: centreId }, data: { status: 'prelive', suspendedAt: null } })
    const restore = async (centreId: string, batchId: string) => {
      const batch = await inCentre(db, centreId, (tx) => tx.importBatch.findUniqueOrThrow({ where: { id: batchId } }))
      await suspend(centreId)
      const accountId = await accountIdOf(db, 'test-centre-admin')
      await harness.inCls(() =>
        context.get(RestoreService, { strict: false }).restoreForImport(String(batch.preImportSnapshotId), accountId),
      )
      await prelive(centreId)
    }

    it('to before the import that created her: the tombstones are carried, because no profile is left to hash', async () => {
      const { centre, firstBatch } = await committedAndErased()
      await restore(centre.id, firstBatch)

      expect(await profiles(centre.id)).toBe(0)
      expect(await tombstones(centre.id)).toHaveLength(2)
      const { batchId } = await harness.prepare(centre, harness.folder(personWithRows('K-1', EMAIL)))
      expect(await planOf(centre.id, batchId, 'K-1')).toBe('tombstoned')
      expect(await planOf(centre.id, batchId, BYSTANDER.id)).toBe('create')
    }, 120_000)

    it('to a state she is still in: the re-apply erases her again, and writes her tombstones and removes her refs', async () => {
      const centre = await freshCentre(db)
      await harness.commitFolder(centre, harness.folder(personWithRows('K-1', EMAIL)))
      const second = await harness.commitFolder(centre, harness.folder({ customers: customersCsv(BYSTANDER) }))
      const { id: profileId } = await profileOf(db, centre.id, 'K-1')
      await erase(centre.id, profileId)
      await inCentre(db, centre.id, (tx) => tx.importTombstone.deleteMany({ where: { centreId: centre.id } }))

      await restore(centre.id, second.batchId)

      await inCentre(db, centre.id, async (tx) => {
        const restored = await tx.$queryRaw<{ anonymised_at: Date | null }[]>`
          SELECT anonymised_at FROM customer_profile WHERE id = ${profileId}::uuid`
        expect(restored[0]?.anonymised_at).not.toBeNull()
        expect(await tx.externalRef.count({ where: { entityId: profileId } })).toBe(0)
      })
      expect((await tombstones(centre.id)).map(({ kind }) => kind).sort()).toEqual(['email', 'external_id'])
    }, 120_000)
  })

  describe('archive-source', () => {
    const archive = (centre: FreshCentre, sourceLabel = 'fake') =>
      harness.inCls(() =>
        context.get(ArchiveSourceService, { strict: false }).run({ centreSlug: centre.slug, sourceLabel }),
      )

    it('removes the tombstones of that source, and audits a count', async () => {
      const { centre } = await committedAndErased()
      expect(await archive(centre)).toBe(2)
      expect(await tombstones(centre.id)).toEqual([])
      const source = await inCentre(db, centre.id, (tx) =>
        tx.importSource.findFirstOrThrow({ where: { centreId: centre.id, label: 'fake' } }),
      )
      expect(source.archivedAt).not.toBeNull()
      const entries = await inCentre(db, centre.id, (tx) =>
        tx.auditLogEntry.findMany({ where: { centreId: centre.id, entityId: source.id } }),
      )
      expect(entries).toEqual([
        expect.objectContaining({
          actorKind: 'import',
          actorAccountId: null,
          entityType: 'ImportBatch',
          newValues: { action: 'archive_source', tombstones: 2 },
        }),
      ])
    }, 90_000)

    it("keeps another source's tombstones, which still protect against that source", async () => {
      const centre = await freshCentre(db)
      await harness.commitFolder(centre, harness.folder(personWithRows('K-1', EMAIL)))
      await harness.commitFolder(centre, harness.folder({ customers: customersCsv(BYSTANDER) }), 'druhy')
      await erase(centre.id, (await profileOf(db, centre.id, 'K-1')).id)
      // One id and one e-mail under `fake`, and the e-mail under `druhy`.
      expect(await tombstones(centre.id)).toHaveLength(3)
      expect(await archive(centre)).toBe(2)
      expect((await tombstones(centre.id)).map(({ kind }) => kind)).toEqual(['email'])
    }, 90_000)

    it('an erasure after it writes none, and the source takes no stage, check or commit', async () => {
      const centre = await freshCentre(db)
      const { batchId, report } = await harness.prepare(centre, harness.folder({ customers: customersCsv(BYSTANDER) }))
      await archive(centre)

      await expect(
        harness.commit({ batchId, reportSha8: report.reportSha8, acceptSkips: report.skipCount }),
      ).rejects.toMatchObject({ code: 'SOURCE_ARCHIVED' })
      await expect(harness.check({ batchId, outDir: harness.outDir })).rejects.toMatchObject({
        code: 'SOURCE_ARCHIVED',
      })
      await expect(
        harness.prepare(centre, harness.folder({ customers: customersCsv(BYSTANDER) })),
      ).rejects.toMatchObject({ code: 'SOURCE_ARCHIVED' })
    }, 90_000)

    it('refuses an unknown centre, an unknown source, one already archived and one half written', async () => {
      const { centre } = await committedAndErased()
      await expect(archive({ ...centre, slug: 'neni' })).rejects.toMatchObject({ code: 'CENTRE_NOT_FOUND' })
      await expect(archive(centre, 'neni')).rejects.toMatchObject({ code: 'SOURCE_NOT_FOUND' })

      await inCentre(db, centre.id, (tx) =>
        tx.importBatch.updateMany({ where: { centreId: centre.id }, data: { status: 'failed' } }),
      )
      await expect(archive(centre)).rejects.toMatchObject({ code: 'SOURCE_BUSY' })
      expect(await tombstones(centre.id)).toHaveLength(2)

      await inCentre(db, centre.id, (tx) =>
        tx.importBatch.updateMany({ where: { centreId: centre.id }, data: { status: 'committed' } }),
      )
      await archive(centre)
      await expect(archive(centre)).rejects.toMatchObject({ code: 'SOURCE_ARCHIVED' })
    }, 90_000)
  })
})
