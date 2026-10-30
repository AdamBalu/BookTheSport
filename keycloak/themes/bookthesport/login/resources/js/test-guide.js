/* Dev only: the "?" test-account panel (bts-test-guide.ftl), which template.ftl renders only for a realm whose
   btsTestGuide attribute is "true" (the dev realm export). Belt and braces: the panel stays hidden and is removed
   unless the page itself is on a local dev host. The "?" opens a modal <dialog>: focus moves into it and Tab cycles
   inside it, Esc or a click outside closes it, and focus returns to the "?" (or whatever had it). Each copy button puts
   its value on the clipboard. Loaded at the end of <body>, after the panel's markup. */
;(() => {
  'use strict'

  const DEV_HOST = /(^|\.)(localhost|test)$/
  const LOOPBACK = ['127.0.0.1', '[::1]']
  const ORIGIN_KEY = 'bts-centre-origin'
  const COPIED_MS = 2000

  const isDevHost = (hostname) => DEV_HOST.test(hostname) || LOOPBACK.includes(hostname)

  const guide = document.querySelector('[data-bts-test-guide]')
  if (guide === null) return
  if (!isDevHost(window.location.hostname)) {
    guide.remove()
    return
  }

  const launcher = guide.querySelector('[data-bts-guide-open]')
  const panel = guide.querySelector('dialog')
  if (launcher === null || panel === null || typeof panel.showModal !== 'function') {
    guide.remove()
    return
  }

  let returnFocus = null

  const focusables = () =>
    Array.from(panel.querySelectorAll('a[href], button:not([disabled])')).filter(
      (element) => element.getClientRects().length > 0,
    )

  const open = () => {
    returnFocus = document.activeElement
    panel.showModal()
    const first = focusables()[0]
    if (first !== undefined) first.focus()
  }

  const close = () => {
    if (panel.open) panel.close()
  }

  launcher.addEventListener('click', open)
  guide.querySelector('[data-bts-guide-close]')?.addEventListener('click', close)

  // The dialog box is the panel's padding-free frame, so a click on the dialog itself is a click on its backdrop.
  panel.addEventListener('click', (event) => {
    if (event.target === panel) close()
  })

  // Esc fires "cancel" on a modal dialog; Tab and Shift+Tab wrap at the panel's ends instead of leaving it.
  panel.addEventListener('keydown', (event) => {
    if (event.key !== 'Tab') return
    const items = focusables()
    const first = items[0]
    const last = items[items.length - 1]
    if (first === undefined || last === undefined) return
    if (event.shiftKey && (document.activeElement === first || !panel.contains(document.activeElement))) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && (document.activeElement === last || !panel.contains(document.activeElement))) {
      event.preventDefault()
      first.focus()
    }
  })

  panel.addEventListener('close', () => {
    const target = returnFocus instanceof window.HTMLElement && returnFocus.isConnected ? returnFocus : launcher
    returnFocus = null
    target.focus()
  })

  for (const button of guide.querySelectorAll('[data-bts-copy]')) {
    const label = button.getAttribute('aria-label') || ''
    const icon = button.querySelector('use')
    const show = (copied) => {
      button.setAttribute('aria-label', copied ? button.getAttribute('data-bts-copied-label') || label : label)
      button.classList.toggle('bts-guide-copied', copied)
      if (icon !== null) icon.setAttribute('href', copied ? '#i-check' : '#i-copy')
    }
    let timer = null
    button.addEventListener('click', () => {
      const value = button.getAttribute('data-bts-copy') || ''
      if (!window.navigator.clipboard) return
      window.navigator.clipboard.writeText(value).then(
        () => {
          show(true)
          window.clearTimeout(timer)
          timer = window.setTimeout(() => {
            show(false)
          }, COPIED_MS)
        },
        () => {
          /* clipboard refused (no permission, insecure context): the value stays selectable in the panel */
        },
      )
    })
  }

  // "Full guide" links back to the centre this sign-in came from, as centre-look.js stored it, when that is a dev host.
  const storedCentre = () => {
    try {
      const url = new URL(window.sessionStorage.getItem(ORIGIN_KEY) || '')
      return (url.protocol === 'http:' || url.protocol === 'https:') && isDevHost(url.hostname) ? url.origin : null
    } catch {
      return null
    }
  }
  const home = guide.querySelector('[data-bts-guide-home]')
  const centre = storedCentre()
  if (home !== null && centre !== null) {
    const link = document.createElement('a')
    link.className = 'bts-link'
    link.href = centre
    link.textContent = home.textContent
    home.replaceWith(link)
  }

  guide.hidden = false
})()
