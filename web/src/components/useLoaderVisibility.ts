import { useEffect, useRef, useState } from 'react'

import { motion } from 'src/app/motion'

type LoaderTiming = { delay?: number; min?: number; shown?: boolean; onHide?: () => void }

// A loader shows only after its delay, then stays at least its minimum, so quick loads never flicker. A skeleton waits
// less than the page loader (LoadSwap); `shown` starts it at once; onHide runs just before the loader leaves.
export const useLoaderVisibility = (
  loading: boolean,
  { delay = motion.loaderDelay, min = motion.loaderMin, shown = false, onHide }: LoaderTiming = {},
) => {
  const [visible, setVisible] = useState(shown && loading)
  const shownAt = useRef<number | null>(visible ? Date.now() : null)
  const hide = useRef(onHide)
  hide.current = onHide

  useEffect(() => {
    if (loading) {
      const timer = window.setTimeout(() => {
        shownAt.current = Date.now()
        setVisible(true)
      }, delay)
      return () => {
        window.clearTimeout(timer)
      }
    }
    if (shownAt.current === null) return undefined
    const remaining = Math.max(0, shownAt.current + min - Date.now())
    const timer = window.setTimeout(() => {
      shownAt.current = null
      hide.current?.()
      setVisible(false)
    }, remaining)
    return () => {
      window.clearTimeout(timer)
    }
  }, [loading, delay, min])

  return { showLoader: visible, showContent: !loading && !visible }
}
