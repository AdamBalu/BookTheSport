/* The six-cell code field (screen-sign-in, "Code from the app"). One real input stays the form field: password managers,
   phone auto-fill, paste and screen readers all talk to it; it lies transparent over the cells, which only paint its
   value and selection. Without this script bts.css leaves the plain input and the button.

   A cell with a digit is edited by selecting that digit, so typing overwrites it instead of pushing the rest along.
   data-bts-code-auto: the sixth digit submits and the button stays hidden until the submit can have failed. The poll
   catches a value set without an input event, or before this script ran, which auto-submit never saw. */
;(() => {
  'use strict'

  document.documentElement.classList.add('bts-js')

  const CODE_LENGTH = 6
  const STUCK_MS = 2000
  const POLL_MS = 400

  const digitsOf = (text) => text.replace(/\D/g, '').slice(0, CODE_LENGTH)

  const enhance = (root) => {
    const input = root.querySelector('input')
    const cells = Array.from(root.querySelectorAll('[data-bts-code-cell]'))
    const form = input.form
    const auto = root.hasAttribute('data-bts-code-auto')
    const fallback = auto ? form.querySelector('[data-bts-code-fallback]') : null
    const button = fallback === null ? null : fallback.querySelector('button')
    let seen = ''
    let stuckTimer = null

    // The attribute stays in the markup for the page without this script; here it would cut "123 456" to five digits.
    input.removeAttribute('maxlength')

    const paint = () => {
      const value = input.value
      const focused = document.activeElement === input
      const start = Math.min(input.selectionStart === null ? value.length : input.selectionStart, CODE_LENGTH - 1)
      const end = Math.max(input.selectionEnd === null ? 0 : input.selectionEnd, start + 1)
      cells.forEach((cell, index) => {
        const digit = value.charAt(index)
        if (cell.textContent !== digit) cell.textContent = digit
        cell.classList.toggle('bts-code-cell-active', focused && index >= start && index < end)
      })
    }

    const place = (index) => {
      const length = input.value.length
      const cell = Math.max(0, Math.min(index, length, CODE_LENGTH - 1))
      input.setSelectionRange(cell, cell < length ? cell + 1 : cell)
      paint()
    }

    const reveal = () => {
      if (fallback !== null) fallback.classList.add('bts-code-fallback-on')
    }

    const onStuck = () => {
      stuckTimer = null
      input.readOnly = false
      reveal()
      if (button !== null) button.disabled = false
    }

    input.addEventListener('input', () => {
      const raw = input.value
      const caret = input.selectionStart === null ? raw.length : input.selectionStart
      const clean = digitsOf(raw)
      if (clean !== raw) input.value = clean
      const changed = clean !== seen
      seen = clean
      place(digitsOf(raw.slice(0, caret)).length)
      if (changed && clean.length === CODE_LENGTH && button !== null) button.click()
    })

    input.addEventListener('keydown', (event) => {
      if (event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return
      const current = input.selectionStart === null ? input.value.length : input.selectionStart
      const target = { ArrowLeft: current - 1, ArrowRight: current + 1, Home: 0, End: CODE_LENGTH }[event.key]
      if (target === undefined) return
      event.preventDefault()
      place(target)
    })

    input.addEventListener('click', (event) => {
      const distanceTo = (cell) => {
        const box = cell.getBoundingClientRect()
        return Math.abs(event.clientX - (box.left + box.right) / 2)
      }
      const nearest = cells.reduce((best, cell) => (distanceTo(cell) < distanceTo(best) ? cell : best))
      place(cells.indexOf(nearest))
    })

    input.addEventListener('focus', () => place(input.value.length))
    input.addEventListener('blur', paint)
    document.addEventListener('selectionchange', paint)

    form.addEventListener('submit', () => {
      if (!auto) return
      input.readOnly = true
      if (stuckTimer === null) stuckTimer = window.setTimeout(onStuck, STUCK_MS)
    })

    window.setInterval(() => {
      if (input.value === seen) return
      const clean = digitsOf(input.value)
      if (clean !== input.value) input.value = clean
      seen = clean
      paint()
      if (clean.length === CODE_LENGTH) reveal()
    }, POLL_MS)

    if (input.hasAttribute('autofocus')) {
      input.focus()
      place(input.value.length)
    } else paint()
  }

  const start = () => document.querySelectorAll('[data-bts-code]').forEach(enhance)

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true })
  else start()
})()
