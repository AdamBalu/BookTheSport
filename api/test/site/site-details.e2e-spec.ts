import { INestApplication } from '@nestjs/common'
import sharp from 'sharp'
import request from 'supertest'

import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { seedIdentities } from '../../prisma/seed/identities.seed'
import { seedSite } from '../../prisma/seed/site.seed'
import { StaffRoleEnum } from '../../src/auth/authorization/staff-role.enum'
import { FILES_TAG } from '../../src/files/config'
import { CustomLogger } from '../../src/logging/logger.service'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { DETAILS_PATH, PHOTO_ORDER_PATH, SITE_TAG } from '../../src/site/config'
import { createTestApp } from '../create-app'
import { mapTilesFake } from '../mocks/map-tiles.mock'
import { getAuthHeader } from '../utils/auth.utils'
import { centreUrl, inCentre as inCentreAs, OwnerTx, seedTestCentres } from '../utils/centre.utils'
import { expectStaffProtected } from '../utils/security.utils'
import { accountIdOf, binary, jihAuditEntries } from '../utils/site.utils'

const DETAILS = `/${SITE_TAG}/${DETAILS_PATH}`
const FILE_URL = new RegExp(`^/api/${FILES_TAG}/[0-9a-f-]{36}$`)
const MAP_TILE_USER_AGENT = 'BookTheSport-test/1.0 (+mailto:test@bookthesport.invalid)'
const BAD_REQUEST = { statusCode: 400, code: 'VALIDATION_FAILED', message: 'The request is invalid.' }

/** Brno-střed: another point than the seeded one (49.1659, 16.6036). */
const NEW_POINT = { latitude: 49.1951, longitude: 16.6068 }

const JIH_TERMS = [
  '1. Rezervace\nRezervace je platná po zaplacení. Nezaplacená rezervace se po 15 minutách uvolní.',
  '2. Storno\nZrušení více než 24 hodin předem je zdarma. Později účtujeme storno poplatek podle ceníku.',
  '3. Platby\nPlatit můžete kartou, kreditem, permanentkou nebo benefitní kartou.',
].join('\n\n')

/** The seeded jih details as a PUT body (prisma/seed/site.seed.ts). */
const jihBody = (rulesText: string, privacyText: string) => ({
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
  termsText: JIH_TERMS,
  rulesText,
  privacyText,
})

/** The value, or a failed test: for ids the arrange step has just read. */
const defined = <T>(value: T | null | undefined): T => {
  if (value === null || value === undefined) throw new Error('The test fixture is missing a value.')
  return value
}

describe('SiteDetailsController', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let adminAccountId: string
  let seeded: ReturnType<typeof jihBody>

  beforeAll(async () => {
    app = await createTestApp()
    db = await seedTestCentres(app)
    await seedIdentities(db)
    await seedSite(db)
    adminAccountId = await accountIdOf(db, 'test-centre-admin')
    const site = await inCentre(CENTRE_IDS.jih, (tx) =>
      tx.centreSite.findUniqueOrThrow({ where: { centreId: CENTRE_IDS.jih } }),
    )
    seeded = jihBody(site.rulesText ?? '', site.privacyText ?? '')
  })

  beforeEach(async () => {
    await seedSite(db)
    await inCentre(CENTRE_IDS.jih, (tx) => tx.auditLogEntry.deleteMany())
    mapTilesFake.reset()
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  afterAll(async () => {
    await app.close()
  })

  const api = () => request(app.getHttpServer())
  const inCentre = <T>(centreId: string, fn: (tx: OwnerTx) => Promise<T>) => inCentreAs(db, centreId, fn)
  const auditEntries = async () =>
    (await jihAuditEntries(db)).map(({ actorAccountId, actorKind, entityType, oldValues, newValues }) => ({
      actorAccountId,
      actorKind,
      entityType,
      oldValues,
      newValues,
    }))
  const jihSite = () =>
    inCentre(CENTRE_IDS.jih, (tx) => tx.centreSite.findUniqueOrThrow({ where: { centreId: CENTRE_IDS.jih } }))
  const put = (body: object, slug = 'jih', identity: Parameters<typeof getAuthHeader>[0] = 'test-centre-admin') =>
    api().put(centreUrl(slug, DETAILS)).set(getAuthHeader(identity)).send(body)

  /** The PUT answer for the seeded jih body with `overrides`, after the map of the seeded point was rendered. */
  const expectedDetails = (overrides: object) => ({
    ...seeded,
    termsVersion: 1,
    termsUpdatedAt: '2026-10-01T08:00:00.000Z',
    mapImage: { url: expect.stringMatching(FILE_URL), width: 768, height: 320 },
    ...overrides,
  })

  describe('[PUT] /site/details', () => {
    it('is centre-admin only: 401, 404 for a customer and a platform admin, 403 without 2FA and for reception', async () => {
      await expectStaffProtected(app, 'put', centreUrl('jih', DETAILS), { minRole: StaffRoleEnum.CENTRE_ADMIN })
    })

    it("answers 404 to another centre's admin, and lets that admin save their own centre", async () => {
      const foreign = await put(seeded, 'jih', 'test-sever-admin').expect(404)
      expect(foreign.body).toEqual({ statusCode: 404, code: 'NOT_FOUND', message: expect.any(String) })
      expect((await jihSite()).updatedBy).toBeNull()

      const own = await put({ ...seeded, latitude: null, longitude: null }, 'sever', 'test-sever-admin').expect(200)
      expect(own.body).toMatchObject({ tagline: seeded.tagline, mapImage: null, termsVersion: 2 })
    })

    it('a new terms text starts a new version, renders the map from six z16 tiles and audits the changed fields', async () => {
      const termsText = `${JIH_TERMS}\n\n4. Změny\nPodmínky můžeme změnit; o změně vás informujeme e-mailem.`
      const before = Date.now()
      const res = await put({ ...seeded, ...NEW_POINT, termsText }).expect(200)
      expect(res.body).toEqual(
        expectedDetails({ ...NEW_POINT, termsText, termsVersion: 2, termsUpdatedAt: expect.any(String) }),
      )
      const updatedAt = new Date(res.body.termsUpdatedAt as string).getTime()
      expect(updatedAt).toBeGreaterThanOrEqual(before)
      expect(updatedAt).toBeLessThanOrEqual(Date.now())

      // 3 × 2 tiles at z16 around the point, each with the identifying User-Agent (OSM tile policy).
      expect(mapTilesFake.requests).toHaveLength(6)
      expect(new Set(mapTilesFake.requests.map(({ x, y }) => `${String(x)}/${String(y)}`)).size).toBe(6)
      for (const tile of mapTilesFake.requests) expect(tile).toMatchObject({ z: 16, userAgent: MAP_TILE_USER_AGENT })

      // The map is a public WebP Document of jih.
      const map = await api()
        .get(centreUrl('jih', (res.body.mapImage.url as string).replace('/api', '')))
        .buffer(true)
        .parse(binary)
        .expect(200)
      expect(map.headers['content-type']).toBe('image/webp')
      expect(await sharp(map.body as Buffer).metadata()).toMatchObject({ format: 'webp', width: 768, height: 320 })

      const site = await jihSite()
      expect(site).toMatchObject({ termsVersion: 2, termsText, updatedBy: adminAccountId, ...NEW_POINT })
      expect(await auditEntries()).toEqual([
        {
          actorAccountId: adminAccountId,
          actorKind: 'staff',
          entityType: 'CentreSite',
          oldValues: {
            latitude: 49.1659,
            longitude: 16.6036,
            termsText: JIH_TERMS,
            termsVersion: 1,
            termsUpdatedAt: '2026-10-01T08:00:00.000Z',
            mapDocumentId: null,
          },
          newValues: {
            ...NEW_POINT,
            termsText,
            termsVersion: 2,
            termsUpdatedAt: res.body.termsUpdatedAt,
            mapDocumentId: site.mapDocumentId,
          },
        },
      ])
    })

    it('an unchanged save renders the missing map once; saving it again changes nothing and audits nothing', async () => {
      const first = await put(seeded).expect(200)
      expect(first.body).toEqual(expectedDetails({}))
      const entries = await auditEntries()
      expect(entries.map((entry) => [entry.oldValues, entry.newValues])).toEqual([
        [{ mapDocumentId: null }, { mapDocumentId: (await jihSite()).mapDocumentId }],
      ])

      mapTilesFake.reset()
      const second = await put(seeded).expect(200)
      expect(second.body).toEqual(first.body)
      expect(mapTilesFake.requests).toEqual([])
      expect(await auditEntries()).toHaveLength(1)
    })

    it('a terms edit that only changes line endings or trailing spaces keeps the version (Review Focus 3)', async () => {
      const crlf = JIH_TERMS.split('\n')
        .map((line) => `${line}   `)
        .join('\r\n')
      const res = await put({ ...seeded, termsText: `  \r\n${crlf}\r\n\r\n` }).expect(200)
      expect(res.body).toEqual(expectedDetails({}))
      expect(await jihSite()).toMatchObject({ termsText: JIH_TERMS, termsVersion: 1 })
    })

    it('clearing the terms text is a change too: a new version without text', async () => {
      const res = await put({ ...seeded, termsText: '  ' }).expect(200)
      expect(res.body).toEqual(
        expectedDetails({ termsText: null, termsVersion: 2, termsUpdatedAt: expect.any(String) }),
      )
    })

    it('normalises the input: trimmed, empty → null, e-mail lower-cased, phone to E.164, text line endings', async () => {
      const res = await put({
        ...seeded,
        tagline: '  Nový slogan  ',
        description: 'První řádek  \r\nDruhý řádek',
        addressNote: '',
        contactEmail: 'Recepce@SportCentrum-Jih.CZ',
        contactPhone: '500 100 201',
        rulesText: '   ',
      }).expect(200)
      expect(res.body).toEqual(
        expectedDetails({
          tagline: 'Nový slogan',
          description: 'První řádek\nDruhý řádek',
          addressNote: null,
          contactEmail: 'recepce@sportcentrum-jih.cz',
          contactPhone: '+420500100201',
          rulesText: null,
        }),
      )
    })

    it('a replaced map is deleted with its file; clearing the location clears the map', async () => {
      const first = await put(seeded).expect(200)
      const firstMapId = defined((await jihSite()).mapDocumentId)
      const second = await put({ ...seeded, ...NEW_POINT }).expect(200)
      const secondMapId = defined((await jihSite()).mapDocumentId)
      expect(secondMapId).not.toBe(firstMapId)
      expect(second.body.mapImage.url).not.toBe(first.body.mapImage.url)
      await api()
        .get(centreUrl('jih', `/${FILES_TAG}/${firstMapId}`))
        .expect(404)
      expect(await inCentre(CENTRE_IDS.jih, (tx) => tx.document.count({ where: { id: firstMapId } }))).toBe(0)

      const cleared = await put({ ...seeded, latitude: null, longitude: null }).expect(200)
      expect(cleared.body).toEqual(expectedDetails({ latitude: null, longitude: null, mapImage: null }))
      expect((await jihSite()).mapDocumentId).toBeNull()
      expect(await inCentre(CENTRE_IDS.jih, (tx) => tx.document.count({ where: { id: secondMapId } }))).toBe(0)
    })

    it('the tile server down: the details save, a moved point drops its old map, the next save retries (Review Focus 4)', async () => {
      await put(seeded).expect(200)
      const oldMapId = defined((await jihSite()).mapDocumentId)
      const warn = jest.spyOn(app.get(CustomLogger), 'warn')
      mapTilesFake.down = true
      const res = await put({ ...seeded, ...NEW_POINT }).expect(200)
      // No map rather than a map of the old place.
      expect(res.body).toEqual(expectedDetails({ ...NEW_POINT, mapImage: null }))
      expect(await jihSite()).toMatchObject({ ...NEW_POINT, mapDocumentId: null })
      expect(await inCentre(CENTRE_IDS.jih, (tx) => tx.document.count({ where: { id: oldMapId } }))).toBe(0)
      expect(warn).toHaveBeenCalledWith({
        message: 'The static map could not be rendered; the details are saved without a new map.',
        code: 'MAP_RENDER_FAILED',
        error: 'Request failed with status code 500',
      })

      mapTilesFake.reset()
      const retried = await put({ ...seeded, ...NEW_POINT }).expect(200)
      expect(retried.body).toEqual(expectedDetails({ ...NEW_POINT }))
      expect(mapTilesFake.requests).toHaveLength(6)
    })

    it('the tile server down with the point unchanged: the existing map stays and nothing is fetched', async () => {
      const first = await put(seeded).expect(200)
      mapTilesFake.reset()
      mapTilesFake.down = true
      const res = await put({ ...seeded, tagline: 'Jiný slogan' }).expect(200)
      expect(res.body).toEqual(expectedDetails({ tagline: 'Jiný slogan', mapImage: first.body.mapImage }))
      expect(mapTilesFake.requests).toEqual([])
    })

    it('the tile server slow: the save is not held up past the timeout and shows no map of the old place', async () => {
      await put(seeded).expect(200)
      const warn = jest.spyOn(app.get(CustomLogger), 'warn')
      mapTilesFake.slow = true
      const started = Date.now()
      const res = await put({ ...seeded, ...NEW_POINT }).expect(200)
      expect(Date.now() - started).toBeLessThan(1_500)
      expect(res.body).toEqual(expectedDetails({ ...NEW_POINT, mapImage: null }))
      expect(warn).toHaveBeenCalledWith(
        expect.objectContaining({ code: 'MAP_RENDER_FAILED', error: 'timeout of 500ms exceeded' }),
      )
    })

    it('a tile that is not a raster image (an SVG or an HTML error page) is refused: no map', async () => {
      const warn = jest.spyOn(app.get(CustomLogger), 'warn')
      mapTilesFake.svg = true
      const res = await put(seeded).expect(200)
      expect(res.body).toEqual(expectedDetails({ mapImage: null }))
      expect(warn).toHaveBeenCalledWith(
        expect.objectContaining({ code: 'MAP_RENDER_FAILED', error: 'A map tile is not a raster image (svg).' }),
      )
    })

    it('a terms text that differs only in Unicode normalisation (NFD vs NFC) keeps the version', async () => {
      const res = await put({ ...seeded, termsText: JIH_TERMS.normalize('NFD') }).expect(200)
      expect(JIH_TERMS.normalize('NFD')).not.toBe(JIH_TERMS)
      expect(res.body).toEqual(expectedDetails({}))
      expect(await jihSite()).toMatchObject({ termsText: JIH_TERMS, termsVersion: 1 })
    })

    it('folds line breaks and tabs of single-line fields into spaces', async () => {
      const res = await put({ ...seeded, tagline: 'Squash\r\na\tbadminton  \n  v Brně', addressCity: 'Brno\n' }).expect(
        200,
      )
      expect(res.body).toEqual(expectedDetails({ tagline: 'Squash a badminton v Brně' }))
    })

    it('answers 400 for control characters, NUL included, in any text field', async () => {
      const res = await put({
        ...seeded,
        tagline: 'Squash\u0000',
        addressNote: 'parkování\u001B[31m',
        termsText: `${JIH_TERMS}\u0007`,
        rulesText: 'Pravidla\u007F',
      }).expect(400)
      expect(res.body).toEqual({
        ...BAD_REQUEST,
        details: [
          'tagline must not contain control characters.',
          'addressNote must not contain control characters.',
          'termsText must not contain control characters.',
          'rulesText must not contain control characters.',
        ],
      })
      expect(await auditEntries()).toEqual([])
    })

    it('accepts three texts at their 50 000-character limit (about 300 kB of Czech UTF-8, over the 100 kB default)', async () => {
      const text = (letter: string) => letter.repeat(50_000)
      const body = { ...seeded, termsText: text('ž'), rulesText: text('ř'), privacyText: text('ě') }
      expect(Buffer.byteLength(JSON.stringify(body))).toBeGreaterThan(300_000)
      const res = await put(body).expect(200)
      expect(res.body).toMatchObject({
        termsText: text('ž'),
        rulesText: text('ř'),
        privacyText: text('ě'),
        termsVersion: 2,
      })

      const tooLong = await put({ ...body, termsText: `${text('ž')}ž` }).expect(400)
      expect(tooLong.body).toEqual({
        ...BAD_REQUEST,
        details: ['termsText must be string or null, string must have at most 50000 characters.'],
      })
    })

    it('keeps the 100 kB default for every other route: a 200 kB body elsewhere answers 413', async () => {
      const res = await api()
        .put(centreUrl('jih', `/${SITE_TAG}/${PHOTO_ORDER_PATH}`))
        .set(getAuthHeader('test-centre-admin'))
        .send({ photoIds: [], padding: 'x'.repeat(200_000) })
        .expect(413)
      expect(res.body).toEqual({ statusCode: 413, code: 'VALIDATION_FAILED', message: 'request entity too large' })
    })

    it('answers 400 for an empty body, listing every field', async () => {
      const res = await put({}).expect(400)
      expect(res.body).toEqual({
        ...BAD_REQUEST,
        details: [
          'tagline must be string or null, string must have at most 120 characters.',
          'description must be string or null, string must have at most 600 characters.',
          'addressStreet must be string or null, string must have at most 120 characters.',
          'addressPostalCode must be string or null, string must have at most 12 characters.',
          'addressCity must be string or null, string must have at most 80 characters.',
          'addressNote must be string or null, string must have at most 120 characters.',
          'latitude must be number or null, number must be between -90 and 90.',
          'longitude must be number or null, number must be between -180 and 180.',
          'contactPhone must be string or null, string must have at most 32 characters.',
          'contactEmail must be an email',
          'contactEmail must be string or null, string must have at most 254 characters.',
          'termsText must be string or null, string must have at most 50000 characters.',
          'rulesText must be string or null, string must have at most 50000 characters.',
          'privacyText must be string or null, string must have at most 50000 characters.',
        ],
      })
    })

    it('answers 400 for properties the body may not carry, termsVersion included', async () => {
      const res = await put({ ...seeded, termsVersion: 7, termsUpdatedAt: null, mapImage: null }).expect(400)
      expect(res.body).toEqual({
        ...BAD_REQUEST,
        details: [
          'property termsVersion should not exist',
          'property termsUpdatedAt should not exist',
          'property mapImage should not exist',
        ],
      })
      expect(await jihSite()).toMatchObject({ termsVersion: 1, updatedBy: null })
    })

    it('answers 400 for out-of-range, too long and malformed values', async () => {
      const res = await put({
        ...seeded,
        tagline: 'x'.repeat(121),
        latitude: 91,
        longitude: '16.6',
        contactEmail: 'not-an-email',
      }).expect(400)
      expect(res.body).toEqual({
        ...BAD_REQUEST,
        details: [
          'tagline must be string or null, string must have at most 120 characters.',
          'latitude must be number or null, number must be between -90 and 90.',
          'longitude must be number or null, number must be between -180 and 180.',
          'contactEmail must be an email',
        ],
      })
    })

    it('answers 400 for an e-mail that would inject recipients into a mailto: link', async () => {
      const res = await put({ ...seeded, contactEmail: 'x?bcc=someone&subject=Hi@evil.cz' }).expect(400)
      expect(res.body).toEqual({
        ...BAD_REQUEST,
        details: ['contactEmail may use only letters, digits, dots, hyphens, underscores and plus signs before the @.'],
      })
    })

    it('answers 400 MAP_LOCATION_INCOMPLETE for a latitude without a longitude', async () => {
      const res = await put({ ...seeded, longitude: null }).expect(400)
      expect(res.body).toEqual({
        statusCode: 400,
        code: 'MAP_LOCATION_INCOMPLETE',
        message: 'The map location needs both a latitude and a longitude.',
      })
      expect(mapTilesFake.requests).toEqual([])
    })

    it('answers 400 INVALID_PHONE for a number that is not valid, and saves nothing', async () => {
      const res = await put({ ...seeded, tagline: 'Jiný', contactPhone: '123' }).expect(400)
      expect(res.body).toEqual({ statusCode: 400, code: 'INVALID_PHONE', message: 'The phone number is not valid.' })
      expect(await jihSite()).toMatchObject({ tagline: seeded.tagline, contactPhoneE164: '+420500100200' })
      expect(await auditEntries()).toEqual([])
    })
  })
})
