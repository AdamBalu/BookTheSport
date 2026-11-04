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

  // Sections settle in as they come into view; without script, or with reduced motion, they are simply there.
  if ('IntersectionObserver' in window && !still.matches) {
    const blocks = document.querySelectorAll(
      '.section-head, .split, .journey, .viewer, .looks, .band h2, .band-list, .planned, .contact .wrap',
    )
    const seen = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          // Passed over by a jump (an anchor link): shown at once, so nothing above the reader stays hidden.
          if (!entry.isIntersecting && entry.boundingClientRect.top > 0) return
          entry.target.classList.add('is-in')
          seen.unobserve(entry.target)
        })
      },
      { rootMargin: '0px 0px -8% 0px' },
    )
    blocks.forEach((block) => {
      block.classList.add('reveal')
      seen.observe(block)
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

  document.querySelectorAll('.more-toggle').forEach((button) => {
    const list = document.getElementById(button.getAttribute('aria-controls') ?? '')
    button.addEventListener('click', () => {
      const open = button.getAttribute('aria-expanded') !== 'true'
      button.setAttribute('aria-expanded', String(open))
      list?.classList.toggle('is-open', open)
      button.querySelector('.label-more')?.setAttribute('aria-hidden', String(open))
      button.querySelector('.label-less')?.setAttribute('aria-hidden', String(!open))
    })
  })

  // The booking story: the step in view (desktop) or swiped to (phone) drives the phone's screen.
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

    const show = (index) => {
      if (index === active || index < 0 || index >= steps.length) return
      screen?.style.setProperty('--dx', index > active ? '28px' : '-28px')
      shots.forEach((shot) => {
        const step = Number(shot.dataset.step)
        shot.classList.remove('was-on')
        if (step === active) {
          shot.classList.remove('is-on')
          shot.classList.add('was-on')
          shot.setAttribute('aria-hidden', 'true')
        }
      })
      shots.forEach((shot) => {
        if (Number(shot.dataset.step) !== index) return
        void shot.offsetWidth
        shot.classList.add('is-on')
        shot.removeAttribute('aria-hidden')
      })
      marks.forEach((mark) => mark.classList.toggle('is-on', Number(mark.dataset.step) === index))
      steps.forEach((step, i) => step.classList.toggle('is-on', i === index))
      goes.forEach((go) => {
        if (Number(go.dataset.go) === index) go.setAttribute('aria-current', 'step')
        else go.removeAttribute('aria-current')
      })
      progress?.style.setProperty('--progress', String((index + 1) / steps.length))
      active = index
      if (index === steps.length - 1) countUp()
    }

    marks.forEach((mark) => mark.classList.toggle('is-on', mark.dataset.step === '0'))

    const go = (index) => {
      const step = steps[index]
      if (!step) return
      if (wide.matches) {
        step.scrollIntoView({ behavior: still.matches ? 'auto' : 'smooth', block: 'center' })
      } else if (list) {
        list.scrollTo({ left: index * list.clientWidth, behavior: still.matches ? 'auto' : 'smooth' })
      }
      show(index)
    }
    goes.forEach((button) => button.addEventListener('click', () => go(Number(button.dataset.go))))

    if ('IntersectionObserver' in window) {
      const middle = new IntersectionObserver(
        (entries) => {
          if (!wide.matches) return
          entries.forEach((entry) => {
            if (entry.isIntersecting) show(Number(entry.target.dataset.step))
          })
        },
        { rootMargin: '-45% 0px -45% 0px' },
      )
      steps.forEach((step) => middle.observe(step))
    }

    let settle = 0
    list?.addEventListener('scroll', () => {
      if (wide.matches) return
      window.clearTimeout(settle)
      settle = window.setTimeout(() => show(Math.round(list.scrollLeft / Math.max(1, list.clientWidth))), 60)
    })

    // A swipe on the phone itself turns the page of the story, as it would in the app.
    let startX = null
    const phone = journey.querySelector('.j-phone')
    phone?.addEventListener('pointerdown', (event) => {
      startX = event.clientX
    })
    phone?.addEventListener('pointerup', (event) => {
      if (startX === null) return
      const dx = event.clientX - startX
      startX = null
      if (Math.abs(dx) > 40) go(active + (dx < 0 ? 1 : -1))
    })
  })

  document.querySelectorAll('[data-switch]').forEach((group) => {
    const options = [...group.querySelectorAll('[data-option]')]
    const views = [...group.querySelectorAll('[data-view]')]
    const caption = group.querySelector('[data-caption-target]')
    options.forEach((option) => {
      option.addEventListener('click', () => {
        const key = option.getAttribute('data-option')
        options.forEach((o) => o.setAttribute('aria-pressed', String(o === option)))
        views.forEach((view) => {
          const on = view.getAttribute('data-view') === key
          view.classList.toggle('is-on', on)
          if (on) view.removeAttribute('aria-hidden')
          else view.setAttribute('aria-hidden', 'true')
        })
        if (caption) caption.textContent = option.getAttribute('data-caption') ?? ''
      })
    })
  })
})()
