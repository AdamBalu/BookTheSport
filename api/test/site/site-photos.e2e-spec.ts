import { INestApplication } from '@nestjs/common'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import sharp from 'sharp'
import request from 'supertest'

import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { seedIdentities, TestUsername } from '../../prisma/seed/identities.seed'
import { seedSite, SITE_DOCUMENT_IDS } from '../../prisma/seed/site.seed'
import { StaffRoleEnum } from '../../src/auth/authorization/staff-role.enum'
import { FILES_TAG } from '../../src/files/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { PHOTO_ORDER_PATH, PHOTOS_PATH, SITE_TAG } from '../../src/site/config'
import { createTestApp } from '../create-app'
import { getAuthHeader } from '../utils/auth.utils'
import { centreUrl, inCentre as inCentreAs, OwnerTx, seedTestCentres } from '../utils/centre.utils'
import { expectStaffProtected } from '../utils/security.utils'
import { accountIdOf, binary, jihAuditEntries } from '../utils/site.utils'

const PHOTOS = `/${SITE_TAG}/${PHOTOS_PATH}`
const PHOTO_ORDER = `/${SITE_TAG}/${PHOTO_ORDER_PATH}`
const FILE_URL = new RegExp(`^/api/${FILES_TAG}/[0-9a-f-]{36}$`)
const MB = 1024 * 1024
const BAD_REQUEST = { statusCode: 400, code: 'VALIDATION_FAILED', message: 'The request is invalid.' }
const ORDER_MISMATCH = {
  statusCode: 400,
  code: 'PHOTO_ORDER_MISMATCH',
  message: 'The order must list every photo of the centre exactly once.',
}
const RECORD_NOT_FOUND = { statusCode: 404, code: 'NOT_FOUND', message: 'The record was not found.' }

const raster = (width: number, height: number, format: 'png' | 'jpeg' = 'png') =>
  sharp({ create: { width, height, channels: 3, background: '#1D4ED8' } })
    .toFormat(format)
    .toBuffer()

/** The value, or a failed test: for ids the arrange step has just read. */
const defined = <T>(value: T | null | undefined): T => {
  if (value === null || value === undefined) throw new Error('The test fixture is missing a value.')
  return value
}

/** jih's files in this spec's document store (test/config/document-store.setup.ts). */
const storedFiles = () => readdirSync(join(process.env.DOCUMENT_STORE_DIR ?? '', CENTRE_IDS.jih))

describe('SitePhotosController', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let adminAccountId: string
  /** The seeded jih photo ids, in order. */
  let seededIds: number[]

  beforeAll(async () => {
    app = await createTestApp()
    db = await seedTestCentres(app)
    await seedIdentities(db)
    adminAccountId = await accountIdOf(db, 'test-centre-admin')
  })

  beforeEach(async () => {
    await seedSite(db)
    await inCentre(CENTRE_IDS.jih, (tx) => tx.auditLogEntry.deleteMany())
    seededIds = (await photoRows()).map((photo) => photo.id)
  })

  afterAll(async () => {
    await app.close()
  })

  const api = () => request(app.getHttpServer())
  const inCentre = <T>(centreId: string, fn: (tx: OwnerTx) => Promise<T>) => inCentreAs(db, centreId, fn)
  const photoRows = () =>
    inCentre(CENTRE_IDS.jih, (tx) =>
      tx.centrePhoto.findMany({
        orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
        select: { id: true, documentId: true, sortOrder: true, updatedBy: true },
      }),
    )
  const auditEntries = async () =>
    (await jihAuditEntries(db)).map(({ actorAccountId, entityType, entityId, oldValues, newValues }) => ({
      actorAccountId,
      entityType,
      entityId,
      oldValues,
      newValues,
    }))
  const upload = (bytes: Buffer, filename = 'photo.png', identity: TestUsername = 'test-centre-admin', slug = 'jih') =>
    api().post(centreUrl(slug, PHOTOS)).set(getAuthHeader(identity)).attach('file', bytes, filename)
  const putOrder = (body: object, identity: TestUsername = 'test-centre-admin', slug = 'jih') =>
    api().put(centreUrl(slug, PHOTO_ORDER)).set(getAuthHeader(identity)).send(body)
  const deletePhoto = (id: number | string, identity: TestUsername = 'test-centre-admin', slug = 'jih') =>
    api()
      .delete(centreUrl(slug, `${PHOTOS}/${String(id)}`))
      .set(getAuthHeader(identity))
  const getFile = (url: string) =>
    api()
      .get(centreUrl('jih', url.replace('/api', '')))
      .buffer(true)
      .parse(binary)

  describe('[POST] /site/photos', () => {
    it('is centre-admin only, and answers 404 to another centre’s admin', async () => {
      await expectStaffProtected(app, 'post', centreUrl('jih', PHOTOS), { minRole: StaffRoleEnum.CENTRE_ADMIN })
      const foreign = await upload(await raster(1600, 1000), 'photo.png', 'test-sever-admin').expect(404)
      expect(foreign.body).toEqual({ statusCode: 404, code: 'NOT_FOUND', message: expect.any(String) })
    })

    it('stores the photo last in order, re-encoded as WebP without metadata, and audits it', async () => {
      const jpeg = await sharp(await raster(2000, 1500, 'jpeg'))
        .withExif({ IFD0: { Make: 'Camera', Copyright: 'Owner' }, IFD3: { GPSLatitudeRef: 'N' } })
        .jpeg()
        .toBuffer()
      expect((await sharp(jpeg).metadata()).exif).toBeDefined()

      const res = await upload(jpeg, 'photo.jpg').expect(201)
      expect(res.body).toEqual({
        id: expect.any(Number),
        url: expect.stringMatching(FILE_URL),
        width: 2000,
        height: 1500,
        sortOrder: 3,
      })
      const file = await getFile(res.body.url as string).expect(200)
      expect(file.headers['content-type']).toBe('image/webp')
      const metadata = await sharp(file.body as Buffer).metadata()
      expect(metadata).toMatchObject({ format: 'webp', width: 2000, height: 1500 })
      expect(metadata.exif).toBeUndefined()

      const rows = await photoRows()
      expect(rows.map((row) => row.id)).toEqual([...seededIds, res.body.id])
      expect(rows[3]).toMatchObject({ sortOrder: 3, updatedBy: adminAccountId })
      expect(await auditEntries()).toEqual([
        {
          actorAccountId: adminAccountId,
          entityType: 'CentrePhoto',
          entityId: String(res.body.id),
          oldValues: null,
          newValues: { documentId: rows[3]?.documentId, sortOrder: 3 },
        },
      ])
    })

    it('answers 400 PHOTO_LIMIT_REACHED for the 13th photo and stores nothing', async () => {
      const bytes = await raster(800, 600)
      for (let count = seededIds.length; count < 12; count++) await upload(bytes).expect(201)
      const documents = await inCentre(CENTRE_IDS.jih, (tx) => tx.document.count())

      const res = await upload(bytes).expect(400)
      expect(res.body).toEqual({
        statusCode: 400,
        code: 'PHOTO_LIMIT_REACHED',
        message: 'A centre can have at most 12 photos.',
      })
      expect(await photoRows()).toHaveLength(12)
      expect(await inCentre(CENTRE_IDS.jih, (tx) => tx.document.count())).toBe(documents)
    })

    it('two uploads racing for the last place: one 201, one PHOTO_LIMIT_REACHED, no file left behind', async () => {
      const bytes = await raster(800, 600)
      for (let count = seededIds.length; count < 11; count++) await upload(bytes).expect(201)
      const documents = await inCentre(CENTRE_IDS.jih, (tx) => tx.document.count())
      const files = storedFiles().length

      // Both pass the cheap pre-check (11 photos); the limit is decided under the site lock in the storing step.
      const results = await Promise.all([upload(bytes), upload(bytes)])
      expect(results.map((res) => res.status).sort()).toEqual([201, 400])
      expect(results.find((res) => res.status === 400)?.body).toEqual({
        statusCode: 400,
        code: 'PHOTO_LIMIT_REACHED',
        message: 'A centre can have at most 12 photos.',
      })
      expect(await photoRows()).toHaveLength(12)
      expect(await inCentre(CENTRE_IDS.jih, (tx) => tx.document.count())).toBe(documents + 1)
      expect(storedFiles()).toHaveLength(files + 1)
    })

    it('refuses what is not a usable photo, with the pipeline codes', async () => {
      const small = await upload(await raster(799, 500)).expect(400)
      expect(small.body).toEqual({ statusCode: 400, code: 'IMAGE_TOO_SMALL', message: 'The image is too small.' })

      const text = await upload(Buffer.from('not an image at all'), 'photo.png').expect(400)
      expect(text.body).toEqual({
        statusCode: 400,
        code: 'FILE_TYPE_NOT_ALLOWED',
        message: 'This file type is not allowed.',
      })

      const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="900" height="900"/>')
      const vector = await upload(svg, 'photo.svg').expect(400)
      expect(vector.body).toMatchObject({ code: 'FILE_TYPE_NOT_ALLOWED' })
      expect(await photoRows()).toHaveLength(seededIds.length)
      expect(await auditEntries()).toEqual([])
    })

    it('answers 413 FILE_TOO_LARGE over 10 MB, before the image is read', async () => {
      const res = await upload(Buffer.alloc(10 * MB + 1), 'photo.png').expect(413)
      expect(res.body).toEqual({ statusCode: 413, code: 'FILE_TOO_LARGE', message: 'The file is too large.' })
    })

    it('answers 400 without a file, and for other form fields', async () => {
      const missing = await api().post(centreUrl('jih', PHOTOS)).set(getAuthHeader('test-centre-admin')).expect(400)
      expect(missing.body).toEqual({ statusCode: 400, code: 'VALIDATION_FAILED', message: 'File is required' })

      const field = await api()
        .post(centreUrl('jih', PHOTOS))
        .set(getAuthHeader('test-centre-admin'))
        .field('sortOrder', '0')
        .attach('file', await raster(1600, 1000), 'photo.png')
        .expect(400)
      expect(field.body).toEqual({ statusCode: 400, code: 'VALIDATION_FAILED', message: 'Too many fields' })
    })
  })

  describe('[PUT] /site/photos/order', () => {
    it('is centre-admin only, and answers 404 to another centre’s admin', async () => {
      await expectStaffProtected(app, 'put', centreUrl('jih', PHOTO_ORDER), { minRole: StaffRoleEnum.CENTRE_ADMIN })
      await putOrder({ photoIds: [...seededIds].reverse() }, 'test-sever-admin').expect(404)
      expect((await photoRows()).map((row) => row.id)).toEqual(seededIds)
    })

    it('saves an exact permutation and audits the order before and after', async () => {
      const reversed = [...seededIds].reverse()
      await putOrder({ photoIds: reversed }).expect(204)
      const rows = await photoRows()
      expect(rows.map((row) => [row.id, row.sortOrder])).toEqual(reversed.map((id, index) => [id, index]))
      // The middle photo kept its place: it was not rewritten.
      expect(rows.map((row) => row.updatedBy)).toEqual([adminAccountId, null, adminAccountId])
      expect(await auditEntries()).toEqual([
        {
          actorAccountId: adminAccountId,
          entityType: 'CentreSite',
          entityId: expect.any(String),
          oldValues: { photoOrder: seededIds },
          newValues: { photoOrder: reversed },
        },
      ])
    })

    it('an unchanged order writes nothing', async () => {
      await putOrder({ photoIds: seededIds }).expect(204)
      expect(await auditEntries()).toEqual([])
    })

    it('answers 400 PHOTO_ORDER_MISMATCH unless every photo is listed exactly once', async () => {
      const [first, second] = seededIds as [number, number, number]
      for (const photoIds of [
        [first, second],
        [...seededIds, first],
        [first, second, first],
        [first, second, 999_999],
        [],
      ]) {
        const res = await putOrder({ photoIds }).expect(400)
        expect({ photoIds, body: res.body }).toEqual({ photoIds, body: ORDER_MISMATCH })
      }
      expect((await photoRows()).map((row) => row.id)).toEqual(seededIds)
    })

    it('answers 400 for a malformed body and for properties it may not carry', async () => {
      const malformed = await putOrder({ photoIds: ['1', 2.5] }).expect(400)
      expect(malformed.body).toEqual({ ...BAD_REQUEST, details: ['each value in photoIds must be an integer number'] })

      const tooMany = await putOrder({ photoIds: Array.from({ length: 13 }, (_, index) => index) }).expect(400)
      expect(tooMany.body).toEqual({ ...BAD_REQUEST, details: ['photoIds must contain no more than 12 elements'] })

      const extra = await putOrder({ photoIds: seededIds, sortOrder: 1 }).expect(400)
      expect(extra.body).toEqual({ ...BAD_REQUEST, details: ['property sortOrder should not exist'] })

      const empty = await putOrder({}).expect(400)
      expect(empty.body).toEqual({
        ...BAD_REQUEST,
        details: [
          'each value in photoIds must be an integer number',
          'photoIds must contain no more than 12 elements',
          'photoIds must be an array',
        ],
      })
    })
  })

  describe('[DELETE] /site/photos/:photoId', () => {
    it('is centre-admin only', async () => {
      await expectStaffProtected(app, 'delete', centreUrl('jih', `${PHOTOS}/1`), {
        minRole: StaffRoleEnum.CENTRE_ADMIN,
      })
    })

    it('deletes the photo, its Document and its file, and audits it', async () => {
      const [first, second, third] = (await photoRows()).map(defined)
      await deletePhoto(defined(second).id).expect(204)

      expect((await photoRows()).map((row) => row.id)).toEqual([first?.id, third?.id])
      expect(await inCentre(CENTRE_IDS.jih, (tx) => tx.document.count({ where: { id: second?.documentId } }))).toBe(0)
      await getFile(`/api/${FILES_TAG}/${String(second?.documentId)}`).expect(404)
      expect(await auditEntries()).toEqual([
        {
          actorAccountId: adminAccountId,
          entityType: 'CentrePhoto',
          entityId: String(second?.id),
          oldValues: { documentId: SITE_DOCUMENT_IDS.jihPhotos[1], sortOrder: 1 },
          newValues: null,
        },
      ])

      const again = await deletePhoto(defined(second).id).expect(404)
      expect(again.body).toEqual(RECORD_NOT_FOUND)
    })

    it("answers 404 for another centre's photo, even to that centre's own admin", async () => {
      const res = await deletePhoto(defined(seededIds[0]), 'test-sever-admin', 'sever').expect(404)
      expect(res.body).toEqual(RECORD_NOT_FOUND)
      expect(await photoRows()).toHaveLength(seededIds.length)
    })

    it('answers 400 for an id beyond a 32-bit integer, never a failed query', async () => {
      const res = await deletePhoto('2147483648').expect(400)
      expect(res.body).toEqual({
        statusCode: 400,
        code: 'VALIDATION_FAILED',
        message: 'Validation failed (32-bit integer is expected)',
      })
    })

    it('answers 400 for an id that is not a number', async () => {
      const res = await deletePhoto('abc').expect(400)
      expect(res.body).toEqual({
        statusCode: 400,
        code: 'VALIDATION_FAILED',
        message: 'Validation failed (numeric string is expected)',
      })
    })
  })
})
