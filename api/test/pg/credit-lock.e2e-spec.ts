import { INestApplication } from '@nestjs/common'

import { LedgerTransactionKind } from '../../generated/prisma'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { seedIdentities } from '../../prisma/seed/identities.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { CreditService } from '../../src/sales/credit/credit.service'
import { postLedger } from '../../src/sales/ledger/posting'
import { createTestApp } from '../create-app'
import { readPgSmokeRun } from '../pg-db'
import { inCentre, seedTestCentres } from '../utils/centre.utils'

const JIH = CENTRE_IDS.jih
const PROFILE = PEOPLE_IDS.jihCustomer
const MS_TO_BE_SURE_IT_WAITS = 300

/** Credit design §2.1, on real PostgreSQL: one lock for everything that takes credit down. PGlite has one connection. */
describe('The credit lock on real PostgreSQL', () => {
  if (!readPgSmokeRun()) throw new Error('test/pg/ runs only under `npm run test:e2e:pg`.')

  let app: INestApplication
  let db: ExtendedPrismaClient

  beforeAll(async () => {
    app = await createTestApp()
    db = await seedTestCentres(app)
    await seedIdentities(db)
    await inCentre(db, JIH, (tx) =>
      postLedger(tx, {
        kind: LedgerTransactionKind.opening_balance,
        actor: { kind: 'import', staffId: null },
        occurredAt: new Date(),
        entries: [
          { account: { kind: 'system', system: 'migration_equity' }, amountMinor: 1_000 },
          { account: { kind: 'customer_credit', profileId: PROFILE }, amountMinor: -1_000 },
        ],
      }),
    )
  })

  afterAll(async () => {
    await app.close()
  })

  it('makes a second taker wait until the first transaction ends', async () => {
    const service = app.get(CreditService)
    const order: string[] = []
    let release = (): void => undefined
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    let locked = (): void => undefined
    const first = new Promise<void>((resolve) => {
      locked = resolve
    })
    const holder = inCentre(db, JIH, async (tx) => {
      await service.lock(tx, PROFILE)
      order.push('first holds')
      locked()
      await held
      order.push('first ends')
    })
    await first
    const waiter = inCentre(db, JIH, async (tx) => {
      await service.lock(tx, PROFILE)
      order.push('second holds')
    })
    await new Promise((resolve) => setTimeout(resolve, MS_TO_BE_SURE_IT_WAITS))
    expect(order).toEqual(['first holds'])
    release()
    await Promise.all([holder, waiter])
    expect(order).toEqual(['first holds', 'first ends', 'second holds'])
  })
})
