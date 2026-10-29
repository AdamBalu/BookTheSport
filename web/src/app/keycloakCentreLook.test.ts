/// <reference lib="dom" />
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { type CentreContextDto, FontPair } from 'src/api/model'
import { initials } from 'src/utils/initials'

import { THEME_RESOURCES } from '../../scripts/keycloak-theme-assets.ts'

const SCRIPT = readFileSync(join(THEME_RESOURCES, 'js', 'centre-look.js'), 'utf8')
const ORIGIN = 'http://sever.localhost:5173'
const LOGIN_PATH = '/realms/bookthesport/protocol/openid-connect/auth'
const LOGO_URL = '/api/files/d0c00000-0000-4000-8000-000000000001'
const PENDING = 'bts-look-pending'

// The slots of template.ftl that centre-look.js fills.
const TEMPLATE_BODY = `
  <span class="bts-logo"><i data-bts-centre-logo="sm">BTS</i><span data-bts-centre-name>BookTheSport</span></span>
  <span class="bts-logo-lg" data-bts-centre-logo="lg">BTS</span>
  <h1 class="bts-title">Přihlášení</h1>
  <p class="bts-cap" data-bts-centre-name>BookTheSport</p>`

const palette = {
  accent: '#F5D547',
  onAccent: '#2B2100',
  accentTint: '#FEFBEE',
  accentStrong: '#5F5000',
  accentInk: '#867100',
  secondary: '#1D4ED8',
  onSecondary: '#FFFFFF',
}

const sever = (): CentreContextDto => ({
  id: 'a1b2c3d4-0000-4000-8000-000000000002',
  slug: 'sever',
  name: 'Sportcentrum Sever',
  status: 'active',
  currency: 'CZK',
  defaultLanguage: 'cs',
  timezone: 'Europe/Prague',
  look: {
    fontPair: 'outfit_inter',
    logo: null,
    palette: { light: { ...palette }, dark: { ...palette, accent: '#FAD400', accentInk: '#E8C500' } },
  },
})

type FetchCall = { url: string; init: RequestInit | undefined }
type Harness = {
  fetch: (url: string, init?: RequestInit) => Promise<Response>
  setTimeout: (callback: () => void, ms: number) => unknown
  clearTimeout: (id: never) => void
  errors: string[]
}

// Hands the script, which runs in jsdom's own window object, the stubbed fetch and this realm's (fakeable) timers,
// and reports its uncaught errors back.
const BRIDGE = [
  'var harness = document.btsHarness',
  'window.fetch = harness.fetch',
  'window.setTimeout = function (callback, ms) { return harness.setTimeout(callback, ms) }',
  'window.clearTimeout = function (id) { harness.clearTimeout(id) }',
  "window.addEventListener('error', function (event) { harness.errors.push(event.message) })",
].join(';')

const json = (body: unknown, contentType = 'application/json; charset=utf-8') =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': contentType } })

const root = () => document.documentElement
const brandVar = (scheme: 'light' | 'dark', token: string) =>
  root().style.getPropertyValue(`--bts-brand-${scheme}-${token}`)
const isPending = () => root().classList.contains(PENDING)
const names = () => Array.from(document.querySelectorAll('[data-bts-centre-name]'), (node) => node.textContent)

// Runs the theme script as Keycloak loads it: a classic <script> in this page.
const runScript = (respond: (url: string) => Promise<Response>) => {
  const calls: FetchCall[] = []
  const harness: Harness = {
    fetch: (url, init) => {
      calls.push({ url, init })
      return respond(url)
    },
    setTimeout: (callback, ms) => setTimeout(callback, ms),
    clearTimeout: (id) => {
      clearTimeout(id)
    },
    errors: [],
  }
  Object.assign(document, { btsHarness: harness })
  for (const source of [BRIDGE, SCRIPT]) {
    const script = document.createElement('script')
    script.textContent = source
    document.head.append(script)
  }
  return { calls, errors: harness.errors }
}

const openLogin = (search: string) => {
  window.history.replaceState(null, '', `${LOGIN_PATH}${search}`)
}

const withRedirect = (redirectUri: string) => `?client_id=web&redirect_uri=${encodeURIComponent(redirectUri)}`

const settled = () =>
  vi.waitFor(() => {
    expect(isPending()).toBe(false)
  })

const expectBaseDesign = (errors: string[]) => {
  expect(root().getAttribute('style')).toBeNull()
  expect(root().getAttribute('data-bts-font-pair')).toBeNull()
  expect(names()).toEqual(['BookTheSport', 'BookTheSport'])
  expect(document.querySelector('[data-bts-centre-logo="lg"]')?.textContent).toBe('BTS')
  expect(errors).toEqual([])
}

beforeEach(() => {
  document.head.replaceChildren()
  document.body.innerHTML = TEMPLATE_BODY
  root().removeAttribute('style')
  root().removeAttribute('class')
  root().removeAttribute('data-bts-font-pair')
  sessionStorage.clear()
})

describe('centre-look.js (Keycloak theme)', () => {
  it("applies the centre's palette, font pair, name and initials from the redirect_uri origin", async () => {
    openLogin(withRedirect(`${ORIGIN}/auth/callback?state=1`))

    const { calls, errors } = runScript(() => Promise.resolve(json(sever())))

    expect(isPending()).toBe(true)
    await settled()
    expect(calls).toHaveLength(1)
    expect(calls[0]?.url).toBe(`${ORIGIN}/api/centre-context`)
    expect(calls[0]?.init).toMatchObject({ credentials: 'omit', headers: { Accept: 'application/json' } })
    expect(brandVar('light', 'accent')).toBe('#F5D547')
    expect(brandVar('light', 'on-accent')).toBe('#2B2100')
    expect(brandVar('light', 'accent-tint')).toBe('#FEFBEE')
    expect(brandVar('light', 'accent-strong')).toBe('#5F5000')
    expect(brandVar('light', 'accent-ink')).toBe('#867100')
    expect(brandVar('dark', 'accent')).toBe('#FAD400')
    expect(brandVar('dark', 'accent-ink')).toBe('#E8C500')
    expect(root().getAttribute('data-bts-font-pair')).toBe('outfit_inter')
    expect(names()).toEqual(['Sportcentrum Sever', 'Sportcentrum Sever'])
    expect(document.querySelector('[data-bts-centre-logo="lg"]')?.textContent).toBe(initials('Sportcentrum Sever'))
    expect(sessionStorage.getItem('bts-centre-origin')).toBe(ORIGIN)
    expect(errors).toEqual([])
  })

  it.each(Object.values(FontPair))('accepts the font pair %s', async (fontPair) => {
    openLogin(withRedirect(ORIGIN))
    const context = sever()

    runScript(() => Promise.resolve(json({ ...context, look: { ...context.look, fontPair } })))

    await settled()
    expect(root().getAttribute('data-bts-font-pair')).toBe(fontPair)
  })

  it('shows the uploaded logo from the centre origin with its pixel size', async () => {
    openLogin(withRedirect(ORIGIN))
    const context = sever()

    runScript(() =>
      Promise.resolve(
        json({ ...context, look: { ...context.look, logo: { url: LOGO_URL, width: 640, height: 512 } } }),
      ),
    )

    await settled()
    const images = document.querySelectorAll('img')
    expect(images).toHaveLength(2)
    for (const image of images) {
      expect(image.getAttribute('src')).toBe(`${ORIGIN}${LOGO_URL}`)
      expect(image.getAttribute('width')).toBe('640')
      expect(image.getAttribute('height')).toBe('512')
      expect(image.getAttribute('alt')).toBe('')
    }
    expect(document.querySelector('.bts-logo-lg')).toBeNull()
  })

  it('sets a hostile centre name as text only', async () => {
    openLogin(withRedirect(ORIGIN))
    const name = '</script><img src=x onerror=alert(1)>'

    const { errors } = runScript(() => Promise.resolve(json({ ...sever(), name })))

    await settled()
    expect(names()).toEqual([name, name])
    expect(document.querySelectorAll('img')).toHaveLength(0)
    expect(errors).toEqual([])
  })

  it('takes the origin from sessionStorage on later pages and applies the cached look before the fetch answers', () => {
    sessionStorage.setItem('bts-centre-origin', ORIGIN)
    const context = sever()
    sessionStorage.setItem(`bts-centre-look:${ORIGIN}`, JSON.stringify({ name: context.name, look: context.look }))
    openLogin('?session_code=abc&execution=def')

    const { calls } = runScript(() => new Promise<Response>(() => undefined))

    expect(calls[0]?.url).toBe(`${ORIGIN}/api/centre-context`)
    expect(brandVar('light', 'accent')).toBe('#F5D547')
    expect(root().getAttribute('data-bts-font-pair')).toBe('outfit_inter')
    expect(names()).toEqual(['Sportcentrum Sever', 'Sportcentrum Sever'])
    expect(isPending()).toBe(false)
  })

  it('caches the validated look per origin for the next page', async () => {
    openLogin(withRedirect(ORIGIN))

    runScript(() => Promise.resolve(json(sever())))

    await settled()
    await vi.waitFor(() => {
      expect(sessionStorage.getItem(`bts-centre-look:${ORIGIN}`)).not.toBeNull()
    })
    const cached = JSON.parse(sessionStorage.getItem(`bts-centre-look:${ORIGIN}`) ?? 'null') as unknown
    expect(cached).toEqual({ name: 'Sportcentrum Sever', look: sever().look })
  })

  it('applies the name and initials on the base palette when the centre has no look', async () => {
    openLogin(withRedirect(ORIGIN))

    runScript(() => Promise.resolve(json({ ...sever(), look: null })))

    await settled()
    expect(root().getAttribute('style')).toBeNull()
    expect(root().getAttribute('data-bts-font-pair')).toBeNull()
    expect(names()).toEqual(['Sportcentrum Sever', 'Sportcentrum Sever'])
  })

  describe('falls back to the base design without errors (Review Focus 5)', () => {
    it('without a redirect_uri and nothing stored (a bookmarked login page)', () => {
      openLogin('?client_id=web')

      const { calls, errors } = runScript(() => Promise.resolve(json(sever())))

      expect(calls).toHaveLength(0)
      expect(isPending()).toBe(false)
      expectBaseDesign(errors)
    })

    it.each([
      ['a javascript: URI', 'javascript:alert(document.domain)'],
      ['a data: URI', 'data:text/html,<script>alert(1)</script>'],
      ['plain http on a public host', 'http://evil.example/cb'],
      ['http on a host that only contains .localhost', 'http://sever.localhost.evil.example/cb'],
      ['not a URL', '//sever.localhost:5173/cb'],
    ])('with %s as the redirect_uri', (_label, redirectUri) => {
      openLogin(withRedirect(redirectUri))

      const { calls, errors } = runScript(() => Promise.resolve(json(sever())))

      expect(calls).toHaveLength(0)
      expect(sessionStorage.getItem('bts-centre-origin')).toBeNull()
      expectBaseDesign(errors)
    })

    it('with a stored origin that is not a centre origin', () => {
      sessionStorage.setItem('bts-centre-origin', 'javascript:alert(1)')
      openLogin('')

      const { calls, errors } = runScript(() => Promise.resolve(json(sever())))

      expect(calls).toHaveLength(0)
      expectBaseDesign(errors)
    })

    it.each([
      ['an HTML answer', () => new Response('<script>alert(1)</script>', { headers: { 'Content-Type': 'text/html' } })],
      ['a script answer', () => new Response('window.x = 1', { headers: { 'Content-Type': 'text/javascript' } })],
      ['JSON that does not parse', () => new Response('{', { headers: { 'Content-Type': 'application/json' } })],
      ['a 404', () => new Response('null', { status: 404, headers: { 'Content-Type': 'application/json' } })],
      ['null (no centre)', () => json(null)],
    ])('with %s from centre-context', async (_label, answer) => {
      openLogin(withRedirect(ORIGIN))

      const { calls, errors } = runScript(() => Promise.resolve(answer()))

      await settled()
      expect(calls).toHaveLength(1)
      expectBaseDesign(errors)
    })

    it('when the fetch fails', async () => {
      openLogin(withRedirect(ORIGIN))

      const { errors } = runScript(() => Promise.reject(new TypeError('Failed to fetch')))

      await settled()
      expectBaseDesign(errors)
    })

    const look = sever().look
    const lightWith = (fields: Record<string, unknown>) => ({
      ...look,
      palette: { ...look?.palette, light: { ...look?.palette.light, ...fields } },
    })

    it.each([
      ['a lower-case hex', lightWith({ accent: '#f5d547' })],
      ['a CSS expression as a colour', lightWith({ accent: 'red; background: url(https://evil.example)' })],
      ['a short hex', lightWith({ accentInk: '#FFF' })],
      ['a missing palette field', lightWith({ onSecondary: undefined })],
      ['a missing dark scheme', { ...look, palette: { light: look?.palette.light } }],
      ['an unknown font pair', { ...look, fontPair: 'comic_sans' }],
      ['a logo on another host', { ...look, logo: { url: 'https://evil.example/x.png', width: 1, height: 1 } }],
      [
        'a logo path outside /api/files',
        { ...look, logo: { url: `/api/files/../me${'0'.repeat(30)}`, width: 1, height: 1 } },
      ],
      ['a logo without its size', { ...look, logo: { url: LOGO_URL } }],
      ['a logo with a fractional size', { ...look, logo: { url: LOGO_URL, width: 1.5, height: 2 } }],
      ['a look without its logo field', { fontPair: 'manrope', palette: look?.palette }],
      ['a look that is a string', 'manrope'],
    ])('with %s in the look', async (_label, invalidLook) => {
      openLogin(withRedirect(ORIGIN))

      const { errors } = runScript(() => Promise.resolve(json({ ...sever(), look: invalidLook })))

      await settled()
      expectBaseDesign(errors)
    })

    it.each([
      ['an empty name', ''],
      ['a name that is not a string', 42],
    ])('with %s', async (_label, name) => {
      openLogin(withRedirect(ORIGIN))

      const { errors } = runScript(() => Promise.resolve(json({ ...sever(), name })))

      await settled()
      expectBaseDesign(errors)
    })

    it('with a tampered cached look, and refetches', async () => {
      sessionStorage.setItem('bts-centre-origin', ORIGIN)
      sessionStorage.setItem(`bts-centre-look:${ORIGIN}`, '{"name":"X","look":{"fontPair":"x"}}')
      openLogin('')

      const { calls, errors } = runScript(() => Promise.resolve(json({ ...sever(), look: null, name: '' })))

      await settled()
      expect(calls).toHaveLength(1)
      expectBaseDesign(errors)
      expect(sessionStorage.getItem(`bts-centre-look:${ORIGIN}`)).toBeNull()
    })
  })

  it('shows the base design after 1500 ms when centre-context does not answer, and ignores a late answer', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      openLogin(withRedirect(ORIGIN))
      let answer: (response: Response) => void = () => undefined

      const { errors } = runScript(
        () =>
          new Promise<Response>((resolve) => {
            answer = resolve
          }),
      )

      vi.advanceTimersByTime(1499)
      expect(isPending()).toBe(true)
      vi.advanceTimersByTime(1)
      expect(isPending()).toBe(false)

      answer(json(sever()))
      await vi.waitFor(() => {
        expect(sessionStorage.getItem(`bts-centre-look:${ORIGIN}`)).not.toBeNull()
      })
      expectBaseDesign(errors)
    } finally {
      vi.useRealTimers()
    }
  })
})
