import { useEffect, useRef, useState } from 'react'

import { motion } from 'src/app/motion'

// A loader shows only after loaderDelay, then stays at least loaderMin, so quick loads never flicker.
export const useLoaderVisibility = (loading: boolean) => {
  const [visible, setVisible] = useState(false)
  const shownAt = useRef<number | null>(null)

  useEffect(() => {
    if (loading) {
      const timer = window.setTimeout(() => {
        shownAt.current = Date.now()
        setVisible(true)
      }, motion.loaderDelay)
      return () => {
        window.clearTimeout(timer)
      }
    }
    if (shownAt.current === null) return undefined
    const remaining = Math.max(0, shownAt.current + motion.loaderMin - Date.now())
    const timer = window.setTimeout(() => {
      shownAt.current = null
      setVisible(false)
    }, remaining)
    return () => {
      window.clearTimeout(timer)
    }
  }, [loading])

  return { showLoader: visible, showContent: !loading && !visible }
}
