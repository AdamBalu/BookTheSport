import { INestApplicationContext } from '@nestjs/common'

import { seedCentres } from '../../prisma/seed/centres.seed'
import { seedIdentities } from '../../prisma/seed/identities.seed'
import { ANONYMISED_NAME } from '../../src/customer-data/config'
import { ImportCliModule } from '../../src/import/cli/import-cli.module'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { createTestTaskContext } from '../create-app'
import { inCentre } from '../utils/centre.utils'
import { stagedRows } from '../utils/import.utils'
import { commitHarness, csv, customersCsv, freshCentre, loadableFixture, profileOf } from '../utils/import-commit.utils'

const HIGH_NUMBER = '100345'
const LONG_NOTE_LENGTH = 1_000
const PART_LENGTH = 500

/** Data migration design §10.1, §10.2, §3.4, plan P8, M7, M8: profiles, one `self` person each, the e-mail and number rules. */
describe('Commit: people', () => {
  let context: INestApplicationContext
  let db: ExtendedPrismaClient
  let harness: ReturnType<typeof commitHarness>

  const liveProfile = (
    centreId: string,
    fields: {
      emailNormalized?: string
      phoneE164?: string
      customerNumber?: string
      userAccountId?: string
      firstName?: string
      lastName?: string
    },
  ) =>
    inCentre(db, centreId, async (tx) => {
      const { firstName = 'Eva', lastName = 'Živá', ...profile } = fields
      const created = await tx.customerProfile.create({ data: { centreId, language: 'cs', ...profile } })
      await tx.person.create({ data: { centreId, customerProfileId: created.id, firstName, lastName } })
      return created
    })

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

  it('the whole fixture: a self person each, and every source id has a ref', async () => {
    const centre = await freshCentre(db)
    const { batchId } = await harness.commitFolder(centre, harness.remember(loadableFixture()))

    const rows = (await stagedRows(db, centre.id, batchId)).filter(({ file }) => file === 'customers')
    await inCentre(db, centre.id, async (tx) => {
      const profiles = await tx.customerProfile.findMany({
        where: { centreId: centre.id },
        include: { people: { where: { relation: 'self' } } },
      })
      expect(profiles.every((profile) => profile.people.length === 1)).toBe(true)
      expect(profiles.every((profile) => profile.userAccountId === null)).toBe(true)
      // K-DVOJCE-1 and K-DVOJCE-2 are one profile.
      expect(profiles).toHaveLength(rows.length - 1)
      expect(await tx.externalRef.count({ where: { centreId: centre.id, entityType: 'customer_profile' } })).toBe(
        rows.length,
      )
    })
    const marked = await profileOf(db, centre.id, 'K-ZNACKA')
    expect(`${marked.people[0]?.firstName ?? ''} ${marked.people[0]?.lastName ?? ''}`).toContain('<b>x</b>')
    expect((await profileOf(db, centre.id, 'K-JEDNOSLOVNE')).people[0]?.firstName).toBe('')
    expect(await profileOf(db, centre.id, '=1+1')).toBeDefined()
  }, 240_000)

  describe('design §10.1, row by row', () => {
    it('family mailbox: the latest visitor keeps the e-mail, the others load with none', async () => {
      const centre = await freshCentre(db)
      const shared = 'rodina@example.com'
      await harness.commitFolder(
        centre,
        harness.folder({
          customers: customersCsv(
            { id: 'A', first_name: 'Jana', last_name: 'Nová', email: shared, last_visit_at: '2030-01-01T10:00' },
            { id: 'B', first_name: 'Petr', last_name: 'Nový', email: shared, last_visit_at: '2030-02-01T10:00' },
          ),
        }),
      )
      expect((await profileOf(db, centre.id, 'B')).emailNormalized).toBe(shared)
      const other = await profileOf(db, centre.id, 'A')
      expect(other.emailNormalized).toBeNull()
      expect(other.people[0]?.lastName).toBe('Nová')
    }, 90_000)

    it('same-person duplicate adds up: one profile, both ids, gaps filled from the older row', async () => {
      const centre = await freshCentre(db)
      const mail = 'dvojce@example.com'
      await harness.commitFolder(
        centre,
        harness.folder({
          customers: customersCsv(
            {
              id: 'OLD',
              first_name: 'Jana',
              last_name: 'NOVÁ',
              email: mail,
              phone: '+420700000111',
              date_of_birth: '1990-05-05',
              last_visit_at: '2029-01-01T10:00',
            },
            { id: 'NEW', first_name: 'Jana', last_name: 'Nová', email: mail, last_visit_at: '2030-01-01T10:00' },
          ),
        }),
      )
      const newer = await profileOf(db, centre.id, 'NEW')
      const older = await profileOf(db, centre.id, 'OLD')
      expect(older.id).toBe(newer.id)
      expect(newer).toEqual(expect.objectContaining({ emailNormalized: mail, phoneE164: '+420700000111' }))
      expect(newer.people).toHaveLength(1)
      expect(newer.people[0]).toEqual(expect.objectContaining({ lastName: 'Nová' }))
      expect(await inCentre(db, centre.id, (tx) => tx.customerProfile.count({ where: { centreId: centre.id } }))).toBe(
        1,
      )
    }, 90_000)

    it('adopts a live profile with an account: nothing overwritten, gaps filled, the ref created', async () => {
      const centre = await freshCentre(db)
      const account = await db.userAccount.findFirstOrThrow()
      const live = await liveProfile(centre.id, {
        emailNormalized: 'ziva@example.com',
        customerNumber: '555',
        userAccountId: account.id,
      })

      await harness.commitFolder(
        centre,
        harness.folder({
          customers: customersCsv({
            id: 'Z',
            first_name: 'Jiné',
            last_name: 'Jméno',
            email: 'ZIVA@example.com',
            phone: '+420700000222',
            customer_number: '777',
            date_of_birth: '1980-01-02',
            language: 'en',
            last_visit_at: '2029-05-01T10:00',
          }),
        }),
      )

      const adopted = await profileOf(db, centre.id, 'Z')
      expect(adopted.id).toBe(live.id)
      expect(adopted).toEqual(
        expect.objectContaining({
          userAccountId: account.id,
          customerNumber: '555',
          language: 'cs',
          phoneE164: '+420700000222',
          // Its staff list shows the source's last visit, kept apart from the sign-ins.
          importedLastVisitAt: new Date('2029-05-01T08:00:00.000Z'),
        }),
      )
      expect(adopted.people).toEqual([
        expect.objectContaining({ firstName: 'Eva', lastName: 'Živá', dateOfBirth: new Date('1980-01-02') }),
      ])
      expect(await inCentre(db, centre.id, (tx) => tx.customerProfile.count({ where: { centreId: centre.id } }))).toBe(
        1,
      )
    }, 90_000)

    it('a phone never matches: a new profile beside the live one, whoever it is', async () => {
      const centre = await freshCentre(db)
      const live = await liveProfile(centre.id, { phoneE164: '+420700000333', emailNormalized: 'jina@example.com' })
      await harness.commitFolder(
        centre,
        harness.folder({ customers: customersCsv({ id: 'T', last_name: 'Telefon', phone: '+420700000333' }) }),
      )
      const created = await profileOf(db, centre.id, 'T')
      expect(created.id).not.toBe(live.id)
      expect(created.phoneE164).toBe('+420700000333')
    }, 90_000)

    it('a live e-mail in another centre matches nothing', async () => {
      const centre = await freshCentre(db)
      const other = await freshCentre(db)
      const mail = 'dva-domovy@example.com'
      const elsewhere = await liveProfile(other.id, { emailNormalized: mail })
      await harness.commitFolder(
        centre,
        harness.folder({ customers: customersCsv({ id: 'X', last_name: 'Host', email: mail }) }),
      )
      const created = await profileOf(db, centre.id, 'X')
      expect(created.id).not.toBe(elsewhere.id)
      expect(created.centreId).toBe(centre.id)
    }, 90_000)
  })

  describe('design §10.2: numbers', () => {
    it('a number is kept as it is', async () => {
      const centre = await freshCentre(db)
      await harness.commitFolder(
        centre,
        harness.folder({
          customers: customersCsv(
            { id: 'N', last_name: 'Číselná', customer_number: 'A-2002/7' },
            { id: 'M', last_name: 'Číselná', customer_number: '2002' },
          ),
        }),
      )
      expect((await profileOf(db, centre.id, 'N')).customerNumber).toBe('A-2002/7')
      expect((await profileOf(db, centre.id, 'M')).customerNumber).toBe('2002')
    }, 90_000)

    it('a blank number never collides with a later imported 100005, nor a later walk-in with an imported one', async () => {
      const centre = await freshCentre(db)
      await harness.commitFolder(
        centre,
        harness.folder({
          customers: customersCsv(
            { id: 'BLANK', last_name: 'Bez čísla' },
            { id: 'HIGH', last_name: 'Vysoké', customer_number: HIGH_NUMBER },
          ),
        }),
      )
      const blank = await profileOf(db, centre.id, 'BLANK')
      expect(Number(blank.customerNumber)).toBeGreaterThan(Number(HIGH_NUMBER))
      expect((await profileOf(db, centre.id, 'HIGH')).customerNumber).toBe(HIGH_NUMBER)
      const walkIn = await inCentre(db, centre.id, (tx) =>
        tx.customerProfile.create({ data: { centreId: centre.id, language: 'cs' } }),
      )
      expect(Number(walkIn.customerNumber)).toBeGreaterThan(Number(blank.customerNumber))
    }, 90_000)

    it('a number too long to reach never moves the sequence, and the sequence never goes back', async () => {
      const centre = await freshCentre(db)
      const next = async () =>
        inCentre(db, centre.id, async (tx) => {
          const [row] = await tx.$queryRaw<{ n: bigint }[]>`SELECT nextval('customer_number_seq') AS n`
          return Number(row?.n)
        })
      const before = await next()
      await harness.commitFolder(
        centre,
        harness.folder({
          customers: customersCsv(
            { id: 'LONG', last_name: 'Dlouhé', customer_number: '1234567890' },
            { id: 'LOW', last_name: 'Nízké', customer_number: '5' },
          ),
        }),
      )
      const after = await next()
      expect(after).toBeGreaterThan(before)
      expect(after).toBeLessThan(before + 10)
    }, 90_000)

    it('a live number held by someone else blocks at check, and commit refuses', async () => {
      const centre = await freshCentre(db)
      await liveProfile(centre.id, { customerNumber: '100002', emailNormalized: 'drzitel@example.com' })
      const { batchId, report } = await harness.prepare(
        centre,
        harness.folder({ customers: customersCsv({ id: 'O', last_name: 'Obsazené', customer_number: '100002' }) }),
      )
      expect(report.blockerCount).toBe(1)
      const rows = await stagedRows(db, centre.id, batchId)
      expect(rows[0]?.problems?.[0]?.code).toBe('CUSTOMER_NUMBER_TAKEN')
      await expect(
        harness.commit({ batchId, reportSha8: report.reportSha8, acceptSkips: report.skipCount }),
      ).rejects.toMatchObject({ code: 'BLOCKERS' })
    }, 60_000)
  })

  describe('design §3.4, §10.3: what loads with a profile', () => {
    it('an anonymised source row comes through the fixed label, with no contact and a number of its own', async () => {
      const centre = await freshCentre(db)
      await harness.commitFolder(
        centre,
        harness.folder({
          customers: customersCsv({
            id: 'ANON',
            first_name: 'Skutečné',
            last_name: 'Jméno',
            email: 'skutecne@example.com',
            phone: '+420700000444',
            customer_number: '321',
            last_visit_at: '2029-05-01T10:00',
            anonymised_at: '2029-05-05T10:00',
          }),
        }),
      )
      const profile = await profileOf(db, centre.id, 'ANON')
      expect(profile).toEqual(
        expect.objectContaining({
          emailNormalized: null,
          phoneE164: null,
          phoneRaw: null,
          customerNumber: `anon-${profile.id}`,
          userAccountId: null,
          // When they were last seen is theirs too (review of a4d6416a M1).
          lastActivityAt: null,
          importedLastVisitAt: null,
          anonymisedAt: new Date('2029-05-05T08:00:00.000Z'),
          deletedAt: new Date('2029-05-05T08:00:00.000Z'),
        }),
      )
      expect(profile.people[0]).toEqual(expect.objectContaining({ ...ANONYMISED_NAME.cs, dateOfBirth: null }))
    }, 90_000)

    it('a row the source anonymised since the last load takes its last visit away, too', async () => {
      const centre = await freshCentre(db)
      const row = { id: 'POZDEJI', first_name: 'Skutečné', last_name: 'Jméno', last_visit_at: '2029-05-01T10:00' }
      await harness.commitFolder(centre, harness.folder({ customers: customersCsv(row) }))
      expect(await profileOf(db, centre.id, 'POZDEJI')).toEqual(
        expect.objectContaining({
          lastActivityAt: new Date('2029-05-01T08:00:00.000Z'),
          importedLastVisitAt: new Date('2029-05-01T08:00:00.000Z'),
        }),
      )

      await harness.commitFolder(
        centre,
        harness.folder({ customers: customersCsv({ ...row, anonymised_at: '2029-05-05T10:00' }) }),
      )

      expect(await profileOf(db, centre.id, 'POZDEJI')).toEqual(
        expect.objectContaining({
          lastActivityAt: null,
          importedLastVisitAt: null,
          anonymisedAt: new Date('2029-05-05T08:00:00.000Z'),
        }),
      )
    }, 120_000)

    it('a block needs the acting staff member, keeps its source date, and a long reason fits the CHECK', async () => {
      const centre = await freshCentre(db)
      await harness.commitFolder(
        centre,
        harness.folder({
          customers: customersCsv(
            { id: 'B1', last_name: 'Blok', blocked_at: '2029-02-03T10:00', block_reason: 'x'.repeat(300) },
            { id: 'B2', last_name: 'Blok', block_reason: 'Bez data' },
          ),
        }),
      )
      const first = await profileOf(db, centre.id, 'B1')
      expect(first.blockedByStaffId).toBe(centre.staffId)
      expect(first.blockedAt).toEqual(new Date('2029-02-03T09:00:00.000Z'))
      expect(first.blockReason).toHaveLength(200)
      const second = await profileOf(db, centre.id, 'B2')
      expect(second).toEqual(expect.objectContaining({ blockReason: 'Bez data', blockedByStaffId: centre.staffId }))
      expect(second.blockedAt).toEqual(new Date('2030-03-23T21:00:00.000Z'))
    }, 90_000)

    it("last_visit_at and created_at are the source's", async () => {
      const centre = await freshCentre(db)
      await harness.commitFolder(
        centre,
        harness.folder({
          customers: customersCsv({
            id: 'V',
            last_name: 'Datum',
            created_at: '2027-10-11T08:14',
            last_visit_at: '2030-01-13T20:00',
          }),
        }),
      )
      const profile = await profileOf(db, centre.id, 'V')
      expect(profile.createdAt).toEqual(new Date('2027-10-11T06:14:00.000Z'))
      expect(profile.lastActivityAt).toEqual(new Date('2030-01-13T19:00:00.000Z'))
      expect(profile.importedLastVisitAt).toEqual(new Date('2030-01-13T19:00:00.000Z'))
    }, 90_000)

    it('notes carry the acting staff member and "Import: ", and a long one splits into parts in order', async () => {
      const centre = await freshCentre(db)
      await harness.commitFolder(
        centre,
        harness.folder({
          customers: customersCsv({ id: 'P', last_name: 'Poznámka' }),
          customer_notes: csv(
            'id,customer_id,text,created_at',
            `N1,P,${'a'.repeat(LONG_NOTE_LENGTH)},2029-09-01T10:00`,
            'N2,P,Krátká,',
          ),
        }),
      )
      const { notes } = await profileOf(db, centre.id, 'P')
      expect(notes.map((note) => note.authorStaffId)).toEqual(notes.map(() => centre.staffId))
      expect(notes.every((note) => note.text.startsWith('Import: '))).toBe(true)
      expect(notes.every((note) => note.text.length <= PART_LENGTH)).toBe(true)
      expect(notes.slice(0, 3).map((note) => note.text.length)).toEqual([500, 500, 24])
      expect(notes.at(-1)?.text).toBe('Import: Krátká')
      expect(notes.at(-1)?.createdAt).toEqual(new Date('2030-03-23T21:00:00.000Z'))
    }, 90_000)

    it('group memberships load as imported, dates as they are; an overlap with a live one stays reported', async () => {
      const centre = await freshCentre(db)
      const group = await inCentre(db, centre.id, (tx) =>
        tx.customerGroup.create({
          data: { centreId: centre.id, name: 'Členové', sortOrder: 1, joinRule: 'manual', validityKind: 'permanent' },
        }),
      )
      const live = await liveProfile(centre.id, { emailNormalized: 'clen@example.com' })
      await inCentre(db, centre.id, (tx) =>
        tx.customerGroupMembership.create({
          data: {
            centreId: centre.id,
            groupId: group.id,
            customerProfileId: live.id,
            source: 'manual',
            validFrom: new Date('2029-01-01'),
          },
        }),
      )
      const { batchId, report } = await harness.prepare(
        centre,
        harness.folder({
          customers: customersCsv(
            { id: 'C1', last_name: 'Člen', email: 'clen@example.com' },
            { id: 'C2', last_name: 'Nový' },
          ),
          customer_groups: csv('id,name', 'G,Členové'),
          group_memberships: csv(
            'customer_id,group_id,valid_from,valid_until',
            'C1,G,2029-06-01,2029-12-31',
            'C2,G,2029-06-01,2029-12-31',
          ),
        }),
      )
      expect(report.blockerCount).toBe(0)
      await harness.commit({ batchId, reportSha8: report.reportSha8, acceptSkips: report.skipCount })

      const rows = (await stagedRows(db, centre.id, batchId)).filter(({ file }) => file === 'group_memberships')
      expect(rows[0]?.plan).toBe('skip')
      expect(rows[0]?.problems?.[0]?.code).toBe('MEMBERSHIP_OVERLAP')
      const created = await profileOf(db, centre.id, 'C2')
      await inCentre(db, centre.id, async (tx) => {
        expect(await tx.customerGroupMembership.findMany({ where: { customerProfileId: live.id } })).toEqual([
          expect.objectContaining({ source: 'manual' }),
        ])
        expect(await tx.customerGroupMembership.findMany({ where: { customerProfileId: created.id } })).toEqual([
          expect.objectContaining({
            source: 'imported',
            validFrom: new Date('2029-06-01'),
            validUntil: new Date('2029-12-31'),
            grantedByStaffId: null,
          }),
        ])
      })
    }, 90_000)
  })

  it('a file naming a raw uuid of another centre finds nothing: RLS and the ref both stand', async () => {
    const centre = await freshCentre(db)
    const other = await freshCentre(db)
    const foreign = await liveProfile(other.id, { emailNormalized: 'ciz@example.com' })
    const { batchId, report } = await harness.prepare(
      centre,
      harness.folder({
        customers: customersCsv({ id: 'K', last_name: 'Místní' }),
        customer_notes: csv('id,customer_id,text', `N,${foreign.id},Cizí`),
      }),
    )
    expect(report.skipCount).toBe(1)
    await harness.commit({ batchId, reportSha8: report.reportSha8, acceptSkips: 1 })
    expect(
      await inCentre(db, other.id, (tx) => tx.customerNote.count({ where: { customerProfileId: foreign.id } })),
    ).toBe(0)
  }, 90_000)
})
