import { delay, http, HttpResponse } from 'msw'

import { jihCentre } from 'src/test/fixtures/centre-context'

import type {
  ColourCheckDto,
  ErrorCode,
  LookCheckDto,
  LookColoursDto,
  SiteAdminDto,
  SiteLookDto,
  UpdateSiteLookDto,
  UploadedImageDto,
} from 'src/api/model'

const SITE_URL = 'http://localhost/api/site'
const CHECK_URL = `${SITE_URL}/look/check`
const LOOK_URL = `${SITE_URL}/look`
const LOGO_URL = `${SITE_URL}/logo-uploads`

const isAuthorized = (request: Request) => request.headers.get('Authorization') === 'Bearer test-access-token'
const unauthorized = () => new HttpResponse(null, { status: 401 })
const failure = (statusCode: number, code: ErrorCode, details?: string[]) =>
  HttpResponse.json({ statusCode, code, message: code, details }, { status: statusCode })

const jihPalette = jihCentre.look?.palette ?? null

// Each readable accent gets its own palette (accent and its dark fill), so the preview shows which one it uses.
const paletteFor = (accent: ColourCheckDto) =>
  jihPalette && {
    light: { ...jihPalette.light, accent: accent.value },
    dark: { ...jihPalette.dark, accent: accent.darkValue ?? accent.value },
  }

const readable = (value: string, darkValue: string | null, contrast: number): ColourCheckDto => ({
  value,
  readable: true,
  onColour: '#FFFFFF',
  contrastWithWhite: contrast,
  contrastWithInk: 3.1,
  darkValue,
  suggestion: null,
})

// The api's answers for the seed and the mockup's colours (design §2: #D9534F is rejected, #DD5652 passes).
const checks: Record<string, ColourCheckDto> = {
  '#0F7C6E': readable('#0F7C6E', '#35B3A1', 5.22),
  '#F2C14E': { ...readable('#F2C14E', null, 1.84), onColour: '#221A08', contrastWithInk: 10.71 },
  '#DD5652': readable('#DD5652', '#F08A82', 4.56),
  '#D9534F': {
    value: '#D9534F',
    readable: false,
    onColour: '#2A0B0A',
    contrastWithWhite: 3.96,
    contrastWithInk: 4.37,
    darkValue: null,
    suggestion: { value: '#DD5652', contrast: 4.56 },
  },
}

const lookCheck = ({ accent, secondary }: LookColoursDto): LookCheckDto => {
  const accentCheck = checks[accent] ?? readable(accent, accent, 5)
  const secondaryCheck = checks[secondary] ?? readable(secondary, null, 5)
  return {
    accent: accentCheck,
    secondary: secondaryCheck,
    palette: accentCheck.readable && secondaryCheck.readable ? paletteFor(accentCheck) : null,
  }
}

export const jihLook: SiteLookDto = {
  accent: '#0F7C6E',
  secondary: '#F2C14E',
  fontPair: 'manrope',
  logoDocumentId: 'd0c00000-0000-4000-8000-000000000001',
  logo: jihCentre.look?.logo ?? null,
  check: lookCheck({ accent: '#0F7C6E', secondary: '#F2C14E' }),
}

const site = (look: SiteLookDto): SiteAdminDto => ({
  look,
  details: {} as SiteAdminDto['details'],
  photos: [],
})

/** GET /site answers the admin view of the centre site with `look`. */
export const siteHandler = (look: () => SiteLookDto = () => jihLook) =>
  http.get(SITE_URL, ({ request }) => (isAuthorized(request) ? HttpResponse.json(site(look())) : unauthorized()))

/** POST /site/look/check answers the contrast verdict of the posted colours, after `delays[accent]` ms if set. */
export const lookCheckHandler = (
  onBody: (body: LookColoursDto) => void = () => undefined,
  delays: Record<string, number> = {},
) =>
  http.post(CHECK_URL, async ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    const body = (await request.json()) as LookColoursDto
    onBody(body)
    await delay(delays[body.accent] ?? 0)
    return HttpResponse.json(lookCheck(body))
  })

/** POST /site/look/check fails while `fails()` says so, then answers like lookCheckHandler. */
export const lookCheckFailsThenHandler = (fails: () => boolean) =>
  http.post(CHECK_URL, async ({ request }) => {
    if (fails()) return failure(500, 'INTERNAL')
    return HttpResponse.json(lookCheck((await request.json()) as LookColoursDto))
  })

/** PUT /site/look hands the body to `onBody` and answers the published look, after `wait` ms. */
export const publishLookHandler = (onBody: (body: UpdateSiteLookDto) => void, wait = 0) =>
  http.put(LOOK_URL, async ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    const body = (await request.json()) as UpdateSiteLookDto
    onBody(body)
    await delay(wait)
    return HttpResponse.json<SiteLookDto>({
      accent: body.accent,
      secondary: body.secondary,
      fontPair: body.fontPair,
      logoDocumentId: body.logoDocumentId,
      logo: jihLook.logo,
      check: lookCheck(body),
    })
  })

export const uploadedLogo: UploadedImageDto = {
  documentId: 'd0c00000-0000-4000-8000-000000000099',
  url: '/api/files/d0c00000-0000-4000-8000-000000000099',
  width: 800,
  height: 400,
}

/** POST /site/logo-uploads answers the stored image, after `wait` ms. */
export const logoUploadHandler = (wait = 0) =>
  http.post(LOGO_URL, async ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    await delay(wait)
    return HttpResponse.json(uploadedLogo, { status: 201 })
  })

export const publishLookFailsHandler = (code: ErrorCode) => http.put(LOOK_URL, () => failure(400, code))
export const logoUploadFailsHandler = (code: ErrorCode, details?: string[]) =>
  http.post(LOGO_URL, () => failure(400, code, details))
