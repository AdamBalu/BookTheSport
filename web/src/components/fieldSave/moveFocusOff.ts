const TABBABLE =
  'a[href], button:not(:disabled), input:not(:disabled):not([type="hidden"]), select:not(:disabled), textarea:not(:disabled), [tabindex]'

// Moves focus off an element that stopped being a control, to where Tab would have gone next (or back, at the end),
// staying inside an open dialog. Something that cannot take focus (hidden by CSS) is passed over, so `focus()` decides.
export const moveFocusOff = (element: HTMLElement) => {
  const scope = element.closest('[role="dialog"]') ?? document.body
  const all = [...scope.querySelectorAll<HTMLElement>(TABBABLE)].filter(
    (candidate) =>
      candidate === element || (candidate.tabIndex >= 0 && !candidate.closest('[aria-hidden="true"], [inert]')),
  )
  const at = all.indexOf(element)
  for (const candidate of [...all.slice(at + 1), ...all.slice(0, Math.max(at, 0)).reverse()]) {
    candidate.focus()
    if (document.activeElement === candidate) return
  }
  element.blur()
}
