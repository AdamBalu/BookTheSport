import { INestApplicationContext } from '@nestjs/common'
import { randomUUID } from 'node:crypto'

import { seedDefaultBookingRules } from '../../prisma/seed/booking.seed'
import { CENTRE_IDS, seedCentres } from '../../prisma/seed/centres.seed'
import { seedIdentities } from '../../prisma/seed/identities.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { addDays, LocalDate } from '../../src/catalogue/availability/local-time'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { CreditService } from '../../src/sales/credit/credit.service'
import { CreditCronModule } from '../../src/sales/credit/cron/credit-cron.module'
import { CreditExpiryTask } from '../../src/sales/credit/cron/credit-expiry.task'
import { postLedger } from '../../src/sales/ledger/posting'
import { TenantDb } from '../../src/tenancy/tenant-db.service'
import { createTestTaskContext } from '../create-app'
import { readPgSmokeRun } from '../pg-db'
import { anchorFor, clearCredit, plantCredit, plantWarning, RULE_MONTHS } from '../sales/credit-fixtures'
import { jihAt } from '../utils/booking.utils'
import { inCentre } from '../utils/centre.utils'

const JIH = CENTRE_IDS.jih
const JANA = PEOPLE_IDS.jihCustomer
const TODAY: LocalDate = '2027-06-15'
const NOW = jihAt(TODAY, '12:00')
const LAST_DAY = addDays(TODAY, -1)
const ROUNDS = 5
const ACCOUNTS = 620
const FEW_ACCOUNTS = 3
const SYSTEM = { kind: 'system', staffId: null } as const

/** Credit design §7, Review Focus 7 and 8, on real PostgreSQL: PGlite has one connection and swallows a failed COMMIT. */
describe('Credit expiry on real PostgreSQL', () => {
  if (!readPgSmokeRun()) throw new Error('test/pg/ runs only under `npm run test:e2e:pg`.')

  let context: INestApplicationContext
  let db: ExtendedPrismaClient
  let task: CreditExpiryTask
  let tenantDb: TenantDb
  let credit: CreditService

  /** What C3's spend will do: the lock, `available`, then the posting. Refuses by answering false, never by throwing. */
  const spend = (amountMinor: number) =>
    tenantDb.run(JIH, async (tx) => {
      await credit.lock(tx, JANA)
      if ((await credit.available(tx, JANA, NOW)) < amountMinor) return false
      await postLedger(tx, {
        kind: 'credit_spend',
        actor: SYSTEM,
        occurredAt: new Date(NOW.getTime() - 86_400_000 * 400),
        entries: [
          { account: { kind: 'customer_credit', profileId: JANA }, amountMinor },
          { account: { kind: 'system', system: 'revenue' }, amountMinor: 0 - amountMinor },
        ],
      })
      return true
    })

  const expired = () =>
    inCentre(db, JIH, async (tx) => {
      const row = await tx.ledgerEntry.aggregate({
        where: { transaction: { kind: 'credit_expiry' }, account: { centreId: JIH, kind: 'customer_credit' } },
        _sum: { amountMinor: true },
      })
      return Number(row._sum.amountMinor ?? 0n)
    })

  beforeAll(async () => {
    ;({ context, db } = await createTestTaskContext(CreditCronModule))
    await seedCentres(db)
    await seedDefaultBookingRules(db)
    await seedIdentities(db)
    await inCentre(db, JIH, (tx) =>
      tx.centreSettings.update({ where: { centreId: JIH }, data: { creditExpiryMonths: RULE_MONTHS } }),
    )
    task = context.get(CreditExpiryTask)
    tenantDb = context.get(TenantDb)
    credit = context.get(CreditService)
  })

  afterEach(async () => {
    await inCentre(db, JIH, async (tx) => {
      await tx.notificationOutbox.deleteMany({ where: { centreId: JIH } })
      await clearCredit(tx, JIH)
    })
  })

  afterAll(async () => {
    await context.close()
  })

  it('meets a parallel spend with neither failing and the balance never below 0', async () => {
    await plantWarning(db, JIH, JANA, LAST_DAY, { status: 'sent', sentAt: jihAt(addDays(TODAY, -40), '09:00') })
    for (let round = 0; round < ROUNDS; round += 1) {
      await inCentre(db, JIH, (tx) => plantCredit(tx, JANA, 50_000, anchorFor(LAST_DAY)))
      const before = await expired()

      const [, spent] = await Promise.all([task.run(NOW), spend(30_000)])

      // Whoever went first, nothing is taken twice: a spend after the expiry is refused, an expiry after a spend takes the rest.
      expect(await expired()).toBe(before + (spent ? 20_000 : 50_000))
      expect(await inCentre(db, JIH, (tx) => credit.balance(tx, JANA))).toBe(0)
    }
  })

  /** Every query of every step of the run, whatever its shape. */
  const countingRuns = (): (() => number) => {
    let queries = 0
    const run = tenantDb.run.bind(tenantDb)
    jest.spyOn(tenantDb, 'run').mockImplementation(((centreId: string, fn: (tx: unknown) => Promise<unknown>) =>
      run(centreId, (tx) => {
        const counted = <T extends object>(target: T): T =>
          new Proxy(target, {
            get(from, key, receiver) {
              const value: unknown = Reflect.get(from, key, receiver)
              if (typeof value === 'function')
                return (...args: unknown[]) => {
                  queries += 1
                  return (value as (...a: unknown[]) => unknown).apply(from, args)
                }
              return typeof value === 'object' && value !== null ? counted(value) : value
            },
          })
        return fn(counted(tx))
      })) as typeof tenantDb.run)
    return () => queries
  }

  /** Many desk profiles with an e-mail and a balance, in a few statements, as `volume.ts` writes its customers. */
  const plantAccounts = (count: number, occurredAt: Date) =>
    db.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.centre_id', ${JIH}, true)`
        const ids = Array.from({ length: count }, () => randomUUID())
        await tx.customerProfile.createMany({
          data: ids.map((id) => ({
            id,
            centreId: JIH,
            language: 'cs' as const,
            trustedPayLater: true,
            emailNormalized: `${id}@example.test`,
          })),
        })
        for (const id of ids) await plantCredit(tx, id, 10_000, occurredAt)
        return ids
      },
      { maxWait: 10_000, timeout: 600_000 },
    )
  const dropAccounts = (ids: readonly string[]) =>
    inCentre(db, JIH, async (tx) => {
      await tx.notificationOutbox.deleteMany({ where: { centreId: JIH } })
      await clearCredit(tx, JIH)
      await tx.customerProfile.deleteMany({ where: { id: { in: [...ids] } } })
    })

  it('walks a centre in a fixed number of reads, whatever its size up to a page', async () => {
    // Not due yet: the walk reads them and writes nothing.
    const few = await plantAccounts(FEW_ACCOUNTS, anchorFor(addDays(TODAY, 200)))
    const measure = countingRuns()
    await task.run(NOW)
    const readsOfFew = measure()
    jest.restoreAllMocks()
    await dropAccounts(few)

    const many = await plantAccounts(ACCOUNTS - 200, anchorFor(addDays(TODAY, 200)))
    const measureMany = countingRuns()
    await task.run(NOW)
    const readsOfMany = measureMany()
    jest.restoreAllMocks()
    await dropAccounts(many)

    expect(readsOfMany).toBe(readsOfFew)
  })

  it('acts on at most 500 accounts of a centre per run, and the next run walks on', async () => {
    const ids = await plantAccounts(ACCOUNTS, anchorFor(addDays(TODAY, 10)))
    const count = () => inCentre(db, JIH, (tx) => tx.notificationOutbox.count({ where: { centreId: JIH } }))

    await task.run(NOW)
    expect(await count()).toBe(500)

    await task.run(NOW)
    expect(await count()).toBe(ACCOUNTS)

    await task.run(NOW)
    expect(await count()).toBe(ACCOUNTS)
    await dropAccounts(ids)
  })
})
