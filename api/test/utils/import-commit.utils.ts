import { INestApplicationContext } from '@nestjs/common'
import { parse } from 'csv-parse/sync'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { CentreStatus, Currency, Language, StaffRole } from '../../generated/prisma'
import { TestUsername } from '../../prisma/seed/identities.seed'
import { defaultBookingRows } from '../../src/booking/rules/default-booking-rules'
import { CommitInput, CommitResult, CommitService } from '../../src/import/commit/commit.service'
import { FORMAT_FILES } from '../../src/import/format/format'
import { GoliveInput, GoliveService } from '../../src/import/golive/golive.service'
import { PreliveService } from '../../src/import/golive/prelive.service'
import { RevertInput, RevertService } from '../../src/import/revert/revert.service'
import { IMPORT_STEPS } from '../../src/import/steps/import-steps'
import { VerifyService } from '../../src/import/verify/verify.service'
import { defaultGroupRow } from '../../src/pricing/customer-groups/default-group'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { defaultNumberSeriesRows } from '../../src/sales/billing/default-number-series'
import { accountIdOf } from './auth.utils'
import { inCentre } from './centre.utils'
import { changeManifest, DEFECTS_PATH, fixtureCopy, folderOf, importHarness } from './import.utils'
import { createSupportGrant } from './support.utils'

const CUTOVER = '2030-03-23T22:00:00+01:00'
const QUOTE_NEEDED = /[",\r\n]/

export interface FreshCentre {
  id: string
  slug: string
  staffId: string
}

/** A centre of its own, as `POST /platform/centres` would leave it, already `prelive`: a test's writes touch nothing else. */
export async function freshCentre(
  db: ExtendedPrismaClient,
  adminUsername: TestUsername = 'test-centre-admin',
): Promise<FreshCentre> {
  const id = randomUUID()
  const slug = `import-${id.slice(0, 8)}`
  await db.centre.create({
    data: {
      id,
      slug,
      name: `Testov ${slug}`,
      currency: Currency.CZK,
      defaultLanguage: Language.cs,
      timezone: 'Europe/Prague',
      status: CentreStatus.prelive,
      suspendedAt: null,
    },
  })
  const adminAccountId = await accountIdOf(db, adminUsername)
  const staffId = await inCentre(db, id, async (tx) => {
    const booking = defaultBookingRows(id)
    await tx.centreSite.create({ data: { centreId: id, accentColor: '#0F7C6E', secondaryColor: '#F2C14E' } })
    await tx.customerGroup.create({ data: defaultGroupRow(id, Language.cs) })
    await tx.centreSettings.create({ data: booking.settings })
    await tx.cancellationPolicy.create({ data: booking.policy })
    await tx.numberSeries.createMany({ data: defaultNumberSeriesRows(id, 2030) })
    const staff = await tx.staffMember.create({
      data: { centreId: id, userAccountId: adminAccountId, role: StaffRole.centre_admin },
    })
    return staff.id
  })
  return { id, slug, staffId }
}

const quoted = (value: string): string => (QUOTE_NEEDED.test(value) ? `"${value.replaceAll('"', '""')}"` : value)

const writeRows = (path: string, rows: readonly string[][]): void => {
  writeFileSync(path, `${rows.map((row) => row.map(quoted).join(',')).join('\n')}\n`)
}

const readRows = (path: string): string[][] => parse(readFileSync(path), { bom: true, relaxColumnCount: false })

/** Files `commit` loads no step for today. */
const WITHOUT_A_STEP = FORMAT_FILES.filter(({ file }) => !IMPORT_STEPS.some((step) => step.file === file)).map(
  ({ file }) => file,
)

/**
 * The fixture a commit can take (generate-fake-centre, I5's note): every `blocker` and `skip` row of layers `format` and
 * `check` dropped, and every file with no step yet. Nothing else names those rows.
 */
export function loadableFixture(): string {
  const dir = fixtureCopy()
  const dropped = new Map<string, Set<number>>()
  const defects = (readFileSync(DEFECTS_PATH, 'utf8').split('## Defects')[1]?.split('## Not rows')[0] ?? '')
    .split('\n')
    .filter((line) => line.startsWith('| ') && !line.startsWith('| Code') && !line.startsWith('| ---'))
  for (const line of defects) {
    const [, severity = '', layer = '', file = '', row = ''] = line
      .split('|')
      .map((cell) => cell.trim())
      .slice(1)
    if (['blocker', 'skip'].includes(severity) && ['format', 'check'].includes(layer)) {
      dropped.set(file, (dropped.get(file) ?? new Set()).add(Number(row)))
    }
  }
  for (const name of readdirSync(dir)) {
    const file = name.replace('.csv', '')
    if (WITHOUT_A_STEP.includes(file)) {
      rmSync(join(dir, name), { recursive: true, force: true })
    } else if (name.endsWith('.csv') && dropped.has(file)) {
      const [header = [], ...rows] = readRows(join(dir, name))
      writeRows(join(dir, name), [header, ...rows.filter((_, index) => !dropped.get(file)?.has(index + 1))])
    }
  }
  return dir
}

/** One canonical file's rows, changed: a test's own case on top of the fixture. Named by column, as a person reads the file. */
export function changeRows(
  dir: string,
  file: string,
  change: (row: Record<string, string>, index: number) => Record<string, string>,
): void {
  const path = join(dir, `${file}.csv`)
  const [header = [], ...rows] = readRows(path)
  const named = rows.map((cells, index) =>
    change(Object.fromEntries(header.map((column, at) => [column, cells[at] ?? ''])), index),
  )
  writeRows(path, [header, ...named.map((row) => header.map((column) => row[column] ?? ''))])
}

/** A few customers and everything that names them, with all the configuration: the whole path, quickly. */
export function miniFixture(customers: number): string {
  const dir = loadableFixture()
  const [header = [], ...rows] = readRows(join(dir, 'customers.csv'))
  const kept = rows.slice(0, customers)
  writeRows(join(dir, 'customers.csv'), [header, ...kept])
  const ids = new Set(kept.map((row) => row[0]))
  for (const file of [
    'consents',
    'customer_notes',
    'group_memberships',
    'passes',
    'memberships',
    'bookings',
    'visits',
    'debts',
    'credit_balances',
    'past_payments',
    'billing_documents',
  ]) {
    const [head = [], ...lines] = readRows(join(dir, `${file}.csv`))
    const column = head.indexOf('customer_id')
    writeRows(join(dir, `${file}.csv`), [head, ...lines.filter((line) => ids.has(line[column]))])
  }
  return dir
}

/** What a commit test does over and over, on a centre of its own. */
export const commitHarness = (context: INestApplicationContext, db: ExtendedPrismaClient) => {
  const base = importHarness(context)
  const outDir = mkdtempSync(join(tmpdir(), 'bts-commit-report-'))
  const folders: string[] = []
  const commit = (input: CommitInput): Promise<CommitResult> => base.inCls(() => context.get(CommitService).run(input))

  /** Stage one folder, with no check yet: what happens between the two is a test's. */
  const stageFolder = async (centre: FreshCentre, dir: string, sourceLabel = 'fake') => {
    changeManifest(dir, { actingStaffMemberId: centre.staffId, cutoverAt: CUTOVER })
    const grantId = await createSupportGrant(db, 'active', { centreId: centre.id })
    const { batchId } = await base.stage({ centreSlug: centre.slug, grantId, dir, sourceLabel })
    return { batchId, grantId }
  }

  /** Stage and check one folder: `check` writes a real report for `commit` to name. */
  const prepare = async (centre: FreshCentre, dir: string, sourceLabel = 'fake') => {
    const { batchId, grantId } = await stageFolder(centre, dir, sourceLabel)
    const report = await base.check({ batchId, outDir })
    return { batchId, grantId, report }
  }

  const commitFolder = async (centre: FreshCentre, dir: string, sourceLabel = 'fake') => {
    const { batchId, report } = await prepare(centre, dir, sourceLabel)
    expect(report.blockerCount).toBe(0)
    const result = await commit({ batchId, reportSha8: report.reportSha8, acceptSkips: report.skipCount })
    return { batchId, report, result }
  }

  /** A small folder of files by name; removed at `cleanup`. */
  const folder = (files: Readonly<Record<string, string>>): string => {
    const dir = folderOf(files, { cutoverAt: CUTOVER, fullExport: false })
    folders.push(dir)
    return dir
  }
  const remember = (dir: string): string => {
    folders.push(dir)
    return dir
  }

  return {
    ...base,
    commit,
    verify: (batchId: string, grantId?: string) =>
      base.inCls(() =>
        context.get(VerifyService).run({ batchId, ...(grantId === undefined ? {} : { grantId }), outDir }),
      ),
    revert: (input: RevertInput) => base.inCls(() => context.get(RevertService).run(input)),
    golive: (input: GoliveInput) => base.inCls(() => context.get(GoliveService).run(input)),
    prelive: (centreSlug: string) => base.inCls(() => context.get(PreliveService).run({ centreSlug })),
    stageFolder,
    prepare,
    commitFolder,
    folder,
    remember,
    outDir,
    cleanup: () => {
      folders.splice(0).forEach((dir) => {
        rmSync(dir, { recursive: true, force: true })
      })
      rmSync(outDir, { recursive: true, force: true })
    },
  }
}

/**
 * What a centre admin does in `prelive` (design §8.7): created items land archived and price lists draft, so a centre can't open
 * until someone has looked at them. A test that isn't about the gate's own items passes through it with this.
 */
export const reviewedByAdmin = (db: ExtendedPrismaClient, centreId: string) =>
  inCentre(db, centreId, async (tx) => {
    await tx.activity.updateMany({ where: { centreId }, data: { archivedAt: null } })
    await tx.resource.updateMany({ where: { centreId }, data: { archivedAt: null } })
    await tx.customerGroup.updateMany({ where: { centreId }, data: { archivedAt: null } })
    const activities = await tx.activity.findMany({ where: { centreId }, select: { id: true } })
    for (const { id: activityId } of activities) {
      const lists = await tx.priceList.findMany({ where: { centreId, activityId }, orderBy: { id: 'asc' }, take: 1 })
      const [first] = lists
      if (first) {
        // The fixture's lists start in 2030, and the gate reads the real clock.
        await tx.priceList.update({
          where: { id: first.id },
          data: { status: 'published', validFrom: new Date('2020-01-01T00:00:00.000Z') },
        })
      } else {
        await tx.priceList.create({
          data: {
            centreId,
            activityId,
            name: 'Ceník',
            status: 'published',
            validFrom: new Date('2020-01-01T00:00:00.000Z'),
            unit: 'per_hour',
            vatRateBp: 2100,
          },
        })
      }
    }
  })

/** Total writes of a run: what "all zero" means. */
export const writesOf = (result: CommitResult): number =>
  result.steps.reduce((sum, step) => sum + step.inserted + step.updated + step.refs, 0)

export const csv = (header: string, ...rows: readonly string[]): string => [header, ...rows].join('\n') + '\n'

const CUSTOMER_HEADER =
  'id,first_name,last_name,email,phone,language,customer_number,date_of_birth,created_at,last_visit_at,blocked_at,block_reason,anonymised_at'

/** One customers.csv row from what a test cares about. */
const customerRow = (cells: Readonly<Record<string, string>>): string =>
  CUSTOMER_HEADER.split(',')
    .map((column) => quoted(cells[column] ?? ''))
    .join(',')

export const customersCsv = (...rows: readonly Readonly<Record<string, string>>[]): string =>
  csv(CUSTOMER_HEADER, ...rows.map(customerRow))

const BOOKING_HEADER =
  'id,order_id,customer_id,resource_id,activity_id,starts_at,ends_at,status,channel,amount,paid_amount,currency,vat_bp,label,created_at,benefit_provider_id,benefit_cards,benefit_cards_used'

/** One bookings.csv row from what a test cares about. */
export const bookingsCsv = (...rows: readonly Readonly<Record<string, string>>[]): string =>
  csv(
    BOOKING_HEADER,
    ...rows.map((cells) =>
      BOOKING_HEADER.split(',')
        .map((column) => quoted(cells[column] ?? ''))
        .join(','),
    ),
  )

/** The booking a source id became, with everything written with it, through the ref. */
export const bookingOf = async (db: ExtendedPrismaClient, centreId: string, externalId: string, sourceLabel = 'fake') =>
  inCentre(db, centreId, async (tx) => {
    const source = await tx.importSource.findFirstOrThrow({ where: { centreId, label: sourceLabel } })
    const ref = await tx.externalRef.findFirstOrThrow({
      where: { centreId, sourceId: source.id, entityType: 'booking', externalId },
    })
    return tx.booking.findUniqueOrThrow({
      where: { id: ref.entityId },
      include: {
        orderLines: { orderBy: { id: 'asc' } },
        participants: true,
        events: { orderBy: { id: 'asc' } },
        benefitCardUse: true,
        order: { include: { dueParts: { orderBy: { seq: 'asc' } } } },
      },
    })
  })

/** The profile a source id became, with its self person, through the ref (never by name). */
export const profileOf = async (db: ExtendedPrismaClient, centreId: string, externalId: string, sourceLabel = 'fake') =>
  inCentre(db, centreId, async (tx) => {
    const source = await tx.importSource.findFirstOrThrow({ where: { centreId, label: sourceLabel } })
    const ref = await tx.externalRef.findFirstOrThrow({
      where: { centreId, sourceId: source.id, entityType: 'customer_profile', externalId },
    })
    return tx.customerProfile.findUniqueOrThrow({
      where: { id: ref.entityId },
      include: { people: true, consents: { orderBy: { id: 'asc' } }, notes: { orderBy: { createdAt: 'asc' } } },
    })
  })
