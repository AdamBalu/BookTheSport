import request from 'supertest'

import { CATALOGUE_IDS } from '../../prisma/seed/catalogue.seed'
import { PUBLIC_PRODUCTS_PATH, SITE_TAG } from '../../src/site/config'
import { CentreModuleColumns, moduleColumnsOf } from '../../src/tenancy/centre-modules'
import { CentreResolver } from '../../src/tenancy/centre-resolver.service'
import { CUSTOMER, JIH, productDeskFixtures } from '../payments/product-desk-fixtures'
import { getAuthHeader } from '../utils/auth.utils'
import { ALL_MODULES_ON, centreUrl, setCentreModules } from '../utils/centre.utils'

const PRODUCTS = centreUrl('jih', `/${SITE_TAG}/${PUBLIC_PRODUCTS_PATH}`)
const PUBLIC_HEADERS = { 'cache-control': 'private, no-cache', vary: 'Host, X-Forwarded-Host' }
const MODULE_OFF = { statusCode: 404, code: 'MODULE_OFF', message: 'This is not available at this centre.' }
const CENTRE_SUSPENDED = { statusCode: 503, code: 'CENTRE_SUSPENDED', message: 'Service unavailable.' }
const YESTERDAY = new Date(Date.now() - 2 * 86_400_000)

/** Centre modules design §10, §16, plan T7: what a guest can see on sale at a centre. */
describe('PublicSiteController', () => {
  let f: Awaited<ReturnType<typeof productDeskFixtures>>

  const server = () => f.app.getHttpServer() as Parameters<typeof request>[0]
  const get = () => request(server()).get(PRODUCTS)
  const setModules = (columns: Partial<CentreModuleColumns>) => setCentreModules(f.app, f.db, JIH, columns)
  const setStatus = async (status: 'active' | 'prelive' | 'suspended') => {
    const centre = await f.db.centre.update({
      where: { id: JIH },
      data: { status, suspendedAt: status === 'suspended' ? new Date('2026-01-01T00:00:00Z') : null },
    })
    f.app.get(CentreResolver).invalidateCentre(centre)
  }
  const namesOf = (body: { name: string }[]) => body.map((product) => product.name)

  beforeAll(async () => {
    f = await productDeskFixtures()
  })

  beforeEach(async () => {
    await f.onJih((tx) => tx.product.updateMany({ data: { status: 'archived' } }))
  })

  afterEach(async () => {
    await setStatus('active')
    await setModules(moduleColumnsOf(ALL_MODULES_ON))
  })

  afterAll(async () => {
    await f.close()
  })

  describe(`[GET] /${SITE_TAG}/${PUBLIC_PRODUCTS_PATH}`, () => {
    it('answers a guest the products on sale, each field, passes before memberships before vouchers', async () => {
      const voucher = await f.voucher({ name: 'Poukaz' })
      const membership = await f.membership({ name: 'Členství' })
      const pass = await f.mix8({ name: 'Mix', validityMonths: null, validUntilDate: new Date('2099-03-31T00:00:00Z') })

      const res = await get().expect(200)

      expect(res.headers).toMatchObject(PUBLIC_HEADERS)
      expect(res.body).toEqual([
        {
          id: pass.id,
          kind: 'pass',
          name: 'Mix',
          priceMinor: 180_000,
          validityMonths: null,
          validUntilDate: '2099-03-31',
          periodMonths: null,
          items: [
            { activityName: 'Squash', uses: 5 },
            { activityName: 'Tenis', uses: 3 },
          ],
          onlinePurchase: true,
        },
        {
          id: membership.id,
          kind: 'membership',
          name: 'Členství',
          priceMinor: 480_000,
          validityMonths: null,
          validUntilDate: null,
          periodMonths: 12,
          items: [],
          onlinePurchase: true,
        },
        {
          id: voucher.id,
          kind: 'gift_voucher',
          name: 'Poukaz',
          priceMinor: 100_000,
          validityMonths: null,
          validUntilDate: null,
          periodMonths: null,
          items: [],
          onlinePurchase: true,
        },
      ])
    })

    it('keeps the catalogue order within a kind', async () => {
      await f.mix8({ name: 'První' })
      await f.mix8({ name: 'Druhá' })
      const res = await get().expect(200)
      expect(namesOf(res.body)).toEqual(['První', 'Druhá'])
      expect(res.body[0].validityMonths).toBe(6)
    })

    it('leaves out what is archived, sold nowhere, past its date or names something archived', async () => {
      await f.mix8({ name: 'Na prodej' })
      await f.mix8({ name: 'Jen na recepci', soldOnline: false })
      await f.mix8({ name: 'Jen online', soldAtDesk: false })
      await f.mix8({ name: 'Archivovaná', status: 'archived' })
      await f.mix8({ name: 'Nikde', soldOnline: false, soldAtDesk: false })
      await f.mix8({ name: 'Po datu', validityMonths: null, validUntilDate: YESTERDAY })
      const group = await f.onJih(async (tx) => {
        const { id } = await tx.customerGroup.create({
          data: {
            centreId: JIH,
            name: 'Zrušená',
            sortOrder: 300,
            joinRule: 'membership',
            validityKind: 'permanent',
            archivedAt: new Date(),
            updatedBy: 'seed',
          },
          select: { id: true },
        })
        return id
      })
      await f.membership({ name: 'Bez skupiny', grantsGroupId: group })

      expect(namesOf((await get().expect(200)).body)).toEqual(['Na prodej', 'Jen na recepci', 'Jen online'])
    })

    it('says onlinePurchase false for a desk-only product', async () => {
      await f.mix8({ name: 'Oba' })
      await f.mix8({ name: 'Recepce', soldOnline: false })
      const res = await get().expect(200)
      expect(res.body.map((row: { name: string; onlinePurchase: boolean }) => [row.name, row.onlinePurchase])).toEqual([
        ['Oba', true],
        ['Recepce', false],
      ])
    })

    it('says onlinePurchase false for all with Online platby off, and hides what only the web sold', async () => {
      await f.mix8({ name: 'Oba' })
      await f.voucher({ name: 'Poukaz' })
      await f.mix8({ name: 'Jen online', soldAtDesk: false })
      await setModules({ moduleOnlinePayments: false })
      const res = await get().expect(200)
      expect(res.body.map((row: { name: string; onlinePurchase: boolean }) => [row.name, row.onlinePurchase])).toEqual([
        ['Oba', false],
        ['Poukaz', false],
      ])
    })

    it('answers only the kinds of the module that is on', async () => {
      await f.mix8({ name: 'Permanentka' })
      await f.membership({ name: 'Členství' })
      await f.voucher({ name: 'Poukaz' })

      await setModules({ modulePasses: false })
      expect(namesOf((await get().expect(200)).body)).toEqual(['Poukaz'])

      await setModules({ modulePasses: true, moduleVouchers: false })
      expect(namesOf((await get().expect(200)).body)).toEqual(['Permanentka', 'Členství'])
    })

    it('answers an empty list when nothing is on sale', async () => {
      expect((await get().expect(200)).body).toEqual([])
    })

    it('still answers with Rezervace off, the case it exists for', async () => {
      await f.mix8({ name: 'Permanentka' })
      await setModules({ moduleReservations: false, moduleBenefitCards: false })
      expect(namesOf((await get().expect(200)).body)).toEqual(['Permanentka'])
    })

    it('answers MODULE_OFF with both Permanentky and Poukazy off', async () => {
      await setModules({ modulePasses: false, moduleVouchers: false })
      expect((await get().expect(404)).body).toEqual(MODULE_OFF)
    })

    it('answers a guest 503 at a prelive centre and at a suspended one', async () => {
      await f.mix8()
      await setStatus('prelive')
      expect((await get().expect(503)).body).toEqual(CENTRE_SUSPENDED)
      await setStatus('suspended')
      expect((await get().expect(503)).body).toEqual(CENTRE_SUSPENDED)
    })

    it('ignores a garbage token and answers the same to a signed-in customer: the list is public', async () => {
      await f.mix8({ name: 'Permanentka' })
      expect(namesOf((await get().set({ Authorization: 'Bearer garbage' }).expect(200)).body)).toEqual(['Permanentka'])
      expect(namesOf((await get().set(getAuthHeader('test-customer')).expect(200)).body)).toEqual(['Permanentka'])
    })

    it("answers another centre's products only at that centre", async () => {
      await f.mix8({ name: 'Permanentka' })
      const res = await request(server())
        .get(centreUrl('sever', `/${SITE_TAG}/${PUBLIC_PRODUCTS_PATH}`))
        .expect(200)
      expect(namesOf(res.body)).not.toContain('Permanentka')
    })

    it('answers a hostile product name verbatim as JSON text: clients render it as text only (XC-19)', async () => {
      const name = '</script><img src=x onerror=alert(1)>'
      await f.mix8({ name })
      const res = await get().expect(200)
      expect(res.headers['content-type']).toBe('application/json; charset=utf-8')
      expect(namesOf(res.body)).toEqual([name])
    })

    it('holds no person and none of what a sale keeps to itself, even with a holding sold', async () => {
      const product = await f.mix8({ name: 'Permanentka' })
      await f.sell(product).expect(201)
      const res = await get().expect(200)
      const row = res.body[0] as Record<string, unknown>
      expect(Object.keys(row).sort()).toEqual([
        'id',
        'items',
        'kind',
        'name',
        'onlinePurchase',
        'periodMonths',
        'priceMinor',
        'validUntilDate',
        'validityMonths',
      ])
      expect(res.text).not.toContain(CUSTOMER)
      expect(res.text).not.toMatch(/email|phone|firstName|lastName|customerProfile|updatedBy|vatRateBp/)
      expect(res.text).not.toContain(CATALOGUE_IDS.activities.squash)
    })
  })
})
