import { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { seedIdentities } from '../../prisma/seed/identities.seed'
import { seedSite, SITE_DOCUMENT_IDS } from '../../prisma/seed/site.seed'
import { BROWSER_API_PREFIX, FILES_TAG } from '../../src/files/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { DETAILS_PATH, PHOTO_ORDER_PATH, PUBLIC_PATH, SITE_TAG } from '../../src/site/config'
import { createTestApp } from '../create-app'
import { getAuthHeader } from '../utils/auth.utils'
import { centreUrl, inCentre, seedTestCentres } from '../utils/centre.utils'

const PUBLIC_SITE = `/${SITE_TAG}/${PUBLIC_PATH}`
const FILE_URL = new RegExp(`^${BROWSER_API_PREFIX}/${FILES_TAG}/[0-9a-f-]{36}$`)
const SEEDED_PHOTOS = SITE_DOCUMENT_IDS.jihPhotos.map((id) => ({
  url: `${BROWSER_API_PREFIX}/${FILES_TAG}/${id}`,
  width: 1600,
  height: 1000,
}))
const PUBLIC_HEADERS = { 'cache-control': 'private, no-cache', vary: 'Host, X-Forwarded-Host' }
const NO_DETAILS = {
  tagline: null,
  description: null,
  address: null,
  location: null,
  mapImage: null,
  contactPhone: null,
  contactEmail: null,
  photos: [],
  terms: null,
  rulesText: null,
  privacyText: null,
}

describe('PublicSiteController', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let texts: { termsText: string; rulesText: string; privacyText: string }

  beforeAll(async () => {
    app = await createTestApp()
    db = await seedTestCentres(app)
    await seedIdentities(db)
  })

  beforeEach(async () => {
    await seedSite(db)
    const site = await inCentre(db, CENTRE_IDS.jih, (tx) =>
      tx.centreSite.findUniqueOrThrow({ where: { centreId: CENTRE_IDS.jih } }),
    )
    texts = { termsText: site.termsText ?? '', rulesText: site.rulesText ?? '', privacyText: site.privacyText ?? '' }
  })

  afterAll(async () => {
    await app.close()
  })

  const api = () => request(app.getHttpServer())
  const getPublic = (slug: string) => api().get(centreUrl(slug, PUBLIC_SITE))

  const jihPublic = () => ({
    tagline: 'Squash, badminton, padel a tenis v Brně-Jihu',
    description:
      'Squash, badminton, padel, tenis, stolní tenis a pickleball pod jednou střechou. Rezervujte si čas online, platí se na recepci.',
    address: { street: 'Jižní 1234/5', postalCode: '639 00', city: 'Brno', note: 'parkování zdarma' },
    location: { latitude: 49.1659, longitude: 16.6036 },
    mapImage: null,
    contactPhone: '+420500100200',
    contactEmail: 'recepce@sportcentrum-jih.cz',
    photos: SEEDED_PHOTOS,
    terms: { text: texts.termsText, version: 1, updatedAt: '2026-10-01T08:00:00.000Z' },
    rulesText: texts.rulesText,
    privacyText: texts.privacyText,
  })

  describe('[GET] /site/public', () => {
    it('answers the full jih site to a guest, not shared across centres by caches', async () => {
      const res = await getPublic('jih').expect(200)
      expect(res.headers).toMatchObject(PUBLIC_HEADERS)
      expect(res.body).toEqual(jihPublic())
    })

    it('ignores a garbage token: the page is public', async () => {
      const res = await getPublic('jih').set({ Authorization: 'Bearer garbage' }).expect(200)
      expect(res.body).toEqual(jihPublic())
    })

    it('answers the sparse sever site with its empty sections as null or empty', async () => {
      const res = await getPublic('sever').expect(200)
      expect(res.body).toEqual({
        ...NO_DETAILS,
        address: { street: 'Severná 8', postalCode: '811 01', city: 'Bratislava', note: null },
        contactPhone: '+421220900100',
      })
    })

    it('answers the hostile skript tagline verbatim as JSON text: clients render it as text only (XC-19)', async () => {
      const res = await getPublic('skript').expect(200)
      expect(res.headers['content-type']).toBe('application/json; charset=utf-8')
      expect(res.body).toEqual({ ...NO_DETAILS, tagline: '</script><img src=x onerror=alert(1)>' })
    })

    it('answers 404 CENTRE_NOT_FOUND for an address that resolves to no centre', async () => {
      const res = await getPublic('nowhere').expect(404)
      expect(res.body).toEqual({ statusCode: 404, code: 'CENTRE_NOT_FOUND', message: expect.any(String) })
    })

    it("reflects the admin's saves: a new terms version, the rendered map and the photo order", async () => {
      const admin = getAuthHeader('test-centre-admin')
      const { terms, ...current } = jihPublic()
      const termsText = `${terms.text}\n\n4. Změny\nO změnách vás informujeme e-mailem.`
      await api()
        .put(centreUrl('jih', `/${SITE_TAG}/${DETAILS_PATH}`))
        .set(admin)
        .send({
          tagline: current.tagline,
          description: current.description,
          addressStreet: current.address.street,
          addressPostalCode: current.address.postalCode,
          addressCity: current.address.city,
          addressNote: current.address.note,
          ...current.location,
          contactPhone: current.contactPhone,
          contactEmail: current.contactEmail,
          termsText,
          rulesText: current.rulesText,
          privacyText: current.privacyText,
        })
        .expect(200)
      const photoIds = await inCentre(db, CENTRE_IDS.jih, (tx) =>
        tx.centrePhoto.findMany({ orderBy: { sortOrder: 'asc' }, select: { id: true } }),
      )
      await api()
        .put(centreUrl('jih', `/${SITE_TAG}/${PHOTO_ORDER_PATH}`))
        .set(admin)
        .send({ photoIds: photoIds.map((photo) => photo.id).reverse() })
        .expect(204)

      const res = await getPublic('jih').expect(200)
      expect(res.body).toEqual({
        ...current,
        mapImage: { url: expect.stringMatching(FILE_URL), width: 768, height: 320 },
        photos: [...SEEDED_PHOTOS].reverse(),
        terms: { text: termsText, version: 2, updatedAt: expect.any(String) },
      })
      await api()
        .get(centreUrl('jih', (res.body.mapImage.url as string).replace(BROWSER_API_PREFIX, '')))
        .expect(200)
        .expect('Content-Type', 'image/webp')
    })
  })
})
