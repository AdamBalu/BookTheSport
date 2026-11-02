import { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { CATALOGUE_IDS, seedCatalogue } from '../../prisma/seed/catalogue.seed'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { seedIdentities } from '../../prisma/seed/identities.seed'
import { seedPricing } from '../../prisma/seed/pricing.seed'
import { CATALOGUE_TAG, RESOURCES_PATH } from '../../src/catalogue/config'
import { DESK_QUOTES_PATH, PRICE_LISTS_PATH, PRICING_PATH, PUBLISH_PATH } from '../../src/pricing/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { createTestApp } from '../create-app'
import { getAuthHeader } from '../utils/auth.utils'
import { centreUrl, seedTestCentres } from '../utils/centre.utils'
import { freezeDate } from '../utils/clock.utils'
import { defaultGroupIdOf } from '../utils/pricing.utils'

const ACT = CATALOGUE_IDS.activities
const PRICE_LISTS = `/${PRICING_PATH}/${PRICE_LISTS_PATH}`
const DESK_QUOTES = `/${PRICING_PATH}/${DESK_QUOTES_PATH}`
const RESOURCES = `/${CATALOGUE_TAG}/${RESOURCES_PATH}`
/** The seeded Badminton courts, which no seeded list prices. */
const court = (n: number) => `ca7a0000-0000-4000-8000-0000000${String(20000 + n)}`
const KURT_1 = court(7)
const KURT_2 = court(8)
const NOW = '2026-11-01T08:00:00.000Z'
const MON_0900 = '2026-11-02T08:00:00.000Z'
const EVERYWHERE = 10_000
const ON_OTHER = 20_000

/** Sport presets design, decision 9: a surface name is a label, and a list filtered to `other` prices every named one. */
describe('A price list on the surface `other` (RES-10)', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let anyList: string
  let otherList: string

  const admin = (method: 'post' | 'patch', path: string, body?: object) =>
    request(app.getHttpServer())[method](centreUrl('jih', path)).set(getAuthHeader('test-centre-admin')).send(body)

  const publishedList = async (amountMinor: number, surfaceFilter: string | null, groupId: string): Promise<string> => {
    const created = await admin('post', PRICE_LISTS, {
      activityId: ACT.badminton,
      supersedesId: null,
      name: surfaceFilter ?? 'Badminton',
      validFrom: '2026-11-01',
      validTo: null,
      unit: 'per_hour',
      vatRateBp: 2100,
      surfaceFilter,
      indoorFilter: null,
      rows: [
        {
          weekdays: [1, 2, 3, 4, 5, 6, 7],
          publicHoliday: false,
          startMinute: 420,
          endMinute: 1320,
          cells: [{ groupId, amountMinor }],
        },
      ],
      surcharges: [],
    }).expect(201)
    await admin('post', `${PRICE_LISTS}/${created.body.id as string}/${PUBLISH_PATH}`).expect(200)
    return created.body.id as string
  }

  /** Which list prices a desk quote of the court, and for how much. */
  const quoted = async (resourceId: string) => {
    const res = await request(app.getHttpServer())
      .post(centreUrl('jih', DESK_QUOTES))
      .set(getAuthHeader('test-reception'))
      .send({
        activityId: ACT.badminton,
        resourceId,
        startsAt: MON_0900,
        minutes: 60,
        addOns: [],
        customerProfileId: null,
      })
      .expect(200)
    const [line] = res.body.lines as { priceListId: string; amountMinor: number }[]
    return { priceListId: line?.priceListId, amountMinor: line?.amountMinor }
  }

  beforeAll(async () => {
    freezeDate(NOW)
    app = await createTestApp()
    db = await seedTestCentres(app)
    await seedIdentities(db)
    await seedCatalogue(db)
    await seedPricing(db)
    const groupId = await defaultGroupIdOf(db, CENTRE_IDS.jih)
    anyList = await publishedList(EVERYWHERE, null, groupId)
    otherList = await publishedList(ON_OTHER, 'other', groupId)
    await admin('patch', `${RESOURCES}/${KURT_1}`, { surface: 'other', surfaceName: 'Tartan' }).expect(200)
    await admin('patch', `${RESOURCES}/${KURT_2}`, { surface: 'other', surfaceName: 'Taraflex' }).expect(200)
  })

  afterAll(async () => {
    jest.useRealTimers()
    await app.close()
  })

  it('prices two differently named surfaces alike, and a court moved to clay leaves the list', async () => {
    const onOther = { priceListId: otherList, amountMinor: ON_OTHER }
    expect(await quoted(KURT_1)).toEqual(onOther)
    expect(await quoted(KURT_2)).toEqual(onOther)

    await admin('patch', `${RESOURCES}/${KURT_2}`, { surface: 'clay' }).expect(200)
    expect(await quoted(KURT_2)).toEqual({ priceListId: anyList, amountMinor: EVERYWHERE })
    expect(await quoted(KURT_1)).toEqual(onOther)
  })
})
