/* Behaviour the login pages would otherwise run inline, so the realm's script CSP (script-src 'self', no
   'unsafe-inline') blocks nothing the theme needs. Loaded in <head> before the body is parsed.

   1. Forms. One delegated submit listener: a form's data-bts-submit-once names the control (name or id) disabled on
      submit, and each field with data-bts-copy-of takes the value of the named field first (register.ftl's hidden
      password confirmation). Nothing is cancelled: the form always submits.
   2. Address after a POST. Keycloak injects an inline <SCRIPT> before </head> of a page rendered from a POST that
      swaps the address (session_code URL) for the flow's GET URL with history.replaceState. The CSP blocks it (one
      console violation Keycloak causes, not the theme); this applies the same same-origin URL instead, so a reload or
      Back does not resubmit the form. The text is matched exactly and only a same-origin realm URL is used. */
;(() => {
  'use strict'

  const control = (form, name) => {
    const element = form.elements.namedItem(name)
    return element instanceof window.HTMLElement ? element : null
  }

  document.addEventListener('submit', (event) => {
    const form = event.target
    if (!(form instanceof window.HTMLFormElement)) return
    for (const field of form.querySelectorAll('[data-bts-copy-of]')) {
      const source = control(form, field.getAttribute('data-bts-copy-of'))
      if (source !== null && 'value' in source && 'value' in field) field.value = source.value
    }
    const once = form.getAttribute('data-bts-submit-once')
    const button = once === null ? null : control(form, once)
    if (button !== null && 'disabled' in button) button.disabled = true
  })

  const HISTORY_SCRIPT =
    /^\s*if \(typeof history\.replaceState === 'function'\) \{\s*history\.replaceState\(\{\}, "some title", "([^"\\<>\s]+)"\);\s*\}\s*$/

  const replaceAddress = () => {
    if (typeof window.history.replaceState !== 'function') return
    for (const script of document.querySelectorAll('head > script:not([src])')) {
      const match = HISTORY_SCRIPT.exec(script.textContent || '')
      if (match === null) continue
      let url
      try {
        url = new URL(match[1], window.location.href)
      } catch {
        return
      }
      if (url.origin === window.location.origin && url.pathname.indexOf('/realms/') >= 0) {
        window.history.replaceState({}, '', url.href)
      }
      return
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', replaceAddress, { once: true })
  else replaceAddress()
})()
