import { useCallback, useState } from 'react'

// The width the calendar has: decides whether the vertical grid's courts fit at 44 px or need their own scroll box.
export const useElementWidth = () => {
  const [width, setWidth] = useState(0)
  const ref = useCallback((node: HTMLDivElement | null) => {
    if (!node) return undefined
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setWidth(entry.contentRect.width)
    })
    observer.observe(node)
    return () => {
      observer.disconnect()
    }
  }, [])
  return { width, ref }
}
