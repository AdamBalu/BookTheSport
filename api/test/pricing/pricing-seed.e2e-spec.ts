import { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { GroupJoinRule, PriceListStatus } from '../../generated/prisma'
import { CATALOGUE_IDS, seedCatalogue } from '../../prisma/seed/catalogue.seed'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { seedIdentities } from '../../prisma/seed/identities.seed'
import { PRICING_IDS, seedPricing } from '../../prisma/seed/pricing.seed'
import { addDays, todayIn } from '../../src/catalogue/availability/local-time'
import { PRICE_LISTS_PATH, PRICING_PATH, PUBLISH_PATH } from '../../src/pricing/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { createTestApp } from '../create-app'
import { getAuthHeader } from '../utils/auth.utils'
import { centreUrl, inCentre, seedTestCentres } from '../utils/centre.utils'

const JIH = CENTRE_IDS.jih
const LISTS = centreUrl('jih', `/${PRICING_PATH}/${PRICE_LISTS_PATH}`)
const EVERY_DAY = [1, 2, 3, 4, 5, 6, 7]

/**
 * The seed survives what a person did: a list published over a seeded one (a real replacement stopped `npm run seed` with
 * `pricing_price_list_no_overlap` on the shared database) is archived, and the seeded list comes back whole.
 */
describe('Pricing seed over a published replacement', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let defaultGroupId: string

  const body = (overrides: object) => ({
    activityId: CATALOGUE_IDS.activities.squash,
    supersedesId: PRICING_IDS.priceLists.squash,
    name: 'Squash, a person replaced it',
    validFrom: addDays(todayIn('Europe/Prague', new Date()), 1),
    validTo: null,
    unit: 'per_hour',
    vatRateBp: 2100,
    surfaceFilter: null,
    indoorFilter: null,
    rows: [
      {
        weekdays: EVERY_DAY,
        publicHoliday: false,
        startMinute: 420,
        endMinute: 1320,
        cells: [{ groupId: defaultGroupId, amountMinor: 55_500 }],
      },
    ],
    surcharges: [],
    ...overrides,
  })
  const statusOf = (id: string) =>
    inCentre(db, JIH, (tx) =>
      tx.priceList.findUniqueOrThrow({ where: { id }, select: { status: true, validTo: true } }),
    )
  const publish = async (overrides: object): Promise<string> => {
    const created = await request(app.getHttpServer())
      .post(LISTS)
      .set(getAuthHeader('test-centre-admin'))
      .send(body(overrides))
      .expect(201)
    const id = (created.body as { id: string }).id
    await request(app.getHttpServer())
      .post(`${LISTS}/${id}/${PUBLISH_PATH}`)
      .set(getAuthHeader('test-centre-admin'))
      .expect(200)
    return id
  }

  beforeAll(async () => {
    app = await createTestApp()
    db = await seedTestCentres(app)
    await seedIdentities(db)
    await seedCatalogue(db)
    await seedPricing(db)
    defaultGroupId = await inCentre(db, JIH, async (tx) => {
      const { id } = await tx.customerGroup.findFirstOrThrow({
        where: { centreId: JIH, joinRule: GroupJoinRule.automatic },
        select: { id: true },
      })
      return id
    })
  }, 120_000)

  afterAll(async () => {
    await app.close()
  })

  it('archives the replacement, brings the seeded list back whole, and a second run changes nothing', async () => {
    const replacement = await publish({})
    expect((await statusOf(PRICING_IDS.priceLists.squash)).validTo).not.toEqual(new Date('2027-08-31'))
    expect((await statusOf(replacement)).status).toBe(PriceListStatus.published)

    await seedPricing(db)

    expect(await statusOf(replacement)).toEqual(expect.objectContaining({ status: PriceListStatus.archived }))
    expect(await statusOf(PRICING_IDS.priceLists.squash)).toEqual({
      status: PriceListStatus.published,
      validTo: new Date('2027-08-31'),
    })
    await seedPricing(db)
    expect((await statusOf(replacement)).status).toBe(PriceListStatus.archived)
  })

  it('leaves alone a published list that overlaps nothing the seed writes, or carries another filter', async () => {
    const otherFilter = await publish({ supersedesId: null, name: 'Squash, indoor only', indoorFilter: true })
    const later = await publish({
      supersedesId: null,
      name: 'Squash, the year after',
      validFrom: '2027-09-01',
      validTo: '2028-08-31',
    })

    await seedPricing(db)

    expect((await statusOf(otherFilter)).status).toBe(PriceListStatus.published)
    expect((await statusOf(later)).status).toBe(PriceListStatus.published)
  })
})
