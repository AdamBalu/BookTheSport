;(() => {
  const root = document.documentElement
  const strings = JSON.parse(document.getElementById('site-strings')?.textContent ?? '{}')

  const store = {
    get: (key) => {
      try {
        return localStorage.getItem(key)
      } catch {
        return null
      }
    },
    set: (key, value) => {
      try {
        localStorage.setItem(key, value)
      } catch {
        /* private mode: the choice lasts for this page only */
      }
    },
  }

  const isDark = () =>
    root.dataset.theme === 'dark' ||
    (root.dataset.theme !== 'light' && window.matchMedia('(prefers-color-scheme: dark)').matches)

  const still = window.matchMedia('(prefers-reduced-motion: reduce)')
  let themeTimer = 0

  // Everything below the hero settles in as the reader reaches it, a little at a time; without script, or with
  // reduced motion, it is simply there. Whole widgets (the story, the viewers) come in as one piece; elsewhere each
  // heading, paragraph, list item and picture comes in on its own, staggered within what arrives together.
  if ('IntersectionObserver' in window && !still.matches) {
    const whole = '.journey, .viewer, .looks'
    const picked = [
      ...document.querySelectorAll(
        `main > section:not(.hero, .trial) :is(${whole}, h2, h3, p, li, figure, .contact-box)`,
      ),
    ].filter((el) => !el.parentElement.closest(`${whole}, li, figure, p`))
    let batch = 0
    let batchFrame = 0
    const seen = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          // Passed over by a jump (an anchor link): shown at once, so nothing above the reader stays hidden.
          if (!entry.isIntersecting && entry.boundingClientRect.top > 0) return
          const el = entry.target
          el.style.setProperty('--d', `${Math.min(batch, 6) * 70}ms`)
          batch += 1
          batchFrame ||= requestAnimationFrame(() => {
            batch = 0
            batchFrame = 0
          })
          el.classList.add('is-in')
          seen.unobserve(el)
        })
      },
      // Late enough that the reader sees it happen: the part is well inside the screen when it starts.
      { rootMargin: '0px 0px -22% 0px', threshold: 0.12 },
    )
    // Each section moves in its own way: players from the left, reception grows into place, management from the
    // right, the rest rises or comes into focus.
    const styleOf = (el) => {
      const section = el.closest('main > section')
      if (!section) return 'rise'
      if (section.id === 'hraci' || section.id === 'players') return 'left'
      if (section.id === 'recepce' || section.id === 'reception') return 'grow'
      if (section.id === 'vedeni' || section.id === 'management') return 'right'
      if (section.classList.contains('contact')) return 'grow'
      if (section.classList.contains('band')) return 'rise'
      return 'focus'
    }
    picked.forEach((el) => {
      el.dataset.rv = styleOf(el)
      el.classList.add('reveal')
      seen.observe(el)
    })
  }

  const themeButton = document.querySelector('[data-theme-toggle]')
  const labelTheme = () => {
    if (!themeButton) return
    themeButton.setAttribute('aria-label', isDark() ? strings.toLight : strings.toDark)
  }
  themeButton?.addEventListener('click', () => {
    const next = isDark() ? 'light' : 'dark'
    if (!still.matches) {
      root.classList.add('theme-anim')
      window.clearTimeout(themeTimer)
      themeTimer = window.setTimeout(() => root.classList.remove('theme-anim'), 360)
    }
    root.dataset.theme = next
    store.set('bts-site-theme', next)
    labelTheme()
  })
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', labelTheme)
  labelTheme()

  // The booking story. One rule picks the step: on a wide screen the step whose centre is nearest the middle of the
  // viewport, on a phone the slide in view. It is recomputed on every scroll frame and the screen always shows that
  // step, so fast or backward scrolling, jumps and clicks can never leave it showing another.
  document.querySelectorAll('[data-journey]').forEach((journey) => {
    const wide = window.matchMedia('(min-width: 960px)')
    const screen = journey.querySelector('.j-screen')
    const list = journey.querySelector('.j-steps')
    const steps = [...journey.querySelectorAll('.j-step')]
    const shots = [...journey.querySelectorAll('.j-shot')]
    const marks = [...journey.querySelectorAll('.j-mark')]
    const goes = [...journey.querySelectorAll('[data-go]')]
    const progress = journey.querySelector('.j-progress')
    const count = journey.querySelector('.j-count')
    const money = new Intl.NumberFormat(journey.dataset.locale, {
      style: 'currency',
      currency: journey.dataset.currency,
      maximumFractionDigits: 0,
    })
    const from = Number(journey.dataset.countFrom)
    const to = Number(journey.dataset.countTo)
    let active = 0
    let counting = 0

    const countUp = () => {
      if (!count) return
      window.cancelAnimationFrame(counting)
      if (still.matches) {
        count.textContent = money.format(to)
        return
      }
      const start = performance.now()
      const tick = (now) => {
        const t = Math.min(1, (now - start - 260) / 1050)
        const eased = t <= 0 ? 0 : 1 - Math.pow(1 - t, 3)
        count.textContent = money.format(Math.round(from + (to - from) * eased))
        if (t < 1) counting = window.requestAnimationFrame(tick)
      }
      counting = window.requestAnimationFrame(tick)
    }

    const current = () => {
      if (!wide.matches) {
        if (!list) return 0
        return Math.min(steps.length - 1, Math.max(0, Math.round(list.scrollLeft / Math.max(1, list.clientWidth))))
      }
      const middle = window.innerHeight / 2
      let best = 0
      let distance = Infinity
      steps.forEach((step, i) => {
        const box = step.getBoundingClientRect()
        const d = Math.abs(box.top + box.height / 2 - middle)
        if (d < distance) {
          distance = d
          best = i
        }
      })
      return best
    }

    // Every shot's state follows from (index, previous) alone, so a frame never inherits a half-finished switch.
    // The filled part ends exactly at the active step's number, however tall the steps are.
    let filled = 0
    const fillTo = (index) => {
      filled = index
      const all = [...journey.querySelectorAll('.j-num')]
      if (!progress || all.length < 2) return
      const centre = (el) => el.getBoundingClientRect().top + el.getBoundingClientRect().height / 2
      const span = centre(all[all.length - 1]) - centre(all[0])
      progress.style.setProperty('--progress', String(span > 0 ? (centre(all[index]) - centre(all[0])) / span : 0))
    }
    const render = (index) => {
      if (index === active) return
      const previous = active
      active = index
      screen?.style.setProperty('--dx', index > previous ? '28px' : '-28px')
      shots.forEach((shot) => {
        const step = Number(shot.dataset.step)
        shot.classList.toggle('was-on', step === previous)
        if (step === index) {
          shot.classList.remove('is-on')
          void shot.offsetWidth
          shot.classList.add('is-on')
          shot.removeAttribute('aria-hidden')
        } else {
          shot.classList.remove('is-on')
          shot.setAttribute('aria-hidden', 'true')
        }
      })
      marks.forEach((mark) => mark.classList.toggle('is-on', Number(mark.dataset.step) === index))
      steps.forEach((step, i) => step.classList.toggle('is-on', i === index))
      goes.forEach((go) => {
        if (Number(go.dataset.go) === index) go.setAttribute('aria-current', 'step')
        else go.removeAttribute('aria-current')
      })
      fillTo(index)
      if (index === steps.length - 1) countUp()
    }

    let frame = 0
    const update = () => {
      if (frame) return
      frame = window.requestAnimationFrame(() => {
        frame = 0
        render(current())
      })
    }
    window.addEventListener('scroll', update, { passive: true })
    // The line runs from the first number's centre to the last one's, through the middle of every number.
    const nums = [...journey.querySelectorAll('.j-num')]
    const placeLine = () => {
      if (!progress || nums.length < 2) return
      const rail = progress.parentElement.getBoundingClientRect()
      const first = nums[0].getBoundingClientRect()
      const last = nums[nums.length - 1].getBoundingClientRect()
      progress.style.top = `${first.top + first.height / 2 - rail.top}px`
      progress.style.height = `${last.top + last.height / 2 - (first.top + first.height / 2)}px`
      progress.style.left = `${first.left + first.width / 2 - rail.left - 1}px`
      fillTo(filled)
    }
    placeLine()
    window.addEventListener('load', placeLine)
    window.addEventListener('resize', placeLine)
    window.addEventListener('resize', update)
    list?.addEventListener('scroll', update, { passive: true })
    wide.addEventListener('change', update)
    marks.forEach((mark) => mark.classList.toggle('is-on', mark.dataset.step === '0'))
    update()

    const go = (index) => {
      const step = steps[index]
      if (!step) return
      const behavior = still.matches ? 'auto' : 'smooth'
      if (wide.matches) step.scrollIntoView({ behavior, block: 'center' })
      else list?.scrollTo({ left: index * list.clientWidth, behavior })
    }
    goes.forEach((button) => button.addEventListener('click', () => go(Number(button.dataset.go))))

    // A swipe on the phone itself turns the page of the story, as it would in the app.
    const phone = journey.querySelector('.j-phone')
    let startX = null
    phone?.addEventListener('pointerdown', (event) => {
      startX = event.clientX
      phone.setPointerCapture(event.pointerId)
    })
    phone?.addEventListener('pointerup', (event) => {
      if (startX === null) return
      const dx = event.clientX - startX
      startX = null
      if (Math.abs(dx) > 40) go(Math.min(steps.length - 1, Math.max(0, current() + (dx < 0 ? 1 : -1))))
    })
    phone?.addEventListener('pointercancel', () => {
      startX = null
    })
  })

  // Switchers (reception screens, centre looks) step through their options on their own while on screen. Once the
  // visitor picks one, autoplay rests for 15 s so it never takes the picture away from under them.
  const autoplay = !matchMedia('(prefers-reduced-motion: reduce)').matches
  document.querySelectorAll('[data-switch]').forEach((group) => {
    const options = [...group.querySelectorAll('[data-option]')]
    const views = [...group.querySelectorAll('[data-view]')]
    const caption = group.querySelector('[data-caption-target]')
    const select = (option, byUser) => {
      const key = option.getAttribute('data-option')
      options.forEach((o) => o.setAttribute('aria-pressed', String(o === option)))
      views.forEach((view) => {
        const on = view.getAttribute('data-view') === key
        view.classList.toggle('is-on', on)
        if (on) view.removeAttribute('aria-hidden')
        else view.setAttribute('aria-hidden', 'true')
      })
      if (caption) {
        // Screen readers hear the caption only when the visitor chose the view, not on every automatic step
        caption.setAttribute('aria-live', byUser ? 'polite' : 'off')
        caption.textContent = option.getAttribute('data-caption') ?? ''
      }
    }
    let restUntil = 0
    options.forEach((option) => {
      option.addEventListener('click', () => {
        restUntil = Date.now() + 15000
        select(option, true)
      })
    })
    if (!autoplay || options.length < 2) return
    let visible = false
    new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting
    }, { threshold: 0.35 }).observe(group)
    setInterval(() => {
      if (!visible || document.hidden || Date.now() < restUntil) return
      const now = options.findIndex((o) => o.getAttribute('aria-pressed') === 'true')
      select(options[(now + 1) % options.length], false)
    }, 4500)
  })
})()

// The hero line (logo + Book THE Sport) glides up and shrinks into the header brand while the visitor scrolls,
// then stays docked there. It is measured once per layout; each scroll frame only sets one transform.
;(() => {
  const line = document.querySelector('.brandline')
  const logo = line?.querySelector('.bl-logo')
  const header = document.querySelector('.top')
  const slot = header?.querySelector('.brand-mark')
  if (!line || !logo || !header || !slot) return
  // Once the line reaches the header it is handed to a fixed copy, so the browser holds it still while
  // scrolling; moving the original from a scroll handler always trails the page by a frame and wobbles.
  const ghost = line.cloneNode(true)
  ghost.setAttribute('aria-hidden', 'true')
  Object.assign(ghost.style, { position: 'fixed', margin: '0', pointerEvents: 'none', visibility: 'hidden' })
  document.body.append(ghost)
  let m = null
  const ease = (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2)
  const measure = () => {
    line.style.transform = ''
    const r = line.getBoundingClientRect()
    // Layout box, not the painted one: the logo may still be mid entrance animation
    const l = { left: r.left + logo.offsetLeft, top: r.top + logo.offsetTop, height: logo.offsetHeight }
    const s = slot.getBoundingClientRect()
    const h = header.getBoundingClientRect()
    const stuckTop = parseFloat(getComputedStyle(header).top) || 0
    const k = s.height / l.height
    const x0 = r.left
    const y0 = r.top + window.scrollY
    const x1 = s.left - (l.left - r.left) * k
    const y1 = stuckTop + h.height / 2 - (l.top - r.top + l.height / 2) * k
    // "THE": its slot shrinks from the word's width to its height while the word turns upright
    const the = line.querySelector('.bl-the')
    const fs = parseFloat(getComputedStyle(the).fontSize)
    const wide = the.offsetWidth + 0.6 * fs
    const tall = the.offsetHeight + 0.2 * fs
    m = { k, x0, y0, x1, y1, span: Math.max(y0 - y1, 200), wide, tall }
    Object.assign(ghost.style, { left: `${x0}px`, top: `${y1}px` })
    frame()
  }
  const frame = () => {
    if (!m) return
    const y = window.scrollY
    const p = ease(Math.min(1, Math.max(0, y / m.span)))
    const t = `translate(${(m.x1 - m.x0) * p}px, 0) scale(${1 + (m.k - 1) * p})`
    for (const copy of [line, ghost]) {
      const slot = copy.querySelector('.bl-2')
      slot.style.margin = '0'
      slot.style.width = `${m.wide + (m.tall - m.wide) * p}px`
      copy.querySelector('.bl-the').style.transform = p === 0 ? '' : `rotate(${90 * p}deg)`
    }
    // Until it reaches the header the line simply scrolls with the page; from there the fixed copy takes over
    const docked = y >= m.y0 - m.y1
    line.style.visibility = docked ? 'hidden' : ''
    ghost.style.visibility = docked ? '' : 'hidden'
    if (docked) ghost.style.transform = t
    else line.style.transform = p === 0 ? '' : t
  }
  measure()
  document.fonts?.ready.then(measure)
  window.addEventListener('resize', measure)
  window.addEventListener('scroll', frame, { passive: true })
})()

// Ball cursor air: a streak trailing the ball, opposite to where it is heading. Mouse only, never with reduced motion.
;(() => {
  if (!matchMedia('(hover: hover) and (pointer: fine)').matches) return
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const air = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  air.setAttribute('class', 'cursor-air')
  air.setAttribute('aria-hidden', 'true')
  air.innerHTML =
    '<defs><linearGradient id="air-fade" gradientUnits="userSpaceOnUse" x1="-100" x2="0" y1="0" y2="0">' +
    '<stop offset="0" stop-opacity=".12"/><stop offset="1" stop-opacity="1"/></linearGradient></defs>' +
    '<g stroke="url(#air-fade)"><path/><path/><path/></g>'
  document.body.append(air)
  const fade = air.querySelector('linearGradient')
  const paths = air.querySelectorAll('path')
  // In the ball's own frame (moving towards +x). Each line starts under the ball, so the ball covers its front end,
  // and runs back; the outer two start off-centre and spread a little further out the longer they get.
  const lines = [
    { y: -5, spread: -0.1, share: 0.62 },
    { y: 0, spread: 0, share: 1 },
    { y: 5, spread: 0.1, share: 0.48 },
  ]
  const f = (n) => n.toFixed(1)
  let x = 0
  let y = 0
  let px = 0
  let py = 0
  let vx = 0
  let vy = 0
  let len = 0
  let raf = 0
  let seen = false
  // Speed is measured per frame, not per mouse event: browsers send many tiny events, each only a pixel or two
  const draw = () => {
    raf = 0
    vx = vx * 0.6 + (x - px) * 0.4
    vy = vy * 0.6 + (y - py) * 0.4
    px = x
    py = y
    const speed = Math.hypot(vx, vy)
    len += (Math.min(96, speed > 0.6 ? 14 + speed * 5 : 0) - len) * 0.35
    const angle = Math.atan2(vy, vx)
    // Starts just behind the ball's edge and reaches back along the path
    lines.forEach((l, i) => {
      const tail = len * l.share
      paths[i].setAttribute('d', `M-2 ${f(l.y)}L${f(-2 - tail)} ${f(l.y + l.spread * tail)}`)
    })
    fade.setAttribute('x1', f(-2 - len))
    air.style.opacity = String(Math.min(1, len / 12))
    air.style.transform = `translate(${x}px, ${y}px) rotate(${angle}rad)`
    if (len > 0.5 || speed > 0.1) raf = requestAnimationFrame(draw)
    else air.style.opacity = '0'
  }
  addEventListener(
    'pointermove',
    (e) => {
      if (e.pointerType !== 'mouse') return
      x = e.clientX
      y = e.clientY
      if (!seen) {
        px = x
        py = y
        seen = true
      }
      if (!raf) raf = requestAnimationFrame(draw)
    },
    { passive: true },
  )
  document.documentElement.addEventListener('mouseleave', () => {
    seen = false
    vx = vy = len = 0
    air.style.opacity = '0'
  })
})()

// Hero promise cards (wide layout): each can be tugged a little for fun. The pull is rubber-banded and the card
// springs back when released. Uses the `translate` property, so the entrance animation's transform is left alone.
// Off with reduced motion.
;(() => {
  const cards = [...document.querySelectorAll('.hero-grid .promise li')]
  const column = matchMedia('(min-width: 1600px)')
  if (!cards.length || matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const state = cards.map((card) => ({ card, x: 0, y: 0, vx: 0, vy: 0, grab: null }))
  const band = (d) => Math.sign(d) * 70 * (1 - Math.exp(-Math.abs(d) / 110))
  state.forEach((s) => {
    s.card.addEventListener('pointerdown', (e) => {
      if (!column.matches) return
      s.grab = { px: e.clientX, py: e.clientY, x: s.x, y: s.y }
      s.card.setPointerCapture(e.pointerId)
      s.card.style.cursor = 'grabbing'
    })
    s.card.addEventListener('pointermove', (e) => {
      if (!s.grab) return
      s.x = band(s.grab.x + e.clientX - s.grab.px)
      s.y = band(s.grab.y + e.clientY - s.grab.py)
      s.vx = s.vy = 0
    })
    const drop = () => {
      s.grab = null
      s.card.style.cursor = ''
    }
    s.card.addEventListener('pointerup', drop)
    s.card.addEventListener('pointercancel', drop)
  })
  // The frame loop only runs while a card is held or still springing back
  let last = 0
  let running = false
  const tick = (now) => {
    const dt = Math.min(0.05, (now - last) / 1000)
    last = now
    let moving = false
    for (const s of state) {
      if (!s.grab) {
        s.vx += (-90 * s.x - 9 * s.vx) * dt
        s.vy += (-90 * s.y - 9 * s.vy) * dt
        s.x += s.vx * dt
        s.y += s.vy * dt
        if (Math.abs(s.x) + Math.abs(s.y) + Math.abs(s.vx) + Math.abs(s.vy) < 0.05) s.x = s.y = s.vx = s.vy = 0
      }
      if (s.grab || s.x || s.y) moving = true
      s.card.style.translate = s.x || s.y ? `${s.x.toFixed(2)}px ${s.y.toFixed(2)}px` : ''
    }
    running = moving
    if (moving) requestAnimationFrame(tick)
  }
  const start = () => {
    if (running) return
    running = true
    last = performance.now()
    requestAnimationFrame(tick)
  }
  state.forEach((s) => s.card.addEventListener('pointerdown', start))
})()

// Free trial. The hero button and the section show only once the api says trials are open, so there is never a dead
// button; a visitor who already made one keeps a way back to it until it expires. One name in, a Turnstile check, the
// login details out at once, and "open" turns on when the centre is ready.
;(() => {
  const section = document.querySelector('[data-trial]')
  const form = section?.querySelector('[data-trial-form]')
  if (!section || !form) return
  const strings = JSON.parse(document.getElementById('site-strings')?.textContent ?? '{}')
  const lang = document.documentElement.lang === 'en' ? 'en' : 'cs'
  const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname)
  const params = new URLSearchParams(location.search)
  // A local check may point the page at a stub api; anywhere else the page talks only to its own attribute's api
  const base = ((local && params.get('trialApi')) || section.dataset.trialApi || 'https://platform.bookthesport.com/api')
    .replace(/\/+$/, '')
  // ?turnstile=test uses Cloudflare's always-pass test key, for checks where the real widget does not run
  const siteKey = params.get('turnstile') === 'test' ? '1x00000000000000000000AA' : '0x4AAAAAAGIwGkq00oywKE4k'
  const SAVED = 'bts-site-trial'
  const POLL_EVERY = 1500
  const POLL_FOR = 60000
  const NAME_MIN = 2
  const NAME_MAX = 80

  const pick = (selector) => section.querySelector(selector)
  const cta = document.querySelector('[data-trial-cta]')
  const input = form.elements.namedItem('centreName')
  const honeypot = form.elements.namedItem('website')
  const submit = pick('[data-trial-submit]')
  const formError = pick('[data-trial-error]')
  const preparing = pick('[data-trial-preparing]')
  const readyError = pick('[data-trial-ready-error]')
  const ready = pick('[data-trial-ready]')
  const open = pick('[data-trial-open]')
  const live = pick('[data-trial-live]')
  const back = pick('[data-trial-return]')
  const backOpen = pick('[data-trial-return-open]')
  const backToggle = pick('[data-trial-return-toggle]')
  const saveForm = pick('[data-trial-save]')
  const widgetBox = pick('[data-trial-turnstile]')
  const mail = document.querySelector('.mail-address')

  // The app's racket rally loader (web/src/components/motion/Loader.tsx), drawn the same way; sizes from its tokens
  const LOADER = {
    page: { width: 120, height: 60, head: 3, handle: 3.8, string: 0.9, ball: 4.4, fine: true },
    button: { width: 52, height: 26, head: 3.4, handle: 4.2, string: 1.9, ball: 6, fine: false },
  }
  let clips = 0
  const rally = (size) => {
    const s = LOADER[size]
    clips += 1
    const clip = `rally-clip-${clips}`
    const across = s.fine ? [14, 18, 22, 26, 30] : [17.5, 26.5]
    const along = s.fine ? [9, 13, 17, 21] : [11.5, 18.5]
    const racket =
      `<g clip-path="url(#${clip})" stroke="currentColor" stroke-width="${s.string}" opacity="${s.fine ? 0.5 : 0.8}">` +
      along.map((x) => `<line x1="${x}" x2="${x}" y1="9" y2="35"/>`).join('') +
      across.map((y) => `<line x1="5.5" x2="24.5" y1="${y}" y2="${y}"/>`).join('') +
      `</g><ellipse cx="15" cy="22" rx="9.5" ry="13" fill="none" stroke="currentColor" stroke-width="${s.head}"/>` +
      `<path d="M15 35 V41 M15 41 L13 57" fill="none" stroke="currentColor" stroke-width="${s.handle}" stroke-linecap="round"/>`
    return (
      `<svg class="rally" viewBox="0 0 120 60" width="${s.width}" height="${s.height}" aria-hidden="true" focusable="false">` +
      `<defs><clipPath id="${clip}"><ellipse cx="15" cy="22" rx="9.5" ry="13"/></clipPath></defs>` +
      `<g class="rk">${racket}</g>` +
      `<g transform="translate(120 0) scale(-1 1)"><g class="rk rk-b">${racket}</g></g>` +
      `<g transform="translate(0 22)"><g class="ball-x"><g class="ball-y">` +
      `<ellipse class="ball" rx="${s.ball}" ry="${s.ball}"/></g></g></g></svg>`
    )
  }
  pick('[data-trial-loader]').innerHTML = rally('page')

  const saved = {
    read: () => {
      try {
        const value = JSON.parse(localStorage.getItem(SAVED) ?? 'null')
        if (value?.url && value.username && value.password && Date.parse(value.expiresAt) > Date.now()) return value
        localStorage.removeItem(SAVED)
      } catch {
        /* nothing saved, or storage is off */
      }
      return null
    },
    write: (value) => {
      try {
        localStorage.setItem(SAVED, JSON.stringify(value))
      } catch {
        /* private mode: the details stay on screen for this visit only */
      }
    },
    clear: () => {
      try {
        localStorage.removeItem(SAVED)
      } catch {
        /* storage is off */
      }
    },
  }

  // Only a web address is ever put behind "open", never a script URL a broken response could carry
  const safeUrl = (value) => {
    try {
      const url = new URL(value)
      return url.protocol === 'https:' || (local && url.protocol === 'http:') ? url.href : null
    } catch {
      return null
    }
  }
  const day = (iso) => {
    const d = new Date(iso)
    return lang === 'cs'
      ? `${d.getDate()}. ${d.getMonth() + 1}. ${d.getFullYear()}`
      : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })
  }

  const say = (el, text) => {
    el.replaceChildren()
    String(text).split('{mail}').forEach((part, i) => {
      if (i > 0 && mail) {
        const a = document.createElement('a')
        a.href = mail.getAttribute('href')
        a.textContent = mail.textContent
        el.append(a)
      }
      el.append(part)
    })
    el.hidden = false
  }
  const quiet = (el) => {
    el.hidden = true
    el.replaceChildren()
  }

  let current = null
  const show = (trial, isReady) => {
    current = trial
    // A narrow screen breaks the username before its domain, not mid-word
    const at = trial.username.indexOf('@')
    pick('[data-trial-username]').replaceChildren(
      ...(at > 0 ? [trial.username.slice(0, at), document.createElement('wbr'), trial.username.slice(at)] : [trial.username]),
    )
    pick('[data-trial-password]').textContent = trial.password
    pick('[data-trial-expires]').textContent = day(trial.expiresAt)
    const href = `${trial.url}#trial-login=${encodeURIComponent(trial.username)}`
    backOpen.href = href
    if (isReady) {
      open.href = href
      open.removeAttribute('aria-disabled')
    } else {
      open.removeAttribute('href')
      open.setAttribute('aria-disabled', 'true')
    }
  }

  // The browser offers to keep the login: through the Credential Management API where there is one, else through a
  // hidden login form sent into a hidden frame, which never moves the page
  const offerToSave = async ({ username, password }) => {
    try {
      if ('PasswordCredential' in window && navigator.credentials?.store) {
        await navigator.credentials.store(new window.PasswordCredential({ id: username, password, name: username }))
        return
      }
    } catch {
      /* fall through to the form */
    }
    saveForm.elements.namedItem('username').value = username
    saveForm.elements.namedItem('password').value = password
    saveForm.submit()
  }

  let busy = false
  const setBusy = (on) => {
    busy = on
    input.readOnly = on
    if (on) {
      submit.setAttribute('aria-busy', 'true')
      submit.insertAdjacentHTML('beforeend', rally('button'))
    } else {
      submit.removeAttribute('aria-busy')
      submit.querySelector('.rally')?.remove()
    }
  }
  const backToForm = (message) => {
    setBusy(false)
    preparing.hidden = true
    ready.hidden = true
    form.hidden = false
    if (message) say(formError, message)
    input.focus()
  }

  // Turnstile renders invisibly once the visitor nears the form and runs only on submit; each token is used once, so it is reset before each run
  let turnstile = null
  const loadTurnstile = () => {
    turnstile ??= new Promise((resolve, reject) => {
      window.btsTrialTurnstile = () => resolve(window.turnstile)
      const script = document.createElement('script')
      script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload=btsTrialTurnstile'
      script.async = true
      script.onerror = () => {
        turnstile = null
        script.remove()
        reject(new Error('turnstile'))
      }
      document.head.append(script)
    })
    return turnstile
  }
  let widget = null
  let waiting = null
  const prepareWidget = async () => {
    const ts = await loadTurnstile()
    widget ??= ts.render(widgetBox, {
      sitekey: siteKey,
      action: 'trial',
      execution: 'execute',
      appearance: 'interaction-only',
      language: lang,
      callback: (token) => waiting?.resolve(token),
      'error-callback': () => {
        waiting?.reject(new Error('challenge'))
        return true
      },
      'timeout-callback': () => waiting?.reject(new Error('challenge')),
    })
    return ts
  }
  const challenge = async () => {
    const ts = await prepareWidget()
    return new Promise((resolve, reject) => {
      waiting = {
        resolve: (token) => {
          waiting = null
          resolve(token)
        },
        reject: (error) => {
          waiting = null
          reject(error)
        },
      }
      ts.reset(widget)
      ts.execute(widget)
    })
  }

  const errorFor = (status, code) => {
    if (code === 'TRIAL_CHALLENGE_FAILED') return strings.trialChallenge
    if (code === 'TRIAL_LIMIT_CLIENT') return strings.trialLimitClient
    if (code === 'TRIAL_CAPACITY_REACHED' || code === 'TRIAL_SIGNUP_CLOSED') return strings.trialClosed
    if (status === 400) return strings.trialName
    if (status === 429) return strings.trialRateLimited
    return strings.trialUnavailable
  }

  const poll = (trialId, statusToken) => {
    const until = Date.now() + POLL_FOR
    const step = async () => {
      let status = null
      try {
        const res = await fetch(`${base}/trials/${encodeURIComponent(trialId)}`, {
          headers: { 'x-trial-token': statusToken },
          cache: 'no-store',
        })
        if (res.ok) status = (await res.json())?.status ?? null
      } catch {
        /* a dropped poll is simply tried again */
      }
      if (status === 'ready') {
        preparing.hidden = true
        show(current, true)
        live.textContent = strings.trialReady
        return
      }
      if (status === 'failed') {
        saved.clear()
        current = null
        backToForm(strings.trialFailed)
        return
      }
      if (Date.now() >= until) {
        // Still not reported ready: the details stay, "open" turns on, and the visitor tries again shortly
        preparing.hidden = true
        show(current, true)
        say(readyError, strings.trialSlow)
        return
      }
      window.setTimeout(step, POLL_EVERY)
    }
    window.setTimeout(step, POLL_EVERY)
  }

  input.addEventListener('input', () => {
    if (input.getAttribute('aria-invalid') !== 'true') return
    input.removeAttribute('aria-invalid')
    quiet(formError)
  })

  form.addEventListener('submit', async (event) => {
    event.preventDefault()
    if (busy) return
    const centreName = input.value.trim().normalize('NFC')
    quiet(formError)
    if (centreName.length < NAME_MIN || centreName.length > NAME_MAX) {
      input.setAttribute('aria-invalid', 'true')
      say(formError, strings.trialName)
      input.focus()
      return
    }
    input.removeAttribute('aria-invalid')
    setBusy(true)
    let turnstileToken
    try {
      turnstileToken = await challenge()
    } catch {
      backToForm(strings.trialChallenge)
      return
    }
    form.hidden = true
    back.hidden = true
    ready.hidden = true
    quiet(readyError)
    preparing.hidden = false
    let res
    try {
      res = await fetch(`${base}/trials`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ centreName, language: lang, turnstileToken, website: honeypot.value }),
      })
    } catch {
      backToForm(strings.trialNetwork)
      return
    }
    const body = await res.json().catch(() => null)
    const url = safeUrl(body?.url)
    if (res.status !== 202 || !url || !body.username || !body.password || !body.trialId) {
      backToForm(res.status === 202 ? strings.trialUnavailable : errorFor(res.status, body?.code))
      return
    }
    setBusy(false)
    const trial = { url, username: body.username, password: body.password, expiresAt: body.expiresAt }
    saved.write(trial)
    show(trial, body.status === 'ready')
    ready.hidden = false
    offerToSave(trial)
    if (body.status === 'ready') preparing.hidden = true
    else poll(body.trialId, body.statusToken)
  })

  section.querySelectorAll('[data-trial-copy]').forEach((button) => {
    const label = button.textContent
    let timer = 0
    button.addEventListener('click', async () => {
      const field = button.dataset.trialCopy
      let copied = false
      try {
        await navigator.clipboard.writeText(current?.[field] ?? '')
        copied = true
      } catch {
        window.getSelection()?.selectAllChildren(pick(`[data-trial-${field}]`))
      }
      button.textContent = copied ? strings.trialCopied : label
      live.textContent = copied ? strings.trialCopied : strings.trialCopyFailed
      window.clearTimeout(timer)
      timer = window.setTimeout(() => {
        button.textContent = label
      }, 2000)
    })
  })

  backToggle.addEventListener('click', () => {
    const on = backToggle.getAttribute('aria-expanded') !== 'true'
    backToggle.setAttribute('aria-expanded', String(on))
    ready.hidden = !on
  })
  cta?.addEventListener('click', () => {
    // A keyboard and mouse visitor can type straight away; a phone keeps its keyboard down until the field is tapped
    if (!form.hidden && matchMedia('(hover: hover)').matches) input.focus({ preventScroll: true })
  })

  // The button and the form are in the page from the first paint: the trial is the site's main offer. Only a closed
  // signup (or an api out of reach) takes them away again.
  const before = saved.read()
  if (before) {
    show(before, true)
    back.hidden = false
    // One trial per visitor: whoever has one is sent back to it, never offered a second
    form.hidden = true
  }

  const config = async () => {
    const abort = new AbortController()
    const timer = window.setTimeout(() => abort.abort(), 8000)
    try {
      const res = await fetch(`${base}/trials/config`, { signal: abort.signal, cache: 'no-store' })
      return res.ok && (await res.json())?.enabled === true
    } catch {
      return false
    } finally {
      window.clearTimeout(timer)
    }
  }
  config().then((enabled) => {
    if (!enabled) {
      // A returning visitor keeps the way back to their centre; nobody gets a form that cannot work
      if (cta) cta.hidden = true
      if (before) form.hidden = true
      else section.hidden = true
      return
    }
    if (before) return
    // Cloudflare's check is heavy script: it loads once the visitor heads for the form (the button, the field, or the
    // section coming near), never with the page, so the page itself stays light
    const warm = () => {
      prepareWidget().catch(() => {
        /* loaded again on submit, which then reports the failed check */
      })
    }
    cta?.addEventListener('pointerenter', warm, { once: true })
    cta?.addEventListener('click', warm, { once: true })
    input.addEventListener('focus', warm, { once: true })
    if ('IntersectionObserver' in window) {
      const near = new IntersectionObserver(
        (entries) => {
          if (entries.some((entry) => entry.isIntersecting)) {
            near.disconnect()
            warm()
          }
        },
        { rootMargin: '400px 0px' },
      )
      near.observe(section)
    }
  })
})()
