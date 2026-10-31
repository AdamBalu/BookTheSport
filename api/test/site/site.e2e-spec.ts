import { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { seedIdentities } from '../../prisma/seed/identities.seed'
import { seedSite, SITE_DOCUMENT_IDS } from '../../prisma/seed/site.seed'
import { StaffRoleEnum } from '../../src/auth/authorization/staff-role.enum'
import { browserFileUrl } from '../../src/files/config'
import { SITE_TAG } from '../../src/site/config'
import { createTestApp } from '../create-app'
import { getAuthHeader } from '../utils/auth.utils'
import { centreUrl, seedTestCentres } from '../utils/centre.utils'
import { expectStaffProtected } from '../utils/security.utils'

const SITE = `/${SITE_TAG}`

describe('SiteController', () => {
  let app: INestApplication

  beforeAll(async () => {
    app = await createTestApp()
    const db = await seedTestCentres(app)
    await seedIdentities(db)
    await seedSite(db)
  })

  afterAll(async () => {
    await app.close()
  })

  const api = () => request(app.getHttpServer())

  describe('[GET] /site', () => {
    it('is a centre_admin route, and foreign-centre staff get 404', async () => {
      await expectStaffProtected(app, 'get', centreUrl('jih', SITE), { minRole: StaffRoleEnum.CENTRE_ADMIN })
      const sever = await api().get(centreUrl('jih', SITE)).set(getAuthHeader('test-sever-admin'))
      expect({ status: sever.status, code: sever.body.code }).toEqual({ status: 404, code: 'NOT_FOUND' })
    })

    it('answers the seeded jih look, details and photos in one read', async () => {
      const res = await api().get(centreUrl('jih', SITE)).set(getAuthHeader('test-centre-admin')).expect(200)
      const look = await api()
        .post(centreUrl('jih', `${SITE}/look/check`))
        .set(getAuthHeader('test-centre-admin'))
        .send({
          accent: '#0F7C6E',
          secondary: '#F2C14E',
        })
      expect(res.body).toEqual({
        look: {
          accent: '#0F7C6E',
          secondary: '#F2C14E',
          fontPair: 'manrope',
          logoDocumentId: SITE_DOCUMENT_IDS.jihLogo,
          logo: { url: browserFileUrl(SITE_DOCUMENT_IDS.jihLogo), width: 1024, height: 1024 },
          check: look.body,
        },
        details: {
          tagline: 'Squash, badminton, padel a tenis v Brně-Jihu',
          description:
            'Squash, badminton, padel, tenis, stolní tenis a pickleball pod jednou střechou. Rezervujte si čas online, platí se na recepci.',
          addressStreet: 'Jižní 1234/5',
          addressPostalCode: '639 00',
          addressCity: 'Brno',
          addressNote: 'parkování zdarma',
          latitude: 49.1659,
          longitude: 16.6036,
          contactPhone: '+420500100200',
          contactEmail: 'recepce@sportcentrum-jih.cz',
          termsText: expect.stringContaining('1. Rezervace'),
          rulesText: expect.stringContaining('sportovní obuvi'),
          privacyText: expect.stringContaining('Osobní údaje'),
          termsVersion: 1,
          termsUpdatedAt: '2026-10-01T08:00:00.000Z',
          mapImage: null,
        },
        photos: SITE_DOCUMENT_IDS.jihPhotos.map((id, sortOrder) => ({
          id: expect.any(Number),
          url: browserFileUrl(id),
          width: 1600,
          height: 1000,
          sortOrder,
        })),
      })
    })
  })
})
