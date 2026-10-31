import { type RefObject, useEffect, useState } from 'react'

// True once the element has passed the top of the screen; below the fold it has not.
export const useStripShown = (sentinel: RefObject<HTMLElement | null>) => {
  const [shown, setShown] = useState(false)
  useEffect(() => {
    const element = sentinel.current
    if (!element || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver((entries) => {
      const entry = entries[entries.length - 1]
      if (entry) setShown(entry.boundingClientRect.top < 0)
    })
    observer.observe(element)
    return () => {
      observer.disconnect()
    }
  }, [sentinel])
  return shown
}
