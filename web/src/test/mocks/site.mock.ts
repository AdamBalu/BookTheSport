import { http, HttpResponse } from 'msw'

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
    palette: accentCheck.readable && secondaryCheck.readable ? jihPalette : null,
  }
}

export const jihLook: SiteLookDto = {
  accent: '#0F7C6E',
  secondary: '#F2C14E',
  fontPair: 'manrope',
  logo: jihCentre.look?.logo ?? null,
  logoDocumentId: 'd0c00000-0000-4000-8000-000000000001',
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

/** POST /site/look/check answers the contrast verdict of the posted colours. */
export const lookCheckHandler = (onBody: (body: LookColoursDto) => void = () => undefined) =>
  http.post(CHECK_URL, async ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    const body = (await request.json()) as LookColoursDto
    onBody(body)
    return HttpResponse.json(lookCheck(body))
  })

/** PUT /site/look hands the body to `onBody` and answers the published look. */
export const publishLookHandler = (onBody: (body: UpdateSiteLookDto) => void) =>
  http.put(LOOK_URL, async ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    const body = (await request.json()) as UpdateSiteLookDto
    onBody(body)
    return HttpResponse.json<SiteLookDto>({
      accent: body.accent,
      secondary: body.secondary,
      fontPair: body.fontPair,
      logo: jihLook.logo,
      logoDocumentId: jihLook.logoDocumentId,
      check: lookCheck(body),
    })
  })

export const uploadedLogo: UploadedImageDto = {
  documentId: 'd0c00000-0000-4000-8000-000000000099',
  url: '/api/files/d0c00000-0000-4000-8000-000000000099',
  width: 800,
  height: 400,
}

/** POST /site/logo-uploads answers the stored image. */
export const logoUploadHandler = http.post(LOGO_URL, ({ request }) =>
  isAuthorized(request) ? HttpResponse.json(uploadedLogo, { status: 201 }) : unauthorized(),
)

export const publishLookFailsHandler = (code: ErrorCode) => http.put(LOOK_URL, () => failure(400, code))
export const logoUploadFailsHandler = (code: ErrorCode, details?: string[]) =>
  http.post(LOGO_URL, () => failure(400, code, details))
