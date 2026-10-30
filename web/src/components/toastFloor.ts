import { px } from 'src/app/theme'

export const TOAST_FLOOR = '--toast-floor'

const floors = new Set<HTMLElement>()
let observer: ResizeObserver | undefined

// The height from the viewport's bottom edge up to the highest visible floor; a hidden one (the tab bar from md up)
// has no box. Re-measured after an animation ends, because a sheet's rise moves its footer while it enters.
const measure = () => {
  const tops = Array.from(floors, (floor) => floor.getBoundingClientRect())
    .filter((rect) => rect.height > 0)
    .map((rect) => rect.top)
  const root = document.documentElement.style
  if (tops.length === 0) root.removeProperty(TOAST_FLOOR)
  else root.setProperty(TOAST_FLOOR, px(Math.max(0, window.innerHeight - Math.min(...tops))))
}

const watch = (floor: HTMLElement) => {
  if (floors.size === 0) {
    observer = new ResizeObserver(measure)
    window.addEventListener('resize', measure)
    document.addEventListener('animationend', measure)
  }
  floors.add(floor)
  observer?.observe(floor)
  measure()
  return () => {
    floors.delete(floor)
    observer?.unobserve(floor)
    if (floors.size === 0) {
      observer?.disconnect()
      window.removeEventListener('resize', measure)
      document.removeEventListener('animationend', measure)
    }
    measure()
  }
}

// A ref for what docks at the bottom of the viewport (a sheet's footer, the tab bar): toasts sit above it.
export const toastFloor = (floor: HTMLElement | null) => (floor ? watch(floor) : undefined)
