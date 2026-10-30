const open: (() => void)[] = []

// A modal or a menu stops its own Esc from bubbling, so it closes before any toast does.
const onKeyDown = (event: KeyboardEvent) => {
  if (event.key !== 'Escape' || event.defaultPrevented) return
  open.pop()?.()
}

// Esc closes the newest persistent toast; the returned function forgets it again.
export const closeOnEscape = (close: () => void) => {
  if (open.length === 0) document.addEventListener('keydown', onKeyDown)
  open.push(close)
  return () => {
    const index = open.indexOf(close)
    if (index !== -1) open.splice(index, 1)
    if (open.length === 0) document.removeEventListener('keydown', onKeyDown)
  }
}
