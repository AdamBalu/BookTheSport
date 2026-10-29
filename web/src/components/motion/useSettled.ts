import { useEffect, useState } from 'react'

import { motion } from 'src/app/motion'

const SETTLE_AFTER = motion.enter + (motion.staggerCap - 1) * motion.stagger

// Entrance animations play on mount only; once settled, children inserted later appear without one.
export const useSettled = () => {
  const [settled, setSettled] = useState(false)
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setSettled(true)
    }, SETTLE_AFTER)
    return () => {
      window.clearTimeout(timer)
    }
  }, [])
  return settled
}
