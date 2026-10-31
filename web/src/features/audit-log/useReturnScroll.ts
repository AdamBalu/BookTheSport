import { useLayoutEffect, useRef } from 'react'

const positions = new Map<string, number>()

// Where the page stood when this visit to the list was left. The browser's own restoration can run before the rows
// exist. The number need not outlive the page: after a reload the browser's own attempt is enough.
export const useReturnScroll = (visit: string, ready: boolean) => {
  const restored = useRef(false)
  useLayoutEffect(() => {
    if (!ready || restored.current) return
    restored.current = true
    const top = positions.get(visit)
    if (top) window.scrollTo(0, top)
  }, [visit, ready])
  useLayoutEffect(
    () => () => {
      if (restored.current) positions.set(visit, window.scrollY)
    },
    [visit],
  )
}
