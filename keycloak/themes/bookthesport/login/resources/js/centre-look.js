/* The centre's look on the Keycloak pages (centre-look design §6, ADR-0027). Static and dependency-free: it reads the
   centre origin from redirect_uri or, on later pages, from sessionStorage, fetches that origin's centre-context JSON,
   validates every value and applies it only as CSS custom properties, the data-bts-font-pair attribute, textContent
   and an <img> built through the DOM. Anything missing or invalid leaves the base design. Loaded synchronously in
   <head>, so it runs before the body is parsed.

   It also carries the visitor's light or dark choice from the app: bts_color_mode on the authorization URL, kept in
   sessionStorage for the later pages of the flow. Only the exact values below become the data-bts-color-mode attribute
   that tokens.css and bts.css select on; without one the pages follow prefers-color-scheme. */
;(() => {
  'use strict'

  const ORIGIN_KEY = 'bts-centre-origin'
  const LOOK_KEY_PREFIX = 'bts-centre-look:'
  const PENDING_CLASS = 'bts-look-pending'
  const SETTLING_CLASS = 'bts-look-settling'
  const PENDING_MAX_MS = 1500
  // The centre allow-list is bookthesport-web's registered redirect URIs, which Keycloak checks before it renders any
  // page of the authorization endpoint: an unregistered or duplicated redirect_uri gets error.ftl or no page at all.
  // Those URIs are exactly the centre hosts (base-domain subdomains and custom domains, ADR-0032), so the script keeps
  // no second copy of them. redirect_uri is read only where Keycloak validated it: the authorization endpoint (sign-in,
  // and sign-up via prompt=create), for the bookthesport-web client of the authentication session (data-bts-client,
  // rendered server-side), never on error.ftl / info.ftl. Later pages (login-actions/*) take the origin stored by such
  // a page in this tab; any other client clears it.
  const WEB_CLIENT = 'bookthesport-web'
  const VALIDATED_PATH = /\/protocol\/openid-connect\/auth$/
  const ERROR_PAGES = ['error']
  const UNTRUSTED_QUERY_PAGES = ['error', 'info']
  const FONT_PAIRS = ['manrope', 'outfit_inter', 'sora_source_sans_3', 'fraunces_inter']
  const SCHEMES = ['light', 'dark']
  const COLOR_MODE_PARAM = 'bts_color_mode'
  const COLOR_MODE_KEY = 'bts-color-mode'
  const COLOR_MODE_ATTRIBUTE = 'data-bts-color-mode'
  const PALETTE_FIELDS = ['accent', 'onAccent', 'accentTint', 'accentStrong', 'accentInk', 'secondary', 'onSecondary']
  const APPLIED_FIELDS = {
    accent: 'accent',
    onAccent: 'on-accent',
    accentTint: 'accent-tint',
    accentStrong: 'accent-strong',
    accentInk: 'accent-ink',
  }
  const HEX = /^#[0-9A-F]{6}$/
  const LOGO_URL = /^\/api\/files\/[0-9a-f-]{36}$/
  const LOGO_MAX_SIDE = 4096
  const LOGO_CLASSES = { sm: 'bts-logo-img', lg: 'bts-logo-lg-img' }
  const NAME_MAX_LENGTH = 120

  const root = document.documentElement

  const storageGet = (key) => {
    try {
      return window.sessionStorage.getItem(key)
    } catch {
      return null
    }
  }

  const storageSet = (key, value) => {
    try {
      if (value === null) window.sessionStorage.removeItem(key)
      else window.sessionStorage.setItem(key, value)
    } catch {
      /* storage unavailable (private mode, quota): the look is fetched again on the next page */
    }
  }

  const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value)

  const hasOwn = (value, key) => Object.prototype.hasOwnProperty.call(value, key)

  const centreOrigin = (value) => {
    if (typeof value !== 'string' || value === '') return null
    let url
    try {
      url = new URL(value)
    } catch {
      return null
    }
    const localHttp = url.protocol === 'http:' && /\.localhost$/.test(url.hostname)
    if (url.protocol !== 'https:' && !localHttp) return null
    return url.origin
  }

  const resolveOrigin = () => {
    const page = root.getAttribute('data-bts-page')
    if (page === null) return null
    // A page without an authentication session (some info pages) renders no client and keeps the stored origin.
    const client = root.getAttribute('data-bts-client') || ''
    if (ERROR_PAGES.indexOf(page) >= 0 || (client !== '' && client !== WEB_CLIENT)) {
      storageSet(ORIGIN_KEY, null)
      return null
    }
    const validated = client === WEB_CLIENT && VALIDATED_PATH.test(window.location.pathname)
    if (validated && UNTRUSTED_QUERY_PAGES.indexOf(page) < 0) {
      // A validated redirect_uri that is no centre origin (localhost dev ports) ends the previous centre's look too.
      const origin = centreOrigin(new URLSearchParams(window.location.search).get('redirect_uri'))
      storageSet(ORIGIN_KEY, origin)
      return origin
    }
    return centreOrigin(storageGet(ORIGIN_KEY))
  }

  // C0 and C1 controls, and the bidi marks, embeddings, overrides and isolates that could reorder the page's text.
  const isUnsafeCharCode = (code) =>
    code < 0x20 ||
    (code >= 0x7f && code <= 0x9f) ||
    code === 0x61c ||
    code === 0x200e ||
    code === 0x200f ||
    (code >= 0x202a && code <= 0x202e) ||
    (code >= 0x2066 && code <= 0x2069)

  const validName = (value) => {
    if (typeof value !== 'string') return null
    const name = value.trim()
    if (name === '' || name.length > NAME_MAX_LENGTH) return null
    for (let i = 0; i < name.length; i++) {
      if (isUnsafeCharCode(name.charCodeAt(i))) return null
    }
    return name
  }

  const validSide = (value) => typeof value === 'number' && value % 1 === 0 && value > 0 && value <= LOGO_MAX_SIDE

  const validLogo = (logo) => {
    if (logo === null) return { ok: true, value: null }
    if (!isObject(logo) || typeof logo.url !== 'string' || !LOGO_URL.test(logo.url)) return { ok: false }
    if (!validSide(logo.width) || !validSide(logo.height)) return { ok: false }
    return { ok: true, value: { url: logo.url, width: logo.width, height: logo.height } }
  }

  const validPalette = (palette) => {
    if (!isObject(palette)) return null
    const result = {}
    for (const schemeName of SCHEMES) {
      const scheme = palette[schemeName]
      if (!isObject(scheme)) return null
      const fields = {}
      for (const field of PALETTE_FIELDS) {
        const value = scheme[field]
        if (typeof value !== 'string' || !HEX.test(value)) return null
        fields[field] = value
      }
      result[schemeName] = fields
    }
    return result
  }

  const validLook = (look) => {
    if (look === null) return { ok: true, value: null }
    if (!isObject(look) || !hasOwn(look, 'logo')) return { ok: false }
    if (typeof look.fontPair !== 'string' || FONT_PAIRS.indexOf(look.fontPair) < 0) return { ok: false }
    const logo = validLogo(look.logo)
    const palette = validPalette(look.palette)
    if (!logo.ok || palette === null) return { ok: false }
    return { ok: true, value: { fontPair: look.fontPair, logo: logo.value, palette } }
  }

  // The centre-context JSON (or a cached copy of it), reduced to the values this script uses; null when anything is off.
  const validContext = (data) => {
    if (!isObject(data) || !hasOwn(data, 'look')) return null
    const name = validName(data.name)
    const look = validLook(data.look)
    if (name === null || !look.ok) return null
    return { name, look: look.value }
  }

  const readCache = (origin) => {
    const raw = storageGet(LOOK_KEY_PREFIX + origin)
    if (raw === null) return null
    try {
      return validContext(JSON.parse(raw))
    } catch {
      return null
    }
  }

  const initials = (name) =>
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((word) => word.charAt(0).toLocaleUpperCase())
      .join('')

  const applyRoot = (context) => {
    if (context.look === null) return
    for (const scheme of SCHEMES) {
      for (const field of Object.keys(APPLIED_FIELDS)) {
        root.style.setProperty(`--bts-brand-${scheme}-${APPLIED_FIELDS[field]}`, context.look.palette[scheme][field])
      }
    }
    root.setAttribute('data-bts-font-pair', context.look.fontPair)
  }

  // A logo that fails to load gives its place back to the mark, with the initials.
  const logoImage = (origin, logo, mark, size) => {
    const image = document.createElement('img')
    image.className = LOGO_CLASSES[size]
    image.setAttribute('width', String(logo.width))
    image.setAttribute('height', String(logo.height))
    image.setAttribute('alt', '')
    image.addEventListener('error', () => image.replaceWith(mark), { once: true })
    image.setAttribute('src', origin + logo.url)
    return image
  }

  const applyDom = (origin, context) => {
    for (const name of document.querySelectorAll('[data-bts-centre-name]')) name.textContent = context.name
    const logo = context.look === null ? null : context.look.logo
    for (const mark of document.querySelectorAll('[data-bts-centre-logo]')) {
      mark.textContent = initials(context.name)
      const size = mark.getAttribute('data-bts-centre-logo')
      if (logo !== null && hasOwn(LOGO_CLASSES, size)) mark.replaceWith(logoImage(origin, logo, mark, size))
    }
  }

  const whenDomReady = (callback) => {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', callback, { once: true })
    else callback()
  }

  let revealed = false
  let timer = null

  const nextFrame = (callback) => {
    if (typeof window.requestAnimationFrame === 'function') window.requestAnimationFrame(callback)
    else window.setTimeout(callback, 0)
  }

  // Transitions stay off (bts.css) until the styles with the centre's values have been computed and painted once;
  // otherwise the buttons and links would animate from the base design to the centre's colours after the reveal.
  const reveal = () => {
    if (revealed) return
    revealed = true
    if (timer !== null) window.clearTimeout(timer)
    root.classList.add(SETTLING_CLASS)
    root.classList.remove(PENDING_CLASS)
    if (document.body) void document.body.offsetWidth
    nextFrame(() => nextFrame(() => root.classList.remove(SETTLING_CLASS)))
  }

  // Layout starts the loads of the faces the page uses (hidden by visibility, still laid out); then wait for them.
  const revealAfterFonts = () => {
    const fonts = document.fonts
    if (!fonts || !fonts.ready || !document.body) {
      reveal()
      return
    }
    void document.body.offsetWidth
    fonts.ready.then(reveal, reveal)
  }

  // An already validated context is always applied, even after the cap revealed the page.
  const show = (origin, context) => {
    applyRoot(context)
    whenDomReady(() => {
      applyDom(origin, context)
      revealAfterFonts()
    })
  }

  const fetchContext = (origin, signal) => {
    if (typeof window.fetch !== 'function') return Promise.resolve({ ok: false })
    return window
      .fetch(`${origin}/api/centre-context`, {
        credentials: 'omit',
        redirect: 'error',
        headers: { Accept: 'application/json' },
        signal,
      })
      .then((response) => {
        const type = response.headers.get('Content-Type') || ''
        if (!response.ok || !/^application\/json(;|$)/i.test(type)) return { ok: true, context: null }
        return response.json().then(
          (data) => ({ ok: true, context: validContext(data) }),
          () => ({ ok: true, context: null }),
        )
      })
      .catch(() => ({ ok: false }))
  }

  const chosenMode = (value) => (SCHEMES.indexOf(value) >= 0 ? value : null)

  // The authorization endpoint starts a flow, so its query decides: "system" or a missing or unknown value ends an
  // earlier choice stored in this tab. Unlike the origin, the mode stays on error.ftl: no value here can do harm.
  const resolveColorMode = () => {
    if (root.getAttribute('data-bts-page') === null) return null
    const client = root.getAttribute('data-bts-client') || ''
    if (client !== '' && client !== WEB_CLIENT) {
      storageSet(COLOR_MODE_KEY, null)
      return null
    }
    if (!VALIDATED_PATH.test(window.location.pathname)) return chosenMode(storageGet(COLOR_MODE_KEY))
    const mode = chosenMode(new URLSearchParams(window.location.search).get(COLOR_MODE_PARAM))
    storageSet(COLOR_MODE_KEY, mode)
    return mode
  }

  const applyColorMode = () => {
    const mode = resolveColorMode()
    if (mode !== null) root.setAttribute(COLOR_MODE_ATTRIBUTE, mode)
  }

  const start = () => {
    const origin = resolveOrigin()
    if (origin === null) return
    const cacheKey = LOOK_KEY_PREFIX + origin
    const cached = readCache(origin)
    const controller = typeof window.AbortController === 'function' ? new window.AbortController() : null

    root.classList.add(PENDING_CLASS)
    timer = window.setTimeout(() => {
      if (controller !== null) controller.abort()
      reveal()
    }, PENDING_MAX_MS)
    if (cached !== null) show(origin, cached)

    fetchContext(origin, controller === null ? undefined : controller.signal).then((result) => {
      // A failed or aborted fetch keeps a cached look; an answer replaces it (null: not a usable centre-context).
      if (result.ok) storageSet(cacheKey, result.context === null ? null : JSON.stringify(result.context))
      if (cached !== null || revealed) return
      if (result.ok && result.context !== null) show(origin, result.context)
      else reveal()
    })
  }

  try {
    applyColorMode()
    start()
  } catch {
    reveal()
  }
})()
