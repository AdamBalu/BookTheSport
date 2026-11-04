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

  const themeButton = document.querySelector('[data-theme-toggle]')
  const labelTheme = () => {
    if (!themeButton) return
    themeButton.setAttribute('aria-label', isDark() ? strings.toLight : strings.toDark)
  }
  themeButton?.addEventListener('click', () => {
    const next = isDark() ? 'light' : 'dark'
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
    const label = button.querySelector('span')
    button.addEventListener('click', () => {
      const open = button.getAttribute('aria-expanded') !== 'true'
      button.setAttribute('aria-expanded', String(open))
      list?.classList.toggle('is-open', open)
      if (label) label.textContent = button.getAttribute(open ? 'data-less' : 'data-more') ?? ''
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
