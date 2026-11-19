import { INestApplication } from '@nestjs/common'
import { ClsService } from 'nestjs-cls'
import { createHash } from 'node:crypto'
import { readdirSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { AddressInfo } from 'node:net'
import { join } from 'node:path'
import sharp from 'sharp'
import request from 'supertest'

import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { seedIdentities } from '../../prisma/seed/identities.seed'
import { seedSite, SITE_DOCUMENT_IDS } from '../../prisma/seed/site.seed'
import { DocumentService, StoredImage } from '../../src/documents/document.service'
import { BROWSER_API_PREFIX, FILES_TAG } from '../../src/files/config'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { CentreContextStore, ResolvedCentre } from '../../src/tenancy/centre-context.store'
import { createTestApp } from '../create-app'
import { getAuthHeader } from '../utils/auth.utils'
import {
  ALL_MODULES_ON,
  asApp as asAppIn,
  centreUrl,
  inCentre as inCentreAs,
  OwnerTx,
  seedTestCentres,
} from '../utils/centre.utils'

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
const UNREADABLE = { status: 400, code: 'IMAGE_UNREADABLE', message: 'The image cannot be read.' }
/** A readable SVG outside the allowlist: the reason category lets the editor say what to do. */
const notSupported = (reason: string) => ({
  status: 400,
  code: 'SVG_NOT_SUPPORTED',
  message: `The SVG is not supported (${reason}).`,
  details: [reason],
})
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
      const { code, details } = err as { code?: string; details?: string[] }
      const status = (err as { getStatus?: () => number }).getStatus?.()
      return { status, code, message: (err as Error).message, ...(details ? { details } : {}) }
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

    it('answers 304 without a body to a revalidation with the current ETag, 200 to a stale one', async () => {
      const { headers } = await getFile('jih', LOGO_ID).expect(200)
      const etag = String(headers.etag)
      const fresh = await getFile('jih', LOGO_ID).set('If-None-Match', etag).expect(304)
      expect((fresh.body as Buffer).length).toBe(0)
      expect(fresh.headers).toMatchObject({ etag, 'cache-control': FILE_HEADERS['cache-control'] })
      await getFile('jih', LOGO_ID)
        .set('If-None-Match', `W/"${'0'.repeat(64)}", "stale"`)
        .expect(200)
      await getFile('jih', LOGO_ID).set('If-None-Match', `"stale", ${etag}`).expect(304)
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

    it('rasterises an SVG with a script, onload handlers and a filter attribute: served as a PNG, all dropped', async () => {
      const stored = await storeLogo(
        svg(
          `${SQUARE}<script>alert(1)</script><rect onload="alert(2)" filter="drop-shadow(0 0 9px red)" width="8" height="8"/>`,
          ' onload="alert(3)"',
        ),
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

    it('keeps same-document references, gradients, clip paths, masks, CSS classes and editor metadata', async () => {
      const stored = await storeLogo(
        svg(
          `<metadata><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"/></metadata>` +
            `<sodipodi:namedview xmlns:sodipodi="http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd"/>` +
            `<defs><style><![CDATA[.a{fill:url(#g);stroke:rgb(20,32,43)}]]></style>` +
            `<linearGradient id="g"><stop offset="0" stop-color="#F2C14E"/></linearGradient>` +
            `<clipPath id="c"><circle cx="32" cy="32" r="30"/></clipPath>` +
            `<mask id="m"><rect width="64" height="64" fill="#FFFFFF"/></mask>` +
            `<symbol id="s"><path d="M0 0h8v8z"/></symbol></defs>` +
            `<g clip-path="url(#c)" mask="url('#m')"><rect class="a" width="64" height="64"/></g>` +
            `<use href="#s" transform="translate(4 4) scale(2)"/><use xlink:href="#s" x="40"/>`,
        ),
      )
      const body = await expectServedPng(stored)
      // The gradient's yellow fills the middle of the logo: the url(#g) class rule was applied.
      const { data } = await sharp(body).raw().toBuffer({ resolveWithObject: true })
      const centre = (512 * 1024 + 512) * 4
      expect([...data.subarray(centre, centre + 3)]).toEqual([0xf2, 0xc1, 0x4e])
    })

    it('rasterises an SVG whose declared size is far above the output size at 1024 px (density under 1)', async () => {
      const stored = await storeLogo(
        Buffer.from(
          '<svg xmlns="http://www.w3.org/2000/svg" width="100000" height="50000" viewBox="0 0 2 1">' +
            '<rect width="2" height="1" fill="#0F7C6E"/></svg>',
        ),
      )
      expect({ width: stored.width, height: stored.height }).toEqual({ width: 1024, height: 512 })
      await expectServedPng(stored)
    })

    it('Review finding 1: refuses an SVG embedding a 100-megapixel PNG without decoding it (SVG_NOT_SUPPORTED)', async () => {
      const bomb = await sharp({ create: { width: 10_000, height: 10_000, channels: 3, background: '#000000' } })
        .png({ compressionLevel: 9 })
        .toBuffer()
      const bytes = svg(`<image width="64" height="64" href="data:image/png;base64,${bomb.toString('base64')}"/>`)
      expect(bytes.length).toBeLessThan(2 * 1024 * 1024)
      const before = process.memoryUsage().rss
      expect(await refusalOf(storeLogo(bytes))).toEqual(notSupported('image'))
      expect(process.memoryUsage().rss - before).toBeLessThan(64 * 1024 * 1024)
    })

    const FILTER_HEAVY =
      '<defs><filter id="f"><feTurbulence baseFrequency="0.9" numOctaves="10"/><feGaussianBlur stdDeviation="40"/>' +
      `</filter></defs>${'<rect width="64" height="64" filter="url(#f)"/>'.repeat(50)}`
    const elements = (count: number) => '<rect width="1" height="1"/>'.repeat(count)
    const nested = (depth: number) => `${'<g>'.repeat(depth)}${SQUARE}${'</g>'.repeat(depth)}`
    const svgElement = svg(SQUARE).toString().split('\n')[1] ?? ''

    it('refuses an SVG with a DOCTYPE (it declares entities): SVG_NOT_SUPPORTED external_reference', async () => {
      const text = `<?xml version="1.0"?>\n<!DOCTYPE svg [<!ENTITY lol "lol">]>\n${svgElement}`
      expect(await refusalOf(storeLogo(Buffer.from(text)))).toEqual(notSupported('external_reference'))
    })

    it.each([
      ['an entity declaration', `<!ENTITY xxe SYSTEM "file:///etc/passwd">\n${svgElement}`],
      ['an undefined entity', svg(`${SQUARE}<rect width="&w;" height="8"/>`).toString()],
      ['malformed XML', svg('<rect width="8" height="8">').toString()],
      ['no SVG namespace', '<svg width="64" height="64"><rect width="64" height="64"/></svg>'],
    ])('refuses an SVG with %s: IMAGE_UNREADABLE', async (_case, text) => {
      expect(await refusalOf(storeLogo(Buffer.from(text)))).toEqual(UNREADABLE)
    })

    it('refuses an SVG that is not UTF-8: IMAGE_UNREADABLE', async () => {
      const bytes = Buffer.concat([
        svg('<rect width="8" height="8" id="'),
        Buffer.from([0xff, 0xfe]),
        Buffer.from('"/>'),
      ])
      expect(await refusalOf(storeLogo(bytes))).toEqual(UNREADABLE)
    })

    it.each([
      ['filter primitives (review finding 2)', FILTER_HEAVY, 'filter'],
      ['an feImage', '<filter id="f"><feImage href="#x"/></filter>', 'filter'],
      ['a CSS blur() filter', '<rect width="8" height="8" style="filter: blur(30px)"/>', 'unsupported_content'],
      ['an embedded raster', '<image width="8" height="8" href="data:image/png;base64,iVBORw0KGgo="/>', 'image'],
      ['an external image href', '<image href="https://evil.example/x.png" width="8" height="8"/>', 'image'],
      [
        'a foreignObject',
        '<foreignObject width="8" height="8"><div xmlns="http://www.w3.org/1999/xhtml"/></foreignObject>',
        'image',
      ],
      ['text (convert it to outlines)', '<text x="0" y="20">Jih</text>', 'text'],
      [
        'a pattern',
        '<pattern id="p" width="1" height="1"><rect width="1" height="1"/></pattern>',
        'unsupported_content',
      ],
      ['a marker', '<marker id="k"><rect width="1" height="1"/></marker>', 'unsupported_content'],
      ['an animation', '<rect width="8" height="8"><animate attributeName="x" to="9"/></rect>', 'unsupported_content'],
      ['a link', '<a href="#x"><rect width="8" height="8"/></a>', 'unsupported_content'],
      ['a file reference', '<use xlink:href="file:///etc/passwd#x"/>', 'external_reference'],
      ['an external gradient', '<linearGradient id="g" href="https://evil.example/x.svg#g"/>', 'external_reference'],
      [
        'an XInclude',
        '<xi:include xmlns:xi="http://www.w3.org/2001/XInclude" href="https://evil.example/x.svg"/>',
        'external_reference',
      ],
      [
        'a CSS url()',
        '<rect width="8" height="8" style="fill: url(https://evil.example/x.svg#p)"/>',
        'external_reference',
      ],
      [
        'a presentation attribute url()',
        '<rect width="8" height="8" fill="url(https://evil.example/x.svg#p)"/>',
        'external_reference',
      ],
      ['a CSS @import', '<style>@import "https://evil.example/x.css";</style>', 'external_reference'],
      ['a CSS-escaped @import', '<style>@\\69mport "https://evil.example/x.css";</style>', 'external_reference'],
      [
        'an entity-encoded @import',
        '<style>@&#105;mport url(https://evil.example/x.css);</style>',
        'external_reference',
      ],
      [
        'an entity-encoded url()',
        '<style>rect{fill:ur&#108;(file:///C:/Windows/win.ini#x)}</style>',
        'external_reference',
      ],
      ['an entity-encoded href', '<use href="&#104;ttps://evil.example/x.svg#x"/>', 'external_reference'],
      ['a CSS var()', '<rect width="8" height="8" style="fill: var(--x)"/>', 'unsupported_content'],
      [
        'a <use> of a <use>',
        '<g id="a"><rect width="1" height="1"/></g><g id="b"><use href="#a"/></g><use href="#b"/>',
        'too_complex',
      ],
      ['51 <use> elements', `<rect id="r" width="1" height="1"/>${'<use href="#r"/>'.repeat(51)}`, 'too_complex'],
      ['5,001 elements', elements(4_999), 'too_complex'],
      ['33 levels of nesting', nested(31), 'too_complex'],
    ])('refuses an SVG with %s: SVG_NOT_SUPPORTED', async (_case, body, reason) => {
      expect(await refusalOf(storeLogo(svg(`${SQUARE}${body}`)))).toEqual(notSupported(reason))
    })

    it('accepts the bounds themselves: 50 <use> elements, 5,000 elements, 32 levels', async () => {
      await expectServedPng(await storeLogo(svg(`<rect id="r" width="1" height="1"/>${'<use href="#r"/>'.repeat(50)}`)))
      await expectServedPng(await storeLogo(svg(elements(4_999))))
      await expectServedPng(await storeLogo(svg(nested(30))))
    })

    it('refuses UTF-16 markup that smuggles an ASCII "<svg" past the sniffer (DTD inside): IMAGE_UNREADABLE', async () => {
      const head =
        '<?xml version="1.0" encoding="UTF-16"?><!DOCTYPE svg [<!ENTITY a "aaaa">]>' +
        '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><desc>&a;</desc><!--'
      const bytes = Buffer.concat([
        Buffer.from(head, 'utf16le'),
        Buffer.from('<svg> ', 'latin1'),
        Buffer.from('--><rect width="64" height="64"/></svg>', 'utf16le'),
      ])
      expect(await refusalOf(storeLogo(bytes))).toEqual(UNREADABLE)
    })

    it('Review finding 3: no hostile SVG makes a single request, entity-encoded or not', async () => {
      const hits: string[] = []
      const server = createServer((req, res) => {
        hits.push(req.url ?? '')
        res.end('<svg xmlns="http://www.w3.org/2000/svg"><linearGradient id="g"/></svg>')
      })
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
      const origin = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`
      try {
        for (const [body, reason] of [
          [`<style>rect{fill:ur&#108;(${origin}/style-url.svg#g)}</style>`, 'external_reference'],
          [`<style>@&#105;mport "${origin}/import.css";</style>`, 'external_reference'],
          [`<rect width="64" height="64" style="fill:ur&#108;(${origin}/attr-url.svg#g)"/>`, 'external_reference'],
          [`<rect width="64" height="64" fill="&#117;rl(${origin}/fill-url.svg#g)"/>`, 'external_reference'],
          [`<use href="&#104;${origin.slice(1)}/use.svg#g"/>`, 'external_reference'],
          [`<image width="8" height="8" href="${origin}/image.png"/>`, 'image'],
        ] as const) {
          expect(await refusalOf(storeLogo(svg(`${SQUARE}${body}`)))).toEqual(notSupported(reason))
        }
        // A stylesheet processing instruction is dropped with the rest of the original markup: rendered, never fetched.
        const pi = Buffer.from(`<?xml-stylesheet type="text/css" href="${origin}/pi.css"?>\n${svgElement}`)
        await expectServedPng(await storeLogo(pi))
      } finally {
        server.close()
      }
      expect(hits).toEqual([])
    })

    it('Review finding 2: kills a slow render of an allowed SVG after 5 s (IMAGE_UNREADABLE), then renders again', async () => {
      const masked =
        '<defs><mask id="m"><rect width="64" height="64" fill="#FFFFFF" opacity="0.5"/></mask></defs>' +
        '<rect width="64" height="64" fill="#0F7C6E" mask="url(#m)" opacity="0.99"/>'.repeat(4_900)
      const started = Date.now()
      expect(await refusalOf(storeLogo(svg(masked)))).toEqual(UNREADABLE)
      const elapsed = Date.now() - started
      expect(elapsed).toBeGreaterThanOrEqual(5_000)
      expect(elapsed).toBeLessThan(10_000)
      await expectServedPng(await storeLogo(svg(SQUARE)))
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

    it('Review finding 9: inside a request resolved to jih, refuses to store or open a file of another centre', async () => {
      const cls = app.get(ClsService)
      const resolvedJih: ResolvedCentre = {
        id: CENTRE_IDS.jih,
        slug: 'jih',
        timezone: 'Europe/Prague',
        currency: 'CZK',
        status: 'active',
        kind: 'standard',
        trialExpiresAt: null,
        webHost: 'jih.bookthesport.test',
        modules: ALL_MODULES_ON,
      }
      const asJihRequest = <T>(fn: () => Promise<T>) =>
        cls.run(() => {
          app.get(CentreContextStore).set(resolvedJih)
          return fn()
        })
      const message = 'The document centre is not the resolved centre.'
      await expect(
        asJihRequest(() =>
          documents.storeImage({ centreId: CENTRE_IDS.sever, kind: 'centre_logo', bytes: svg(SQUARE) }),
        ),
      ).rejects.toThrow(message)
      await expect(asJihRequest(() => documents.openPublic(CENTRE_IDS.sever, LOGO_ID))).rejects.toThrow(message)
      const stored = await asJihRequest(() => storeLogo(svg(SQUARE)))
      await expectServedPng(stored)
    })

    // POSIX modes only: Windows has no group/other permission bits.
    const posixIt = process.platform === 'win32' ? it.skip : it
    posixIt('stores files 0640 in directories 0750, with no temporary file left', async () => {
      const stored = await storeLogo(svg(SQUARE))
      const centreDir = join(process.env.DOCUMENT_STORE_DIR ?? '', CENTRE_IDS.jih)
      expect(statSync(centreDir).mode & 0o777).toBe(0o750)
      expect(statSync(join(centreDir, `${stored.documentId}.png`)).mode & 0o777).toBe(0o640)
      expect(readdirSync(centreDir).filter((name) => name.endsWith('.tmp'))).toEqual([])
    })
  })
})
