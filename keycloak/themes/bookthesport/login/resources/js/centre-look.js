/* The centre's look on the Keycloak pages (centre-look design §6, ADR-0027). Static and dependency-free: it reads the
   centre origin from redirect_uri (Keycloak has validated it against the client) or from sessionStorage on later pages,
   fetches that origin's centre-context JSON, validates every value and applies it only as CSS custom properties, the
   data-bts-font-pair attribute, textContent and an <img> built through the DOM. Anything missing or invalid leaves the
   base design. Loaded synchronously in <head>, so it runs before the body is parsed. */
;(function () {
  'use strict'

  var ORIGIN_KEY = 'bts-centre-origin'
  var LOOK_KEY_PREFIX = 'bts-centre-look:'
  var PENDING_CLASS = 'bts-look-pending'
  var PENDING_MAX_MS = 1500
  var FONT_PAIRS = ['manrope', 'outfit_inter', 'sora_source_sans_3', 'fraunces_inter']
  var SCHEMES = ['light', 'dark']
  var PALETTE_FIELDS = ['accent', 'onAccent', 'accentTint', 'accentStrong', 'accentInk', 'secondary', 'onSecondary']
  var APPLIED_FIELDS = { accent: 'accent', onAccent: 'on-accent', accentTint: 'accent-tint', accentStrong: 'accent-strong', accentInk: 'accent-ink' }
  var HEX = /^#[0-9A-F]{6}$/
  var LOGO_URL = /^\/api\/files\/[0-9a-f-]{36}$/
  var LOGO_MAX_SIDE = 4096
  var LOGO_CLASSES = { sm: 'bts-logo-img', lg: 'bts-logo-lg-img' }

  var root = document.documentElement

  var storageGet = function (key) {
    try {
      return window.sessionStorage.getItem(key)
    } catch (_) {
      return null
    }
  }

  var storageSet = function (key, value) {
    try {
      if (value === null) window.sessionStorage.removeItem(key)
      else window.sessionStorage.setItem(key, value)
    } catch (_) {
      /* storage unavailable (private mode, quota): the look is fetched again on the next page */
    }
  }

  var isObject = function (value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
  }

  var hasOwn = function (value, key) {
    return Object.prototype.hasOwnProperty.call(value, key)
  }

  var centreOrigin = function (value) {
    if (typeof value !== 'string' || value === '') return null
    var url
    try {
      url = new URL(value)
    } catch (_) {
      return null
    }
    var localHttp = url.protocol === 'http:' && /\.localhost$/.test(url.hostname)
    if (url.protocol !== 'https:' && !localHttp) return null
    return url.origin
  }

  var resolveOrigin = function () {
    var fromQuery = new URLSearchParams(window.location.search).get('redirect_uri')
    var origin = centreOrigin(fromQuery)
    if (origin !== null) {
      storageSet(ORIGIN_KEY, origin)
      return origin
    }
    return centreOrigin(storageGet(ORIGIN_KEY))
  }

  var validSide = function (value) {
    return typeof value === 'number' && value % 1 === 0 && value > 0 && value <= LOGO_MAX_SIDE
  }

  var validLogo = function (logo) {
    if (logo === null) return { ok: true, value: null }
    if (!isObject(logo) || typeof logo.url !== 'string' || !LOGO_URL.test(logo.url)) return { ok: false }
    if (!validSide(logo.width) || !validSide(logo.height)) return { ok: false }
    return { ok: true, value: { url: logo.url, width: logo.width, height: logo.height } }
  }

  var validPalette = function (palette) {
    if (!isObject(palette)) return null
    var result = {}
    for (var s = 0; s < SCHEMES.length; s++) {
      var scheme = palette[SCHEMES[s]]
      if (!isObject(scheme)) return null
      var fields = {}
      for (var f = 0; f < PALETTE_FIELDS.length; f++) {
        var value = scheme[PALETTE_FIELDS[f]]
        if (typeof value !== 'string' || !HEX.test(value)) return null
        fields[PALETTE_FIELDS[f]] = value
      }
      result[SCHEMES[s]] = fields
    }
    return result
  }

  var validLook = function (look) {
    if (look === null) return { ok: true, value: null }
    if (!isObject(look) || !hasOwn(look, 'logo')) return { ok: false }
    if (typeof look.fontPair !== 'string' || FONT_PAIRS.indexOf(look.fontPair) < 0) return { ok: false }
    var logo = validLogo(look.logo)
    var palette = validPalette(look.palette)
    if (!logo.ok || palette === null) return { ok: false }
    return { ok: true, value: { fontPair: look.fontPair, logo: logo.value, palette: palette } }
  }

  // The centre-context JSON (or a cached copy of it), reduced to the values this script uses; null when anything is off.
  var validContext = function (data) {
    if (!isObject(data) || typeof data.name !== 'string' || data.name.trim() === '' || !hasOwn(data, 'look')) return null
    var look = validLook(data.look)
    if (!look.ok) return null
    return { name: data.name, look: look.value }
  }

  var readCache = function (origin) {
    var raw = storageGet(LOOK_KEY_PREFIX + origin)
    if (raw === null) return null
    try {
      return validContext(JSON.parse(raw))
    } catch (_) {
      return null
    }
  }

  var initials = function (name) {
    return name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map(function (word) {
        return word.charAt(0).toLocaleUpperCase()
      })
      .join('')
  }

  var applyRoot = function (context) {
    if (context.look === null) return
    for (var s = 0; s < SCHEMES.length; s++) {
      for (var field in APPLIED_FIELDS) {
        if (hasOwn(APPLIED_FIELDS, field)) {
          root.style.setProperty(
            '--bts-brand-' + SCHEMES[s] + '-' + APPLIED_FIELDS[field],
            context.look.palette[SCHEMES[s]][field],
          )
        }
      }
    }
    root.setAttribute('data-bts-font-pair', context.look.fontPair)
  }

  var logoImage = function (origin, logo, size) {
    var image = document.createElement('img')
    image.className = LOGO_CLASSES[size]
    image.setAttribute('src', origin + logo.url)
    image.setAttribute('width', String(logo.width))
    image.setAttribute('height', String(logo.height))
    image.setAttribute('alt', '')
    return image
  }

  var applyDom = function (origin, context) {
    var names = document.querySelectorAll('[data-bts-centre-name]')
    for (var n = 0; n < names.length; n++) names[n].textContent = context.name
    var logo = context.look === null ? null : context.look.logo
    var marks = document.querySelectorAll('[data-bts-centre-logo]')
    for (var m = 0; m < marks.length; m++) {
      var size = marks[m].getAttribute('data-bts-centre-logo')
      if (logo !== null && hasOwn(LOGO_CLASSES, size)) marks[m].replaceWith(logoImage(origin, logo, size))
      else marks[m].textContent = initials(context.name)
    }
  }

  var whenDomReady = function (callback) {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', callback, { once: true })
    else callback()
  }

  var revealed = false
  var timer = null

  var reveal = function () {
    if (revealed) return
    revealed = true
    if (timer !== null) window.clearTimeout(timer)
    root.classList.remove(PENDING_CLASS)
  }

  // Layout starts the loads of the faces the page uses (hidden by visibility, still laid out); then wait for them.
  var revealAfterFonts = function () {
    var fonts = document.fonts
    if (!fonts || !fonts.ready || !document.body) return reveal()
    void document.body.offsetWidth
    fonts.ready.then(reveal, reveal)
  }

  var show = function (origin, context) {
    applyRoot(context)
    whenDomReady(function () {
      if (revealed) return
      applyDom(origin, context)
      revealAfterFonts()
    })
  }

  var fetchContext = function (origin) {
    if (typeof window.fetch !== 'function') return Promise.resolve({ ok: false })
    return window
      .fetch(origin + '/api/centre-context', {
        credentials: 'omit',
        redirect: 'error',
        headers: { Accept: 'application/json' },
      })
      .then(function (response) {
        var type = response.headers.get('Content-Type') || ''
        if (!response.ok || !/^application\/json(;|$)/i.test(type)) return { ok: true, context: null }
        return response.json().then(
          function (data) {
            return { ok: true, context: validContext(data) }
          },
          function () {
            return { ok: true, context: null }
          },
        )
      })
      .catch(function () {
        return { ok: false }
      })
  }

  var start = function () {
    var origin = resolveOrigin()
    if (origin === null) return
    var cacheKey = LOOK_KEY_PREFIX + origin
    var cached = readCache(origin)

    root.classList.add(PENDING_CLASS)
    timer = window.setTimeout(reveal, PENDING_MAX_MS)
    if (cached !== null) show(origin, cached)

    fetchContext(origin).then(function (result) {
      // A network failure keeps a cached look; an answer replaces it (null: not a usable centre-context).
      if (result.ok) storageSet(cacheKey, result.context === null ? null : JSON.stringify(result.context))
      if (cached !== null || revealed) return
      if (result.ok && result.context !== null) show(origin, result.context)
      else reveal()
    })
  }

  try {
    start()
  } catch (_) {
    reveal()
  }
})()
