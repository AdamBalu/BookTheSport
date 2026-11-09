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
        `main > section:not(.hero) :is(${whole}, h2, h3, p, li, figure, .contact-box)`,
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

  const copyButton = document.querySelector('[data-copy]')
  const copyStatus = document.querySelector('[data-copy-status]')
  copyButton?.addEventListener('click', async () => {
    const text = copyButton.getAttribute('data-copy') ?? ''
    let done = false
    try {
      await navigator.clipboard.writeText(text)
      done = true
    } catch {
      const field = document.createElement('textarea')
      field.value = text
      field.setAttribute('readonly', '')
      field.style.position = 'fixed'
      field.style.opacity = '0'
      document.body.append(field)
      field.select()
      try {
        done = document.execCommand('copy')
      } catch {
        done = false
      }
      field.remove()
    }
    if (copyStatus) copyStatus.textContent = done ? strings.copied : strings.copyFailed
  })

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

// Hero promises: on a wide screen each one gets a thin line down to the part of the product screenshot it is about.
// Targets are fractions of the desktop screenshot (1440x900): the Squash card, the free-slot count on Badminton, sign-in.
;(() => {
  const grid = document.querySelector('.hero-grid')
  const svg = grid?.querySelector('.promise-lines')
  const items = grid ? [...grid.querySelectorAll('.promise li')] : []
  if (!grid || !svg || items.length !== 3) return
  const targets = [
    [0.157, 0.292],
    [0.443, 0.292],
    [0.936, 0.035],
  ]
  const wide = matchMedia('(min-width: 1000px)')
  let drawn = false
  const draw = () => {
    if (!wide.matches) return
    const shot = [...grid.querySelectorAll('.shot-desktop')].find((img) => img.getBoundingClientRect().width > 0)
    if (!shot) return
    const g = grid.getBoundingClientRect()
    // The product rises in on load; measure its resting place, not a frame of that movement
    const lift = parseFloat(getComputedStyle(shot.closest('.stage')).translate) || 0
    const r = shot.getBoundingClientRect()
    const phone = [...grid.querySelectorAll('.stage .shot-phone')].find((img) => img.getBoundingClientRect().width > 0)
    const p = phone?.getBoundingClientRect()
    let out = ''
    items.forEach((item, i) => {
      const icon = item.querySelector('.promise-icon').getBoundingClientRect()
      const sx = icon.left + icon.width / 2 - g.left
      const sy = icon.bottom + 8 - g.top
      let x = r.left + r.width * targets[i][0]
      let y = r.top - lift + r.height * targets[i][1]
      // Where the phone covers the target (narrower screens), the line ends on the phone's top edge instead
      if (p && x > p.left && x < p.right && y > p.top - lift && y < p.bottom - lift) {
        x = Math.min(Math.max(x, p.left + 40), p.right - 40)
        y = p.top - lift
      }
      const tx = x - g.left
      const ty = y - g.top
      const mid = (ty - sy) / 2
      const delay = `style="--line-delay:${drawn ? 0 : 3000 + i * 180}ms"`
      out +=
        `<path pathLength="1" ${delay} d="M${sx} ${sy}C${sx} ${sy + mid} ${tx} ${ty - mid} ${tx} ${ty}"/>` +
        `<circle class="ring" ${delay} cx="${tx}" cy="${ty}" r="9"/><circle class="dot" ${delay} cx="${tx}" cy="${ty}" r="4"/>`
    })
    svg.innerHTML = out
    drawn = true
  }
  const settle = () => setTimeout(draw, 1200)
  if (document.readyState === 'complete') settle()
  else addEventListener('load', settle)
  addEventListener('resize', () => {
    drawn = true
    draw()
  })
  wide.addEventListener('change', draw)
})()
