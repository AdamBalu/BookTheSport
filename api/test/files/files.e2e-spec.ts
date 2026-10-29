import { INestApplication } from '@nestjs/common'
import { createHash } from 'node:crypto'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import sharp from 'sharp'
import request from 'supertest'

import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { seedIdentities } from '../../prisma/seed/identities.seed'
import { seedSite, SITE_DOCUMENT_IDS } from '../../prisma/seed/site.seed'
import { DocumentService, StoredImage } from '../../src/documents/document.service'
import { BROWSER_API_PREFIX, FILES_TAG } from '../../src/files/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { createTestApp } from '../create-app'
import { getAuthHeader } from '../utils/auth.utils'
import { asApp as asAppIn, centreUrl, inCentre as inCentreAs, OwnerTx, seedTestCentres } from '../utils/centre.utils'

const FILES = `/${FILES_TAG}`
const LOGO_ID = SITE_DOCUMENT_IDS.jihLogo
const PHOTO_ID = SITE_DOCUMENT_IDS.jihPhotos[0]
const UNKNOWN_ID = '00000000-0000-4000-8000-00000000dead'
const PRIVATE_ID = 'd0c00000-0000-4000-8000-0000000000ff'
const FILE_NOT_FOUND = { statusCode: 404, code: 'NOT_FOUND', message: 'The file was not found.' }
const FILE_HEADERS = {
  'cache-control': 'public, max-age=31536000, immutable',
  'x-content-type-options': 'nosniff',
  'content-security-policy': "default-src 'none'; sandbox",
  'cross-origin-resource-policy': 'cross-origin',
}
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

/** Binary bodies as Buffers (supertest only buffers text and JSON by default). */
const binary = (res: request.Response, done: (err: Error | null, body: Buffer) => void) => {
  const chunks: Buffer[] = []
  res.on('data', (chunk: Buffer) => chunks.push(chunk))
  res.on('end', () => {
    done(null, Buffer.concat(chunks))
  })
}

const svg = (body: string, attributes = '') =>
  Buffer.from(
    `<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" ` +
      `width="64" height="64" viewBox="0 0 64 64"${attributes}>${body}</svg>`,
  )
const SQUARE = '<rect width="64" height="64" fill="#0F7C6E"/>'

const raster = (width: number, height: number, format: 'png' | 'jpeg' | 'webp' | 'gif' = 'png') =>
  sharp({ create: { width, height, channels: 3, background: '#0F7C6E' } })
    .toFormat(format)
    .toBuffer()

describe('FilesController', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let documents: DocumentService

  beforeAll(async () => {
    app = await createTestApp()
    db = await seedTestCentres(app)
    await seedIdentities(db)
    await seedSite(db)
    documents = app.get(DocumentService)
    // A non-public Document of jih: never served, whatever its kind.
    await inCentre(CENTRE_IDS.jih, (tx) =>
      tx.document.create({
        data: {
          id: PRIVATE_ID,
          centreId: CENTRE_IDS.jih,
          kind: 'data_export',
          sensitivity: 'personal',
          storageKey: `${CENTRE_IDS.jih}/${PRIVATE_ID}.png`,
          contentType: 'image/png',
          byteSize: 1,
          sha256: '0'.repeat(64),
        },
      }),
    )
  })

  afterAll(async () => {
    await app.close()
  })

  const api = () => request(app.getHttpServer())

  const inCentre = <T>(centreId: string, fn: (tx: OwnerTx) => Promise<T>) => inCentreAs(db, centreId, fn)
  const asApp = <T>(centreId: string, fn: (tx: OwnerTx) => Promise<T>) => asAppIn(db, centreId, fn)

  const getFile = (slug: string, id: string) =>
    api()
      .get(centreUrl(slug, `${FILES}/${id}`))
      .buffer(true)
      .parse(binary)

  /** The status, code and message an image the pipeline refuses answers with. */
  const refusalOf = async (promise: Promise<unknown>) => {
    try {
      await promise
    } catch (err) {
      const { code } = err as { code?: string }
      const status = (err as { getStatus?: () => number }).getStatus?.()
      return { status, code, message: (err as Error).message }
    }
    throw new Error('The image was accepted.')
  }

  const storeLogo = (bytes: Buffer) => documents.storeImage({ centreId: CENTRE_IDS.jih, kind: 'centre_logo', bytes })
  const storePhoto = (bytes: Buffer) => documents.storeImage({ centreId: CENTRE_IDS.jih, kind: 'centre_photo', bytes })

  describe('[GET] /files/:documentId', () => {
    it('serves the seeded jih logo as an immutable, sandboxed PNG with its sha256 as ETag', async () => {
      const res = await getFile('jih', LOGO_ID).expect(200)
      const body = res.body as Buffer
      expect(res.headers).toMatchObject({
        ...FILE_HEADERS,
        'content-type': 'image/png',
        'content-length': String(body.length),
        etag: `"${createHash('sha256').update(body).digest('hex')}"`,
      })
      expect(await sharp(body).metadata()).toMatchObject({ format: 'png', width: 1024, height: 1024 })
      const [row] = await inCentre(CENTRE_IDS.jih, (tx) =>
        tx.document.findMany({ where: { id: LOGO_ID }, select: { sha256: true, byteSize: true } }),
      )
      expect(row).toEqual({ sha256: createHash('sha256').update(body).digest('hex'), byteSize: body.length })
    })

    it('serves a seeded photo as WebP without signing in, and ignores a garbage token', async () => {
      const res = await getFile('jih', PHOTO_ID).set({ Authorization: 'Bearer garbage' }).expect(200)
      expect(res.headers).toMatchObject({ ...FILE_HEADERS, 'content-type': 'image/webp' })
      expect(await sharp(res.body as Buffer).metadata()).toMatchObject({ format: 'webp', width: 1600, height: 1000 })
    })

    it("answers 404 for another centre's file, exactly as for an unknown one", async () => {
      const foreign = await getFile('sever', LOGO_ID).expect(404)
      const unknown = await getFile('jih', UNKNOWN_ID).expect(404)
      expect(JSON.parse((foreign.body as Buffer).toString())).toEqual(FILE_NOT_FOUND)
      expect(JSON.parse((unknown.body as Buffer).toString())).toEqual(FILE_NOT_FOUND)
      expect(foreign.headers['cache-control']).toBeUndefined()
    })

    it('answers 404 for a Document that is not public', async () => {
      const res = await getFile('jih', PRIVATE_ID).expect(404)
      expect(JSON.parse((res.body as Buffer).toString())).toEqual(FILE_NOT_FOUND)
    })

    it('answers 404 for an id that is not a uuid', async () => {
      const res = await getFile('jih', 'logo.png').expect(404)
      expect(JSON.parse((res.body as Buffer).toString())).toEqual({
        statusCode: 404,
        code: 'NOT_FOUND',
        message: 'Validation failed (uuid is expected)',
      })
    })

    it('answers 404 CENTRE_NOT_FOUND at an address that is no centre', async () => {
      const res = await getFile('nowhere', LOGO_ID).expect(404)
      expect(JSON.parse((res.body as Buffer).toString())).toEqual({
        statusCode: 404,
        code: 'CENTRE_NOT_FOUND',
        message: 'No centre is served at this address.',
      })
    })

    it('needs no sign-in: a staff token changes nothing', async () => {
      await getFile('jih', LOGO_ID).set(getAuthHeader('test-centre-admin')).expect(200)
    })
  })

  describe('document table privileges (immutable for bts_app)', () => {
    it('bts_app may read, insert and delete Documents, never update them', async () => {
      const [privileges] = await db.$queryRaw<{ sel: boolean; ins: boolean; upd: boolean; del: boolean }[]>`
        SELECT has_table_privilege('bts_app', 'document', 'SELECT') AS sel,
               has_table_privilege('bts_app', 'document', 'INSERT') AS ins,
               has_table_privilege('bts_app', 'document', 'UPDATE') AS upd,
               has_table_privilege('bts_app', 'document', 'DELETE') AS del`
      expect(privileges).toEqual({ sel: true, ins: true, upd: false, del: true })
      await expect(
        asApp(CENTRE_IDS.jih, (tx) => tx.$executeRaw`UPDATE document SET byte_size = 2 WHERE id = ${LOGO_ID}::uuid`),
      ).rejects.toThrow(/permission denied/)
    })

    it('a storage key must be <centreId>/<id>.<ext> of its own row (CHECK)', async () => {
      const id = 'd0c00000-0000-4000-8000-0000000000fe'
      await expect(
        inCentre(
          CENTRE_IDS.jih,
          (tx) => tx.$executeRaw`
            INSERT INTO document (id, centre_id, kind, sensitivity, storage_key, content_type, byte_size, sha256, updated_at)
            VALUES (${id}::uuid, ${CENTRE_IDS.jih}::uuid, 'centre_logo', 'public', ${`${CENTRE_IDS.sever}/${id}.png`},
                    'image/png', 1, ${'0'.repeat(64)}, now())`,
        ),
      ).rejects.toThrow(/document_storage_key_format/)
    })
  })

  describe('DocumentService.storeImage (the image pipeline)', () => {
    const expectServedPng = async (stored: StoredImage) => {
      expect(stored).toEqual({
        documentId: expect.any(String),
        url: `${BROWSER_API_PREFIX}${FILES}/${stored.documentId}`,
        width: expect.any(Number),
        height: expect.any(Number),
        contentType: 'image/png',
      })
      const res = await getFile('jih', stored.documentId).expect(200)
      expect(res.headers).toMatchObject({ ...FILE_HEADERS, 'content-type': 'image/png' })
      const body = res.body as Buffer
      expect(body.subarray(0, PNG_MAGIC.length)).toEqual(PNG_MAGIC)
      return body
    }

    it('rasterises an SVG with a script and an onload handler: served as a PNG, no markup kept', async () => {
      const stored = await storeLogo(
        svg(`${SQUARE}<script>alert(1)</script><rect onload="alert(2)" width="8" height="8"/>`, ' onload="alert(3)"'),
      )
      const body = await expectServedPng(stored)
      expect(body.includes('alert')).toBe(false)
      expect({ width: stored.width, height: stored.height }).toEqual({ width: 1024, height: 1024 })
      const [row] = await inCentre(CENTRE_IDS.jih, (tx) =>
        tx.document.findMany({
          where: { id: stored.documentId },
          select: { kind: true, sensitivity: true, storageKey: true, contentType: true, imageWidth: true },
        }),
      )
      expect(row).toEqual({
        kind: 'centre_logo',
        sensitivity: 'public',
        storageKey: `${CENTRE_IDS.jih}/${stored.documentId}.png`,
        contentType: 'image/png',
        imageWidth: 1024,
      })
    })

    it('keeps same-document references and embedded rasters in an SVG', async () => {
      const pixel = (await raster(1, 1)).toString('base64')
      const stored = await storeLogo(
        svg(
          `<defs><linearGradient id="g"><stop offset="0" stop-color="#F2C14E"/></linearGradient></defs>` +
            `<rect width="64" height="64" fill="url(#g)"/><use href="#g"/>` +
            `<image width="8" height="8" xlink:href="data:image/png;base64,${pixel}"/>`,
        ),
      )
      await expectServedPng(stored)
    })

    it.each([
      ['a DOCTYPE', `<!DOCTYPE svg [<!ENTITY lol "lol">]>`],
      ['an entity', `<!ENTITY xxe SYSTEM "file:///etc/passwd">`],
    ])('refuses an SVG with %s: IMAGE_UNREADABLE', async (_case, prolog) => {
      const bytes = Buffer.from(`<?xml version="1.0"?>\n${prolog}\n${svg(SQUARE).toString().split('\n')[1] ?? ''}`)
      expect(await refusalOf(storeLogo(bytes))).toEqual({
        status: 400,
        code: 'IMAGE_UNREADABLE',
        message: 'The image cannot be read.',
      })
    })

    it.each([
      ['an external image href', '<image href="https://evil.example/x.png" width="8" height="8"/>'],
      ['an external xlink:href', '<image xlink:href="http://evil.example/x.png" width="8" height="8"/>'],
      ['a file reference', '<use xlink:href="file:///etc/passwd#x"/>'],
      ['an XInclude', '<xi:include xmlns:xi="http://www.w3.org/2001/XInclude" href="https://evil.example/x.svg"/>'],
      ['a CSS url()', '<rect width="8" height="8" style="fill: url(https://evil.example/x.svg#p)"/>'],
      ['a CSS @import', '<style>@import "https://evil.example/x.css";</style>'],
      ['a nested SVG data URI', '<image href="data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=" width="8" height="8"/>'],
      ['an entity-encoded URL', '<image href="&#104;ttps://evil.example/x.png" width="8" height="8"/>'],
    ])('refuses an SVG with %s: IMAGE_UNREADABLE', async (_case, element) => {
      expect(await refusalOf(storeLogo(svg(`${SQUARE}${element}`)))).toEqual({
        status: 400,
        code: 'IMAGE_UNREADABLE',
        message: 'The image cannot be read.',
      })
    })

    it.each([
      ['a text file renamed .png', () => Promise.resolve(Buffer.from('just some text, renamed to logo.png\n'))],
      ['a GIF', () => raster(600, 600, 'gif')],
      ['an empty file', () => Promise.resolve(Buffer.alloc(0))],
    ])('refuses %s: FILE_TYPE_NOT_ALLOWED', async (_case, bytes) => {
      expect(await refusalOf(storeLogo(await bytes()))).toEqual({
        status: 400,
        code: 'FILE_TYPE_NOT_ALLOWED',
        message: 'This file type is not allowed.',
      })
    })

    it('refuses an SVG as a photo: FILE_TYPE_NOT_ALLOWED', async () => {
      expect(await refusalOf(storePhoto(svg(SQUARE)))).toMatchObject({ status: 400, code: 'FILE_TYPE_NOT_ALLOWED' })
    })

    it('Review Focus 1: refuses a 100-megapixel PNG under 2 MB without decoding it (IMAGE_UNREADABLE)', async () => {
      const bomb = await sharp({ create: { width: 10_000, height: 10_000, channels: 3, background: '#000000' } })
        .png({ compressionLevel: 9 })
        .toBuffer()
      expect(bomb.length).toBeLessThan(2 * 1024 * 1024)
      const before = process.memoryUsage().rss
      expect(await refusalOf(storeLogo(bomb))).toEqual({
        status: 400,
        code: 'IMAGE_UNREADABLE',
        message: 'The image cannot be read.',
      })
      // Decoding it would need 100 MB at least; the refusal reads the header only.
      expect(process.memoryUsage().rss - before).toBeLessThan(64 * 1024 * 1024)
    })

    it('refuses a truncated PNG: IMAGE_UNREADABLE', async () => {
      const png = await raster(600, 600)
      expect(await refusalOf(storeLogo(png.subarray(0, 40)))).toMatchObject({ status: 400, code: 'IMAGE_UNREADABLE' })
    })

    it.each([
      ['a logo under 512 px', () => storeLogo, 511],
      ['a photo under 800 px', () => storePhoto, 799],
    ])('refuses %s on its longer side: IMAGE_TOO_SMALL', async (_case, store, side) => {
      expect(await refusalOf(store()(await raster(side, 300)))).toEqual({
        status: 400,
        code: 'IMAGE_TOO_SMALL',
        message: 'The image is too small.',
      })
    })

    it.each([
      ['a logo over 2 MB', () => storeLogo, 2 * 1024 * 1024 + 1],
      ['a photo over 10 MB', () => storePhoto, 10 * 1024 * 1024 + 1],
    ])('refuses %s: 413 FILE_TOO_LARGE', async (_case, store, size) => {
      const bytes = Buffer.concat([PNG_MAGIC, Buffer.alloc(size - PNG_MAGIC.length)])
      expect(await refusalOf(store()(bytes))).toEqual({
        status: 413,
        code: 'FILE_TOO_LARGE',
        message: 'The file is too large.',
      })
    })

    it('scales a large raster logo down to 1024 px, as a PNG', async () => {
      const stored = await storeLogo(await raster(2000, 1000, 'jpeg'))
      expect({ width: stored.width, height: stored.height }).toEqual({ width: 1024, height: 512 })
      await expectServedPng(stored)
    })

    it('applies the EXIF orientation of a photo and strips every metadata block (GPS)', async () => {
      const jpeg = await sharp({ create: { width: 1200, height: 900, channels: 3, background: '#F2C14E' } })
        .jpeg()
        .withExif({ IFD0: { Copyright: 'camera' }, IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '49/1 10/1 0/1' } })
        .withMetadata({ orientation: 6 })
        .toBuffer()
      expect(await sharp(jpeg).metadata()).toMatchObject({ orientation: 6, exif: expect.any(Buffer) })
      const stored = await storePhoto(jpeg)
      expect(stored).toMatchObject({ width: 900, height: 1200, contentType: 'image/webp' })
      const res = await getFile('jih', stored.documentId).expect(200)
      const metadata = await sharp(res.body as Buffer).metadata()
      expect(metadata).toMatchObject({ format: 'webp', width: 900, height: 1200 })
      expect({ exif: metadata.exif, icc: metadata.icc, xmp: metadata.xmp, orientation: metadata.orientation }).toEqual({
        exif: undefined,
        icc: undefined,
        xmp: undefined,
        orientation: undefined,
      })
    })

    it('removes the stored file again when the database step fails', async () => {
      const centreDir = join(process.env.DOCUMENT_STORE_DIR ?? '', CENTRE_IDS.jih)
      const before = readdirSync(centreDir).sort()
      await expect(
        documents.storeImage({ centreId: CENTRE_IDS.jih, kind: 'centre_logo', bytes: svg(SQUARE) }, () =>
          Promise.reject(new Error('link failed')),
        ),
      ).rejects.toThrow('link failed')
      expect(readdirSync(centreDir).sort()).toEqual(before)
    })
  })
})
