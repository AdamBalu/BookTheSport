import { INestApplication } from '@nestjs/common'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import request from 'supertest'

import { CENTRE_IDS } from '../../prisma/seed/centres.seed'
import { seedIdentities } from '../../prisma/seed/identities.seed'
import { seedSite, SITE_DOCUMENT_IDS } from '../../prisma/seed/site.seed'
import { StaffRoleEnum } from '../../src/auth/authorization/staff-role.enum'
import { DocumentService } from '../../src/documents/document.service'
import { SVG_REFUSAL_REASONS } from '../../src/documents/svg-sanitiser'
import { FILES_TAG } from '../../src/files/config'
import { createBffDocument } from '../../src/openapi'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { LOGO_UPLOADS_PATH, LOOK_CHECK_PATH, LOOK_PATH, SITE_TAG } from '../../src/site/config'
import { BASE_DESIGN } from '../../src/site/look/base-design'
import { contrastRatio } from '../../src/site/look/colour'
import { createTestApp } from '../create-app'
import { accountIdOf, getAuthHeader } from '../utils/auth.utils'
import { centreUrl, inCentre, seedTestCentres } from '../utils/centre.utils'
import { BASE_ACCENT_PALETTE } from '../utils/look.fixtures'
import { expectStaffProtected } from '../utils/security.utils'

const CHECK = `/${SITE_TAG}/${LOOK_CHECK_PATH}`
const LOOK = `/${SITE_TAG}/${LOOK_PATH}`
const UPLOADS = `/${SITE_TAG}/${LOGO_UPLOADS_PATH}`
const jih = (path: string) => centreUrl('jih', path)
const LOGO_ID = SITE_DOCUMENT_IDS.jihLogo
const AA = 4.5
const DESIGN_LANGUAGE = join(__dirname, '..', '..', '..', 'docs', 'design-language.md')

const SEED_LOOK = { accent: '#0F7C6E', secondary: '#F2C14E', fontPair: 'manrope', logoDocumentId: LOGO_ID }
const JIH_LOGO = { url: `/api/${FILES_TAG}/${LOGO_ID}`, width: 1024, height: 1024 }

const BASE_PALETTE = BASE_ACCENT_PALETTE
const BASE_CHECK = {
  accent: {
    value: '#0F7C6E',
    readable: true,
    onColour: '#FFFFFF',
    contrastWithWhite: 5.08,
    contrastWithInk: 3.35,
    darkValue: '#35B3A1',
    suggestion: null,
  },
  secondary: {
    value: '#F2C14E',
    readable: true,
    onColour: '#221A08',
    contrastWithWhite: 1.67,
    contrastWithInk: 10.26,
    darkValue: null,
    suggestion: null,
  },
  palette: BASE_PALETTE,
}
/** The mockup's rejection example (design §2). */
const UNREADABLE_RED = {
  value: '#D9534F',
  readable: false,
  onColour: '#291513',
  contrastWithWhite: 3.96,
  contrastWithInk: 4.37,
  darkValue: null,
  suggestion: { value: '#DD5652', contrast: 4.56 },
}

const svgLogo = (extra = '') =>
  Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64">` +
      `<rect width="64" height="64" fill="#1D4ED8"/>${extra}</svg>`,
  )

describe('SiteLookController', () => {
  let app: INestApplication
  let db: ExtendedPrismaClient
  let adminAccountId: string

  beforeAll(async () => {
    app = await createTestApp()
    db = await seedTestCentres(app)
    await seedIdentities(db)
    await seedSite(db)
    adminAccountId = await accountIdOf(db, 'test-centre-admin')
  })

  afterAll(async () => {
    await app.close()
  })

  const api = () => request(app.getHttpServer())
  const admin = () => getAuthHeader('test-centre-admin')

  const site = () =>
    inCentre(db, CENTRE_IDS.jih, (tx) =>
      tx.centreSite.findUniqueOrThrow({
        where: { centreId: CENTRE_IDS.jih },
        select: { accentColor: true, secondaryColor: true, fontPairKey: true, logoDocumentId: true, updatedBy: true },
      }),
    )
  const auditEntries = () =>
    inCentre(db, CENTRE_IDS.jih, (tx) =>
      tx.auditLogEntry.findMany({
        orderBy: { id: 'asc' },
        select: { actorAccountId: true, actorKind: true, entityType: true, oldValues: true, newValues: true },
      }),
    )
  const resetAudit = () => inCentre(db, CENTRE_IDS.jih, (tx) => tx.auditLogEntry.deleteMany())

  describe('[POST] /site/look/check', () => {
    const check = (body: object) => api().post(jih(CHECK)).set(admin()).send(body)

    it('is a centre_admin route', async () => {
      await expectStaffProtected(app, 'post', jih(CHECK), { minRole: StaffRoleEnum.CENTRE_ADMIN })
      const sever = await api().post(jih(CHECK)).set(getAuthHeader('test-sever-admin')).send(SEED_LOOK)
      expect({ status: sever.status, code: sever.body.code }).toEqual({ status: 404, code: 'NOT_FOUND' })
    })

    it('returns the base tokens verbatim for the base accent, light and dark', async () => {
      const res = await check({ accent: '#0F7C6E', secondary: '#F2C14E' }).expect(200)
      expect(res.body).toEqual(BASE_CHECK)
    })

    it('accepts either case and answers upper case', async () => {
      const res = await check({ accent: '#0f7c6e', secondary: '#f2c14e' }).expect(200)
      expect(res.body).toEqual(BASE_CHECK)
    })

    it('reads a light yellow with dark ink, and derives an olive ink for marks (#F5D547)', async () => {
      const res = await check({ accent: '#F5D547', secondary: '#1D4ED8' }).expect(200)
      expect(res.body.accent).toEqual({
        value: '#F5D547',
        readable: true,
        onColour: '#201B08',
        contrastWithWhite: 1.44,
        contrastWithInk: 11.86,
        darkValue: '#FAD400',
        suggestion: null,
      })
      expect(res.body.palette.light).toEqual({
        accent: '#F5D547',
        onAccent: '#201B08',
        accentTint: '#FEFCF2',
        accentStrong: '#887300',
        accentInk: '#867100',
        secondary: '#1D4ED8',
        onSecondary: '#FFFFFF',
      })
      // Dark: the yellow stays yellow, fill and strong text both capped below white (W1 runtime finding).
      expect(res.body.palette.dark).toEqual({
        accent: '#FAD400',
        onAccent: '#201B08',
        accentTint: '#404022',
        accentStrong: '#FFE477',
        accentInk: '#FAD400',
        secondary: '#1D4ED8',
        onSecondary: '#FFFFFF',
      })
    })

    it('gives a grey a neutral ink, never a tint from its noisy hue angle', async () => {
      const res = await check({ accent: '#A0A0A0', secondary: '#F2C14E' }).expect(200)
      const ink = String(res.body.accent.onColour)
      expect(ink.slice(1, 3)).toBe(ink.slice(3, 5))
      expect(ink.slice(3, 5)).toBe(ink.slice(5, 7))
    })

    it('accepts #FFFF66: dark ink reaches far over 4.5:1', async () => {
      const res = await check({ accent: '#FFFF66', secondary: '#1D4ED8' }).expect(200)
      expect(res.body.accent).toMatchObject({ readable: true, onColour: '#1C1C09', contrastWithInk: 16.19 })
      expect(res.body.palette).not.toBeNull()
    })

    it('rejects #D9534F with the nearest readable suggestion, which passes after hex rounding', async () => {
      const res = await check({ accent: '#D9534F', secondary: '#F2C14E' }).expect(200)
      expect(res.body).toEqual({ accent: UNREADABLE_RED, secondary: BASE_CHECK.secondary, palette: null })
      const suggested = await check({ accent: UNREADABLE_RED.suggestion.value, secondary: '#F2C14E' }).expect(200)
      expect(suggested.body.accent).toMatchObject({ value: '#DD5652', readable: true, contrastWithInk: 4.56 })
    })

    it.each(['#1D4ED8', '#F5D547', '#FFFF66', '#DD5652', '#6D28D9', '#B91C1C', '#808080', '#FFFFFF', '#000000'])(
      'derives a palette for %s whose ink, strong and on-accent all reach 4.5:1 in both schemes',
      async (accent) => {
        const res = await check({ accent, secondary: '#F2C14E' })
        if (!res.body.palette) {
          expect(res.body.accent.readable).toBe(false)
          return
        }
        for (const scheme of ['light', 'dark'] as const) {
          const palette = res.body.palette[scheme] as Record<string, string>
          const { canvas, surface } = BASE_DESIGN[scheme]
          const ratios = {
            inkOnCanvas: contrastRatio(palette.accentInk ?? '', canvas),
            inkOnSurface: contrastRatio(palette.accentInk ?? '', surface),
            strongOnTint: contrastRatio(palette.accentStrong ?? '', palette.accentTint ?? ''),
            onAccent: contrastRatio(palette.accent ?? '', palette.onAccent ?? ''),
            onSecondary: contrastRatio(palette.secondary ?? '', palette.onSecondary ?? ''),
          }
          for (const [rule, ratio] of Object.entries(ratios)) {
            expect({ scheme, rule, passes: ratio >= AA }).toEqual({ scheme, rule, passes: true })
          }
        }
      },
    )

    it.each([
      [
        {},
        [
          'accent must match /^#[0-9A-F]{6}$/ regular expression',
          'secondary must match /^#[0-9A-F]{6}$/ regular expression',
        ],
      ],
      [
        { accent: '#12345', secondary: 'red' },
        [
          'accent must match /^#[0-9A-F]{6}$/ regular expression',
          'secondary must match /^#[0-9A-F]{6}$/ regular expression',
        ],
      ],
      [
        { accent: '#0F7C6E', secondary: '#F2C14E', tertiary: '#000000', palette: {} },
        ['property tertiary should not exist', 'property palette should not exist'],
      ],
    ])('answers 400 for %j', async (body, details) => {
      const res = await check(body).expect(400)
      expect(res.body).toEqual({
        statusCode: 400,
        code: 'VALIDATION_FAILED',
        message: 'The request is invalid.',
        details,
      })
    })
  })

  describe('[PUT] /site/look', () => {
    const publish = (body: object) => api().put(jih(LOOK)).set(admin()).send(body)

    beforeEach(resetAudit)
    // The seed restores the look: the colours (centres seed), the font pair and the logo (site seed).
    afterEach(async () => {
      await seedTestCentres(app)
      await seedSite(db)
    })

    it('is a centre_admin route', async () => {
      await expectStaffProtected(app, 'put', jih(LOOK), { minRole: StaffRoleEnum.CENTRE_ADMIN })
      const sever = await api().put(jih(LOOK)).set(getAuthHeader('test-sever-admin')).send(SEED_LOOK)
      expect({ status: sever.status, code: sever.body.code }).toEqual({ status: 404, code: 'NOT_FOUND' })
      expect(await site()).toMatchObject({ accentColor: '#0F7C6E', updatedBy: null })
    })

    it('rejects an unreadable colour and names the failing fields; nothing is written', async () => {
      const res = await publish({ ...SEED_LOOK, accent: '#D9534F' }).expect(400)
      expect(res.body).toEqual({
        statusCode: 400,
        code: 'BRAND_COLOUR_UNREADABLE',
        message: 'The colour is not readable with white or dark text.',
        details: ['accent'],
      })
      const both = await publish({ ...SEED_LOOK, accent: '#D9534F', secondary: '#808080' }).expect(400)
      expect(both.body.details).toEqual(['accent', 'secondary'])
      expect(await site()).toMatchObject({ accentColor: '#0F7C6E', updatedBy: null })
      expect(await auditEntries()).toEqual([])
    })

    it('publishes the suggestion: the look, its actor and one audit entry with the changed fields', async () => {
      const res = await publish({ ...SEED_LOOK, accent: '#dd5652', fontPair: 'outfit_inter' }).expect(200)
      const preview = await api().post(jih(CHECK)).set(admin()).send({ accent: '#DD5652', secondary: '#F2C14E' })
      expect(preview.body.accent).toEqual({
        value: '#DD5652',
        readable: true,
        onColour: '#291513',
        contrastWithWhite: 3.79,
        contrastWithInk: 4.56,
        darkValue: '#FF9F97',
        suggestion: null,
      })
      expect(res.body).toEqual({
        accent: '#DD5652',
        secondary: '#F2C14E',
        fontPair: 'outfit_inter',
        logoDocumentId: LOGO_ID,
        logo: JIH_LOGO,
        check: preview.body,
      })
      expect(await site()).toEqual({
        accentColor: '#DD5652',
        secondaryColor: '#F2C14E',
        fontPairKey: 'outfit_inter',
        logoDocumentId: LOGO_ID,
        updatedBy: adminAccountId,
      })
      expect(await auditEntries()).toEqual([
        {
          actorAccountId: adminAccountId,
          actorKind: 'staff',
          entityType: 'CentreSite',
          oldValues: { accentColor: '#0F7C6E', fontPairKey: 'manrope' },
          newValues: { accentColor: '#DD5652', fontPairKey: 'outfit_inter' },
        },
      ])
      const context = await api().get(jih('/centre-context')).expect(200)
      expect(context.body.look).toMatchObject({ fontPair: 'outfit_inter', palette: { light: { accent: '#DD5652' } } })
    })

    it('writes no audit entry when nothing changed', async () => {
      const res = await publish(SEED_LOOK).expect(200)
      expect(res.body).toEqual({ ...SEED_LOOK, logo: JIH_LOGO, check: BASE_CHECK })
      expect(await auditEntries()).toEqual([])
    })

    it('Review Focus 2: refuses a logo of another centre, a photo, or an unknown id (INVALID_LOGO)', async () => {
      const severLogo = await app.get(DocumentService).storeImage({
        centreId: CENTRE_IDS.sever,
        kind: 'centre_logo',
        bytes: svgLogo(),
      })
      for (const logoDocumentId of [
        severLogo.documentId,
        SITE_DOCUMENT_IDS.jihPhotos[0],
        '00000000-0000-4000-8000-00000000dead',
      ]) {
        const res = await publish({ ...SEED_LOOK, logoDocumentId }).expect(400)
        expect(res.body).toEqual({
          statusCode: 400,
          code: 'INVALID_LOGO',
          message: 'The logo must be an uploaded logo of this centre that has not been replaced.',
        })
      }
      expect(await site()).toMatchObject({ logoDocumentId: LOGO_ID })
    })

    it('Review Focus 2: a replaced logo is deleted with its file and can never be published again', async () => {
      const upload = await api().post(jih(UPLOADS)).set(admin()).attach('file', svgLogo(), 'logo.svg').expect(201)
      await publish({ ...SEED_LOOK, logoDocumentId: upload.body.documentId }).expect(200)
      expect(await site()).toMatchObject({ logoDocumentId: upload.body.documentId })
      await api()
        .get(jih(`/${FILES_TAG}/${LOGO_ID}`))
        .expect(404)
      const again = await publish({ ...SEED_LOOK, logoDocumentId: LOGO_ID }).expect(400)
      expect(again.body.code).toBe('INVALID_LOGO')
      expect(await auditEntries()).toEqual([
        expect.objectContaining({
          oldValues: { logoDocumentId: LOGO_ID },
          newValues: { logoDocumentId: upload.body.documentId },
        }),
      ])
    })

    const uploadLogo = async (): Promise<string> => {
      const res = await api().post(jih(UPLOADS)).set(admin()).attach('file', svgLogo(), 'logo.svg').expect(201)
      return String(res.body.documentId)
    }
    const logoDocumentIds = () =>
      inCentre(db, CENTRE_IDS.jih, (tx) =>
        tx.document.findMany({
          where: { centreId: CENTRE_IDS.jih, kind: 'centre_logo' },
          select: { id: true },
          orderBy: { id: 'asc' },
        }),
      )

    it('deletes every unpublished upload with the publish: only the live logo is left', async () => {
      const [first, second] = [await uploadLogo(), await uploadLogo()]
      await publish({ ...SEED_LOOK, logoDocumentId: first }).expect(200)
      expect(await logoDocumentIds()).toEqual([{ id: first }])
      await api()
        .get(jih(`/${FILES_TAG}/${second}`))
        .expect(404)
      const late = await publish({ ...SEED_LOOK, logoDocumentId: second }).expect(400)
      expect(late.body.code).toBe('INVALID_LOGO')
    })

    it('serialises concurrent publishes that replace the same logo: both succeed, nothing is orphaned', async () => {
      const [first, second] = [await uploadLogo(), await uploadLogo()]
      const results = await Promise.all([
        publish({ ...SEED_LOOK, logoDocumentId: first }),
        publish({ ...SEED_LOOK, logoDocumentId: first, fontPair: 'outfit_inter' }),
      ])
      expect(results.map((res) => res.status)).toEqual([200, 200])
      expect(await logoDocumentIds()).toEqual([{ id: first }])
      await api()
        .get(jih(`/${FILES_TAG}/${first}`))
        .expect(200)
      await api()
        .get(jih(`/${FILES_TAG}/${second}`))
        .expect(404)
      await api()
        .get(jih(`/${FILES_TAG}/${LOGO_ID}`))
        .expect(404)
    })

    it('removes the logo with null: the initials show again', async () => {
      const res = await publish({ ...SEED_LOOK, logoDocumentId: null }).expect(200)
      expect({ logoDocumentId: res.body.logoDocumentId, logo: res.body.logo }).toEqual({
        logoDocumentId: null,
        logo: null,
      })
      expect(await site()).toMatchObject({ logoDocumentId: null })
      await api()
        .get(jih(`/${FILES_TAG}/${LOGO_ID}`))
        .expect(404)
    })

    it.each([
      [{ ...SEED_LOOK, tertiary: '#000000' }, ['property tertiary should not exist']],
      [{ ...SEED_LOOK, palette: {} }, ['property palette should not exist']],
      [{ ...SEED_LOOK, termsVersion: 2 }, ['property termsVersion should not exist']],
      [
        { ...SEED_LOOK, fontPair: 'comic_sans' },
        ['fontPair must be one of the following values: manrope, outfit_inter, sora_source_sans_3, fraunces_inter'],
      ],
      [{ ...SEED_LOOK, logoDocumentId: 'logo.png' }, ['logoDocumentId must be a UUID']],
      [{ accent: '#0F7C6E', secondary: '#F2C14E', fontPair: 'manrope' }, ['logoDocumentId must be a UUID']],
    ])('answers 400 for %j', async (body, details) => {
      const res = await publish(body).expect(400)
      expect(res.body).toEqual({
        statusCode: 400,
        code: 'VALIDATION_FAILED',
        message: 'The request is invalid.',
        details,
      })
    })
  })

  describe('[POST] /site/logo-uploads', () => {
    const upload = (bytes: Buffer, name = 'logo.svg') =>
      api().post(jih(UPLOADS)).set(admin()).attach('file', bytes, name)

    it('is a centre_admin route', async () => {
      await expectStaffProtected(app, 'post', jih(UPLOADS), { minRole: StaffRoleEnum.CENTRE_ADMIN })
      const sever = await api()
        .post(jih(UPLOADS))
        .set(getAuthHeader('test-sever-admin'))
        .attach('file', svgLogo(), 'logo.svg')
      expect({ status: sever.status, code: sever.body.code }).toEqual({ status: 404, code: 'NOT_FOUND' })
    })

    it('stores a hostile SVG rasterised as a PNG, not live until published', async () => {
      const res = await upload(svgLogo('<script>alert(1)</script>')).expect(201)
      expect(res.body).toEqual({
        documentId: expect.any(String),
        url: `/api/${FILES_TAG}/${String(res.body.documentId)}`,
        width: 1024,
        height: 1024,
      })
      const file = await api()
        .get(jih(`/${FILES_TAG}/${String(res.body.documentId)}`))
        .expect(200)
      expect(file.headers).toMatchObject({
        'content-type': 'image/png',
        'content-security-policy': "default-src 'none'; sandbox",
      })
      expect(await site()).toMatchObject({ logoDocumentId: LOGO_ID })
    })

    it('refuses a text file renamed .png (FILE_TYPE_NOT_ALLOWED)', async () => {
      const res = await upload(Buffer.from('not an image'), 'logo.png').expect(400)
      expect(res.body).toEqual({
        statusCode: 400,
        code: 'FILE_TYPE_NOT_ALLOWED',
        message: 'This file type is not allowed.',
      })
    })

    it('refuses a file over 2 MB with 413 FILE_TOO_LARGE', async () => {
      const res = await upload(Buffer.alloc(2 * 1024 * 1024 + 1), 'logo.png').expect(413)
      expect(res.body).toEqual({ statusCode: 413, code: 'FILE_TOO_LARGE', message: 'The file is too large.' })
    })

    it('keeps at most 10 uploads waiting for a publish (LOGO_UPLOAD_LIMIT_REACHED); a publish frees them', async () => {
      try {
        await api().put(jih(LOOK)).set(admin()).send(SEED_LOOK).expect(200) // clears earlier uploads
        for (let n = 0; n < 10; n += 1) await upload(svgLogo()).expect(201)
        const over = await upload(svgLogo()).expect(400)
        expect(over.body).toEqual({
          statusCode: 400,
          code: 'LOGO_UPLOAD_LIMIT_REACHED',
          message: 'Too many logos are waiting to be published.',
        })
        await api().put(jih(LOOK)).set(admin()).send(SEED_LOOK).expect(200)
        await upload(svgLogo()).expect(201)
      } finally {
        await seedSite(db)
      }
    })

    it('answers 400 without a file', async () => {
      const res = await api().post(jih(UPLOADS)).set(admin()).expect(400)
      expect(res.body).toEqual({ statusCode: 400, code: 'VALIDATION_FAILED', message: 'A file is required.' })
    })
  })

  describe('OpenAPI contract', () => {
    it('publishes the SVG refusal reasons as the named enum SvgRefusalReason, from the sanitiser list', () => {
      const document = createBffDocument(app)
      expect(document.components?.schemas?.SvgRefusalReason).toEqual({
        type: 'string',
        enum: [...SVG_REFUSAL_REASONS],
      })
    })
  })

  describe('base design parity', () => {
    it('base-design.ts matches docs/design-language.md §7 (no silent drift)', () => {
      const markdown = readFileSync(DESIGN_LANGUAGE, 'utf8')
      const section = markdown.slice(markdown.indexOf('## 7. Machine-readable tokens'))
      const json = /```json\n([\s\S]*?)\n```/.exec(section.replace(/\r\n/g, '\n'))?.[1] ?? '{}'
      const tokens = JSON.parse(json) as { color: Record<'light' | 'dark', Record<string, string>> }
      for (const scheme of ['light', 'dark'] as const) {
        const { accentStrong: _mockupOnly, ...fromDoc } = BASE_DESIGN[scheme]
        const documented = Object.fromEntries(Object.keys(fromDoc).map((key) => [key, tokens.color[scheme][key]]))
        expect({ scheme, ...documented }).toEqual({ scheme, ...fromDoc })
      }
    })
  })
})
