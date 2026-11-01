import { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { CATALOGUE_IDS, seedCatalogue } from '../../prisma/seed/catalogue.seed'
import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { seedIdentities } from '../../prisma/seed/identities.seed'
import { PEOPLE_IDS } from '../../prisma/seed/people.ids'
import { StaffRoleEnum } from '../../src/auth/authorization/staff-role.enum'
import { ACTIVITIES_PATH, ARCHIVE_PATH as CATALOGUE_ARCHIVE, CATALOGUE_TAG } from '../../src/catalogue/config'
import { CUSTOMER_GROUPS_PATH, PRICING_PATH } from '../../src/pricing/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { ARCHIVE_PATH, ITEMS_PATH, PRODUCTS_TAG, RESTORE_PATH } from '../../src/products/config'
import { createTestApp } from '../create-app'
import { getAuthHeader } from '../utils/auth.utils'
import { invalid, RECORD_NOT_FOUND, UNKNOWN_ID } from '../utils/catalogue-items.utils'
import { centreUrl, inCentre, seedTestCentres } from '../utils/centre.utils'
import { expectForeignCentre404, expectStaffProtected } from '../utils/security.utils'

const ACT = CATALOGUE_IDS.activities
const JIH = CENTRE_IDS.jih
const SEVER = CENTRE_IDS.sever
const PRODUCTS = `/${PRODUCTS_TAG}`
const GROUPS = `/${PRICING_PATH}/${CUSTOMER_GROUPS_PATH}`
const ACTIVITIES = `/${CATALOGUE_TAG}/${ACTIVITIES_PATH}`
const product = (id: string) => `${PRODUCTS}/${id}`
const jih = (path: string) => centreUrl('jih', path)
const NO_VALIDITY = { kind: 'permanent', untilDate: null, untilMmdd: null, months: null }

const refused = (code: string, message: string, statusCode = 400) => ({ statusCode, code, message })
const productInvalid = (message: string) => refused('PRODUCT_INVALID', message)

const MIX_8 = {
  kind: 'pass',
  name: 'Mix 8',
  priceMinor: 180_000,
  vatRateBp: 1200,
  soldOnline: true,
  soldAtDesk: true,
  validityMonths: 6,
  items: [
    { activityId: ACT.squash, uses: 5 },
    { activityId: ACT.tenis, uses: 3 },
  ],
}
const VOUCHER = { kind: 'gift_voucher', name: 'Poukaz 500', priceMinor: 50_000, soldOnline: true, soldAtDesk: false }

/** Passes design §2.1, §7, plan V2: the admin's products. */
describe('ProductsController', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let membershipGroup: string
  let manualGroup: string
  let counter = 0

  const call = (method: 'get' | 'post' | 'patch' | 'put', path: string, body?: object) => {
    const req = request(app.getHttpServer())[method](jih(path)).set(getAuthHeader('test-centre-admin'))
    return body === undefined ? req : req.send(body)
  }
  const newGroup = async (joinRule: string): Promise<string> => {
    counter += 1
    const res = await call('post', GROUPS, { name: `Skupina ${String(counter)}`, joinRule, validity: NO_VALIDITY })
    expect(res.status).toBe(201)
    return res.body.id
  }
  const membership = () => ({
    kind: 'membership',
    name: 'Členství roční',
    priceMinor: 480_000,
    vatRateBp: 2100,
    soldOnline: true,
    soldAtDesk: true,
    periodMonths: 12,
    grantsGroupId: membershipGroup,
    horizonDays: 21,
    freeTimeActivityId: ACT.squash,
    freeMinutesPerPeriod: 120,
  })
  const create = async (body: object): Promise<{ id: string } & Record<string, unknown>> => {
    const res = await call('post', PRODUCTS, body)
    expect(res.status).toBe(201)
    return res.body
  }
  const auditOf = (entityId: string) =>
    inCentre(db, JIH, (tx) =>
      tx.auditLogEntry.findMany({
        where: { entityType: 'Product', entityId },
        orderBy: { id: 'asc' },
        select: { oldValues: true, newValues: true },
      }),
    )

  beforeAll(async () => {
    app = await createTestApp()
    db = await seedTestCentres(app)
    await seedIdentities(db)
    await seedCatalogue(db)
    membershipGroup = await newGroup('membership')
    manualGroup = await newGroup('manual')
  })

  afterAll(async () => {
    await app.close()
  })

  describe('security', () => {
    it.each([
      ['get', `${PRODUCTS}?kind=pass`],
      ['post', PRODUCTS],
      ['patch', product(UNKNOWN_ID)],
      ['put', `${product(UNKNOWN_ID)}/${ITEMS_PATH}`],
      ['post', `${product(UNKNOWN_ID)}/${ARCHIVE_PATH}`],
      ['post', `${product(UNKNOWN_ID)}/${RESTORE_PATH}`],
    ] as const)('%s %s is the centre admin’s', async (method, path) => {
      await expectStaffProtected(app, method, jih(path), { minRole: StaffRoleEnum.CENTRE_ADMIN })
    })

    it('hides another centre’s product and activity', async () => {
      const foreign = await inCentre(db, SEVER, (tx) =>
        tx.product.create({
          data: {
            centreId: SEVER,
            kind: 'gift_voucher',
            name: 'Foreign',
            priceMinor: 100,
            vatRateBp: 0,
            voucherValueMinor: 100,
          },
          select: { id: true },
        }),
      )
      await expectForeignCentre404(app, 'patch', jih(product(foreign.id)), { name: 'Mine' })
      await expectForeignCentre404(app, 'post', jih(`${product(foreign.id)}/${ARCHIVE_PATH}`))
      await expectForeignCentre404(app, 'post', jih(PRODUCTS), {
        ...MIX_8,
        items: [{ activityId: CATALOGUE_IDS.activities.severTennis, uses: 1 }],
      })
    })

    it('refuses what no field declares', async () => {
      const res = await call('post', PRODUCTS, { ...VOUCHER, id: UNKNOWN_ID, status: 'archived', voucherValueMinor: 1 })
      expect(res.status).toBe(400)
      expect(res.body).toEqual(
        invalid([
          'property id should not exist',
          'property status should not exist',
          'property voucherValueMinor should not exist',
        ]),
      )
      const { id } = await create(VOUCHER)
      const patched = await call('patch', product(id), { kind: 'pass' })
      expect(patched.status).toBe(400)
      expect(patched.body).toEqual(invalid(['property kind should not exist']))
    })
  })

  describe('[POST] /products', () => {
    it('creates a pass, each use the activity’s shortest booking, and audits it', async () => {
      const created = await create(MIX_8)
      expect(created).toEqual({
        id: expect.any(String),
        kind: 'pass',
        status: 'active',
        name: 'Mix 8',
        priceMinor: 180_000,
        vatRateBp: 1200,
        soldOnline: true,
        soldAtDesk: true,
        soldCount: 0,
        validityMonths: 6,
        validUntilDate: null,
        periodMonths: null,
        grantsGroupId: null,
        horizonDays: null,
        freeTimeActivityId: null,
        freeMinutesPerPeriod: null,
        voucherValueMinor: null,
        startChoice: false,
        startChoiceDays: 90,
        items: [
          { activityId: ACT.squash, activityName: 'Squash', uses: 5, minutesPerUse: 30 },
          { activityId: ACT.tenis, activityName: 'Tenis', uses: 3, minutesPerUse: 60 },
        ],
      })
      const entries = await auditOf(created.id)
      expect(entries).toHaveLength(1)
      expect(entries[0]?.oldValues).toBeNull()
      expect(entries[0]?.newValues).toMatchObject({
        kind: 'pass',
        priceMinor: 180_000,
        items: expect.arrayContaining([{ activityId: ACT.squash, uses: 5, minutesPerUse: 30 }]),
      })
    })

    it('creates a membership with its group, horizon and free time', async () => {
      const created = await create(membership())
      expect(created).toMatchObject({
        kind: 'membership',
        periodMonths: 12,
        grantsGroupId: membershipGroup,
        horizonDays: 21,
        freeTimeActivityId: ACT.squash,
        freeMinutesPerPeriod: 120,
        validityMonths: null,
        voucherValueMinor: null,
        items: [],
      })
    })

    it.each([1, 2, 6, 36])('takes a period of %i months', async (periodMonths) => {
      expect(await create({ ...membership(), periodMonths })).toMatchObject({ periodMonths })
    })

    it.each([0, 37, 1.5, '6'])('refuses a period of %s, in a new product and a change', async (periodMonths) => {
      const created = await call('post', PRODUCTS, { ...membership(), periodMonths })
      expect(created.status).toBe(400)
      const member = await create(membership())
      const changed = await call('patch', product(member.id), { periodMonths })
      expect(changed.status).toBe(400)
    })

    it('changes a period to any number in the range', async () => {
      const member = await create(membership())
      const res = await call('patch', product(member.id), { periodMonths: 6 })
      expect(res.status).toBe(200)
      expect(res.body).toMatchObject({ periodMonths: 6 })
    })

    it('creates a gift voucher worth its price, VAT 0', async () => {
      const created = await create({ ...VOUCHER, validUntilDate: '2099-12-31' })
      expect(created).toMatchObject({
        kind: 'gift_voucher',
        priceMinor: 50_000,
        voucherValueMinor: 50_000,
        vatRateBp: 0,
        validUntilDate: '2099-12-31',
        validityMonths: null,
      })
    })

    it.each([
      [
        'a pass with a period',
        { ...MIX_8, periodMonths: 1 },
        'Only a membership has a period, a customer group, a horizon or free time.',
      ],
      ['a pass with no services', { ...MIX_8, items: [] }, 'A pass needs between 1 and 10 services.'],
      ['a pass without items', { ...MIX_8, items: undefined }, 'A pass needs between 1 and 10 services.'],
      ['a pass without a VAT rate', { ...MIX_8, vatRateBp: undefined }, 'A pass and a membership need a VAT rate.'],
      [
        'two validities',
        { ...MIX_8, validUntilDate: '2099-01-01' },
        'A product is valid for some months or until a date, not both.',
      ],
      [
        'a date in the past',
        { ...MIX_8, validityMonths: undefined, validUntilDate: '2020-01-01' },
        'A product’s end date must be today or later.',
      ],
      ['a voucher with a VAT rate', { ...VOUCHER, vatRateBp: 0 }, 'A gift voucher has no VAT rate.'],
      ['a voucher with services', { ...VOUCHER, items: MIX_8.items }, 'Only a pass has services.'],
      [
        'a voucher with a group',
        { ...VOUCHER, grantsGroupId: UNKNOWN_ID },
        'Only a membership has a period, a customer group, a horizon or free time.',
      ],
    ])('refuses %s: 400 PRODUCT_INVALID', async (_case, body, message) => {
      const res = await call('post', PRODUCTS, body)
      expect(res.status).toBe(400)
      expect(res.body).toEqual(productInvalid(message))
    })

    it('refuses a membership’s wrong combinations: 400 PRODUCT_INVALID', async () => {
      const cases: [object, string][] = [
        [{ ...membership(), validityMonths: 3 }, 'A membership lasts its period and has no other validity.'],
        [{ ...membership(), periodMonths: undefined }, 'A membership needs a period and a customer group.'],
        [{ ...membership(), grantsGroupId: undefined }, 'A membership needs a period and a customer group.'],
        [
          { ...membership(), freeTimeActivityId: undefined },
          'A membership’s free time needs both an activity and its minutes.',
        ],
        [{ ...membership(), items: MIX_8.items }, 'Only a pass has services.'],
      ]
      for (const [body, message] of cases) {
        const res = await call('post', PRODUCTS, body)
        expect({ status: res.status, body: res.body }).toEqual({ status: 400, body: productInvalid(message) })
      }
    })

    it('takes a VAT rate from the curated list only', async () => {
      const res = await call('post', PRODUCTS, { ...MIX_8, vatRateBp: 1500 })
      expect(res.status).toBe(400)
      expect(res.body).toEqual(
        refused('INVALID_VAT_RATE', 'The VAT rate must be one of the rates of the centre currency.'),
      )
    })

    it('grants only a group whose way in is a membership, and only a live one', async () => {
      const manual = await call('post', PRODUCTS, { ...membership(), grantsGroupId: manualGroup })
      expect(manual.status).toBe(400)
      expect(manual.body).toEqual(productInvalid('A membership grants a group whose way in is a membership.'))

      const unknown = await call('post', PRODUCTS, { ...membership(), grantsGroupId: UNKNOWN_ID })
      expect(unknown.status).toBe(404)
      expect(unknown.body).toEqual(RECORD_NOT_FOUND)

      const archived = await newGroup('membership')
      await call('post', `${GROUPS}/${archived}/archive`).expect(200)
      const res = await call('post', PRODUCTS, { ...membership(), grantsGroupId: archived })
      expect(res.status).toBe(409)
      expect(res.body).toEqual(refused('CATALOGUE_ITEM_ARCHIVED', 'An archived customer group cannot be granted.', 409))
    })

    it('takes a price up to the limit and answers 400 above it, however large', async () => {
      const atLimit = await create({ ...VOUCHER, name: 'Poukaz na hraně', priceMinor: 10_000_000 })
      expect(atLimit).toMatchObject({ priceMinor: 10_000_000, voucherValueMinor: 10_000_000 })

      for (const priceMinor of [10_000_001, 2_147_483_648, 48_002_232_300, Number.MAX_SAFE_INTEGER]) {
        const res = await call('post', PRODUCTS, { ...MIX_8, name: 'Příliš drahá', priceMinor })
        expect(res.status).toBe(400)
        expect(res.body).toEqual(invalid(['priceMinor must not be greater than 10000000']))
      }
    })

    it('refuses duplicate services and values outside their bounds', async () => {
      const res = await call('post', PRODUCTS, {
        ...MIX_8,
        name: '',
        priceMinor: 0,
        validityMonths: 2,
        items: [
          { activityId: ACT.squash, uses: 1 },
          { activityId: ACT.squash, uses: 2 },
        ],
      })
      expect(res.status).toBe(400)
      expect(res.body).toEqual(
        invalid([
          'name must be longer than or equal to 1 characters',
          'priceMinor must not be less than 1',
          "All items's elements must be unique",
          'validityMonths must be one of the following values: 1, 3, 6, 12',
        ]),
      )
    })
  })

  describe('[PATCH] /products/:id', () => {
    it('saves one field and audits only it, with old and new', async () => {
      const { id } = await create(MIX_8)
      const res = await call('patch', product(id), { priceMinor: 190_000 })
      expect(res.status).toBe(200)
      expect(res.body).toMatchObject({ id, priceMinor: 190_000, name: 'Mix 8' })
      const entries = await auditOf(id)
      expect(entries).toHaveLength(2)
      expect(entries[1]).toEqual({ oldValues: { priceMinor: 180_000 }, newValues: { priceMinor: 190_000 } })

      await call('patch', product(id), { priceMinor: 190_000 }).expect(200)
      expect(await auditOf(id)).toHaveLength(2)
    })

    it('takes a price up to the limit and answers 400 above it, however large', async () => {
      const { id } = await create(MIX_8)
      const atLimit = await call('patch', product(id), { priceMinor: 10_000_000 })
      expect(atLimit.status).toBe(200)
      expect(atLimit.body).toMatchObject({ priceMinor: 10_000_000 })

      for (const priceMinor of [10_000_001, 48_002_232_300]) {
        const res = await call('patch', product(id), { priceMinor })
        expect(res.status).toBe(400)
        expect(res.body).toEqual(invalid(['priceMinor must not be greater than 10000000']))
      }
    })

    it('a new validity replaces the other form, null leaves none', async () => {
      const { id } = await create(MIX_8)
      const dated = await call('patch', product(id), { validUntilDate: '2099-06-30' })
      expect(dated.body).toMatchObject({ validityMonths: null, validUntilDate: '2099-06-30' })
      expect((await auditOf(id)).at(-1)).toEqual({
        oldValues: { validityMonths: 6, validUntilDate: null },
        newValues: { validityMonths: null, validUntilDate: '2099-06-30' },
      })
      const months = await call('patch', product(id), { validityMonths: 3 })
      expect(months.body).toMatchObject({ validityMonths: 3, validUntilDate: null })
      const none = await call('patch', product(id), { validityMonths: null })
      expect(none.body).toMatchObject({ validityMonths: null, validUntilDate: null })
    })

    it('moves a voucher’s value with its price and refuses a VAT rate', async () => {
      const { id } = await create(VOUCHER)
      const res = await call('patch', product(id), { priceMinor: 70_000 })
      expect(res.body).toMatchObject({ priceMinor: 70_000, voucherValueMinor: 70_000 })
      const vat = await call('patch', product(id), { vatRateBp: 2100 })
      expect(vat.status).toBe(400)
      expect(vat.body).toEqual(productInvalid('A gift voucher has no VAT rate.'))
    })

    it('validates the merged product', async () => {
      const pass = await create(MIX_8)
      const period = await call('patch', product(pass.id), { periodMonths: 1 })
      expect(period.status).toBe(400)
      expect(period.body).toEqual(
        productInvalid('Only a membership has a period, a customer group, a horizon or free time.'),
      )
      const vat = await call('patch', product(pass.id), { vatRateBp: 1500 })
      expect(vat.status).toBe(400)
      expect(vat.body.code).toBe('INVALID_VAT_RATE')
      const past = await call('patch', product(pass.id), { validUntilDate: '2020-01-01' })
      expect(past.status).toBe(400)
      expect(past.body).toEqual(productInvalid('A product’s end date must be today or later.'))

      const member = await create(membership())
      const half = await call('patch', product(member.id), { freeMinutesPerPeriod: null })
      expect(half.status).toBe(400)
      expect(half.body).toEqual(productInvalid('A membership’s free time needs both an activity and its minutes.'))
      const both = await call('patch', product(member.id), { freeMinutesPerPeriod: null, freeTimeActivityId: null })
      expect(both.body).toMatchObject({ freeMinutesPerPeriod: null, freeTimeActivityId: null })
      const group = await call('patch', product(member.id), { grantsGroupId: manualGroup })
      expect(group.status).toBe(400)
      expect(group.body).toEqual(productInvalid('A membership grants a group whose way in is a membership.'))
    })

    it('answers 404 for an unknown id', async () => {
      const res = await call('patch', product(UNKNOWN_ID), { name: 'Nic' })
      expect(res.status).toBe(404)
      expect(res.body).toEqual(RECORD_NOT_FOUND)
    })
  })

  describe('[PUT] /products/:id/items', () => {
    it('replaces the list and audits old and new', async () => {
      const { id } = await create(MIX_8)
      const res = await call('put', `${product(id)}/${ITEMS_PATH}`, {
        items: [
          { activityId: ACT.badminton, uses: 2 },
          { activityId: ACT.squash, uses: 8 },
        ],
      })
      expect(res.status).toBe(200)
      expect(res.body.items).toEqual([
        { activityId: ACT.squash, activityName: 'Squash', uses: 8, minutesPerUse: 30 },
        { activityId: ACT.badminton, activityName: 'Badminton', uses: 2, minutesPerUse: 60 },
      ])
      const last = (await auditOf(id)).at(-1)
      expect(JSON.stringify(last?.oldValues)).toContain(ACT.tenis)
      expect(JSON.stringify(last?.newValues)).toContain(ACT.badminton)
    })

    it('copies minutesPerUse when saved: a later change of the activity touches nothing until saved again', async () => {
      counter += 1
      const activity = await call('post', ACTIVITIES, { name: `Stolní tenis ${String(counter)}`, slotMinutes: 30 })
      const activityId: string = activity.body.id
      const { id } = await create({ ...MIX_8, items: [{ activityId, uses: 4 }] })
      await call('patch', `${ACTIVITIES}/${activityId}`, { minMinutes: 60, offeredMinutes: [60] }).expect(200)

      const list = await call('get', `${PRODUCTS}?kind=pass`)
      const before = (list.body as { id: string; items: { minutesPerUse: number }[] }[]).find((row) => row.id === id)
      expect(before?.items[0]?.minutesPerUse).toBe(30)

      const saved = await call('put', `${product(id)}/${ITEMS_PATH}`, { items: [{ activityId, uses: 4 }] })
      expect(saved.body.items[0].minutesPerUse).toBe(60)
    })

    it('refuses an empty list, a product that has no services, and an archived activity', async () => {
      const pass = await create(MIX_8)
      const empty = await call('put', `${product(pass.id)}/${ITEMS_PATH}`, { items: [] })
      expect(empty.status).toBe(400)
      expect(empty.body).toEqual(invalid(['items must contain at least 1 elements']))

      const voucher = await create(VOUCHER)
      const other = await call('put', `${product(voucher.id)}/${ITEMS_PATH}`, { items: MIX_8.items })
      expect(other.status).toBe(400)
      expect(other.body).toEqual(productInvalid('Only a pass has services.'))

      counter += 1
      const activity = await call('post', ACTIVITIES, { name: `Stará hala ${String(counter)}`, slotMinutes: 30 })
      await call('post', `${ACTIVITIES}/${String(activity.body.id)}/${CATALOGUE_ARCHIVE}`).expect(200)
      const archived = await call('put', `${product(pass.id)}/${ITEMS_PATH}`, {
        items: [{ activityId: activity.body.id, uses: 1 }],
      })
      expect(archived.status).toBe(409)
      expect(archived.body).toEqual(
        refused('CATALOGUE_ITEM_ARCHIVED', 'An archived activity cannot be part of a product.', 409),
      )
    })
  })

  describe('archive and restore', () => {
    it('hides it from the list, keeps it in the archived tail, and brings it back, each audited once', async () => {
      const { id } = await create({ ...VOUCHER, name: 'Archivní poukaz' })
      const archived = await call('post', `${product(id)}/${ARCHIVE_PATH}`)
      expect(archived.status).toBe(200)
      expect(archived.body.status).toBe('archived')
      await call('post', `${product(id)}/${ARCHIVE_PATH}`).expect(200)
      expect((await auditOf(id)).slice(1)).toEqual([
        { oldValues: { status: 'active' }, newValues: { status: 'archived' } },
      ])

      const ids = async (query: string) =>
        ((await call('get', `${PRODUCTS}?${query}`)).body as { id: string }[]).map((row) => row.id)
      expect(await ids('kind=gift_voucher')).not.toContain(id)
      const withTail = await ids('kind=gift_voucher&includeArchived=true')
      expect(withTail.at(-1)).toBe(id)
      expect(await ids('kind=pass&includeArchived=true')).not.toContain(id)

      const frozen = await call('patch', product(id), { name: 'Jiný' })
      expect(frozen.status).toBe(409)
      expect(frozen.body).toEqual(
        refused('CATALOGUE_ITEM_ARCHIVED', 'An archived product cannot be changed. Restore it first.', 409),
      )

      const restored = await call('post', `${product(id)}/${RESTORE_PATH}`)
      expect(restored.status).toBe(200)
      expect(restored.body.status).toBe('active')
      expect(await ids('kind=gift_voucher')).toContain(id)
    })

    it('refuses a restore when an activity it names has been archived', async () => {
      counter += 1
      const activity = await call('post', ACTIVITIES, { name: `Dočasná ${String(counter)}`, slotMinutes: 30 })
      const { id } = await create({ ...MIX_8, items: [{ activityId: activity.body.id, uses: 1 }] })
      await call('post', `${product(id)}/${ARCHIVE_PATH}`).expect(200)
      await call('post', `${ACTIVITIES}/${String(activity.body.id)}/${CATALOGUE_ARCHIVE}`).expect(200)
      const res = await call('post', `${product(id)}/${RESTORE_PATH}`)
      expect(res.status).toBe(409)
      expect(res.body.code).toBe('CATALOGUE_ITEM_ARCHIVED')
    })
  })

  describe('[GET] /products', () => {
    it('needs a kind', async () => {
      const res = await call('get', PRODUCTS)
      expect(res.status).toBe(400)
      expect(res.body).toEqual(invalid(['kind must be one of the following values: pass, membership, gift_voucher']))
    })

    it('counts what was sold', async () => {
      const { id } = await create({ ...MIX_8, name: 'Prodaná' })
      await inCentre(db, JIH, (tx) =>
        tx.pass.create({
          data: {
            centreId: JIH,
            productId: id,
            holderProfileId: PEOPLE_IDS.jihCustomer,
            validFrom: new Date('2026-10-31'),
          },
        }),
      )
      const list = await call('get', `${PRODUCTS}?kind=pass`)
      expect((list.body as { id: string; soldCount: number }[]).find((row) => row.id === id)?.soldCount).toBe(1)
    })
  })
})
