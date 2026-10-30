import { useCallback, useState } from 'react'

// An element's box as it changes (a ResizeObserver): the calendar's width decides whether the vertical grid's courts
// fit at 44 px; the floating summary's height is the room the page keeps free under the content.
export const useElementSize = () => {
  const [size, setSize] = useState({ width: 0, height: 0 })
  const ref = useCallback((node: HTMLDivElement | null) => {
    if (!node) return undefined
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setSize({ width: entry.contentRect.width, height: entry.contentRect.height })
    })
    observer.observe(node)
    return () => {
      observer.disconnect()
    }
  }, [])
  return { ...size, ref }
}
