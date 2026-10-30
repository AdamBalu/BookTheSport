import { INestApplication } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'
import request from 'supertest'

import { GroupJoinRule, GroupValidityKind } from '../../generated/prisma'
import { PRICING_IDS } from '../../prisma/seed/pricing.seed'
import { fromLocalDate } from '../../src/catalogue/availability/local-time'
import { GROUP_MEMBERSHIPS_PATH } from '../../src/customer-desk/config'
import { ARCHIVE_PATH, CUSTOMER_GROUPS_PATH, PRICING_PATH } from '../../src/pricing/config'
import { PricingModule } from '../../src/pricing/pricing.module'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { ConfigScope } from '../../src/tenancy/config-scope'
import { createCardTestApp, deskProfile, JIH } from '../customer-desk/card-fixtures'
import { customerUrl } from '../customer-desk/desk-fixtures'
import { getAuthHeader } from '../utils/auth.utils'
import { centreUrl, inCentre, OwnerTx } from '../utils/centre.utils'
import { freezeDate } from '../utils/clock.utils'

const AT = '2026-11-04T09:00:00.000Z'
const TODAY = '2026-11-04'

interface Rule {
  validityKind: GroupValidityKind
  validUntilDate?: Date
  validUntilMmdd?: number
  validityMonths?: number
}

/**
 * Customers T5 (design §2.4, §6.2; PRC-3, XC-26): `GroupMembershipsService`, pricing's one write path of memberships.
 * A grant's `validUntil` is `defaultValidUntil` of the group's rule from the centre's today; a rule that already ended
 * grants nothing; grants take the configuration lock shared, while a group archive keeps taking it exclusively.
 */
describe('GroupMembershipsService', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let customer: string
  const groups: Record<string, string> = {}

  const onJih = <T>(fn: (tx: OwnerTx) => Promise<T>): Promise<T> => inCentre(db, JIH, fn)
  const grant = (groupId: string) =>
    request(app.getHttpServer())
      .post(customerUrl(GROUP_MEMBERSHIPS_PATH, customer))
      .set(getAuthHeader('test-centre-admin'))
      .send({ groupId })

  beforeAll(async () => {
    ;({ app, db } = await createCardTestApp())
    const rules: Record<string, Rule> = {
      yearly: { validityKind: GroupValidityKind.yearly, validUntilMmdd: 630 },
      yearlyToday: { validityKind: GroupValidityKind.yearly, validUntilMmdd: 1104 },
      months: { validityKind: GroupValidityKind.months, validityMonths: 3 },
      ended: { validityKind: GroupValidityKind.until_date, validUntilDate: fromLocalDate('2026-11-03') },
    }
    await onJih(async (tx) => {
      customer = await deskProfile(tx, { firstName: 'Jana', lastName: 'Malá', phoneE164: null })
      for (const [index, [key, rule]] of Object.entries(rules).entries())
        groups[key] = (
          await tx.customerGroup.create({
            data: {
              centreId: JIH,
              name: `Pravidlo ${key}`,
              sortOrder: 10 + index,
              joinRule: GroupJoinRule.manual,
              ...rule,
            },
          })
        ).id
    })
  })

  beforeEach(() => {
    freezeDate(AT)
  })

  afterEach(async () => {
    jest.useRealTimers()
    jest.restoreAllMocks()
    await onJih((tx) => tx.customerGroupMembership.deleteMany({ where: { customerProfileId: customer } }))
  })

  afterAll(async () => {
    await app.close()
  })

  it.each([
    ['a yearly rule: the next 30 June', 'yearly', '2027-06-30'],
    ['a yearly rule whose day is today: today', 'yearlyToday', TODAY],
    ['a months rule: today + 3 months − 1 day', 'months', '2027-02-03'],
  ])('grants with %s', async (_label, key, validUntil) => {
    const res = await grant(groups[key] ?? '')
    expect({ status: res.status, validFrom: res.body.validFrom, validUntil: res.body.validUntil }).toEqual({
      status: 201,
      validFrom: TODAY,
      validUntil,
    })
  })

  it('refuses a rule whose end has already passed (400 INVALID_GROUP_VALIDITY)', async () => {
    const res = await grant(groups.ended ?? '')
    expect({ status: res.status, body: res.body }).toEqual({
      status: 400,
      body: {
        statusCode: 400,
        code: 'INVALID_GROUP_VALIDITY',
        message: 'The group’s validity has already ended; change the group before granting it.',
      },
    })
  })

  it('takes the configuration lock shared for a grant and exclusively for a group archive', async () => {
    const txHost = app.get<TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>>(TransactionHost)
    const modes = async () =>
      (
        await txHost.tx.$queryRaw<{ mode: string }[]>`
          SELECT mode FROM pg_locks WHERE locktype = 'advisory' AND granted AND pid = pg_backend_pid() ORDER BY mode`
      ).map((row) => row.mode)
    const config = app.select(PricingModule).get(ConfigScope, { strict: true })
    const seen: Record<string, string[]> = {}
    for (const method of ['lock', 'lockShared'] as const) {
      const original = config[method].bind(config)
      jest.spyOn(config, method).mockImplementation(async () => {
        await original()
        seen[method] = await modes()
      })
    }
    await grant(PRICING_IDS.groups.seniori).expect(201)
    // The grant holds the profile's shared lock too (customers design §6.1).
    expect(seen).toEqual({ lockShared: ['ShareLock', 'ShareLock'] })
    await request(app.getHttpServer())
      .post(centreUrl('jih', `/${PRICING_PATH}/${CUSTOMER_GROUPS_PATH}/${groups.months ?? ''}/${ARCHIVE_PATH}`))
      .set(getAuthHeader('test-centre-admin'))
      .expect(200)
    expect(seen).toEqual({ lockShared: ['ShareLock', 'ShareLock'], lock: ['ExclusiveLock'] })
  })
})
