import { useEffect, useState } from 'react'

import { motion } from 'src/app/motion'
import { useInShell } from 'src/components/inShellContext'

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

// In a page: a shell's one entrance (ShellOutlet, LoadSwap) already brings its content in, so nothing enters a second time.
export const usePageSettled = () => {
  const settled = useSettled()
  return useInShell() || settled
}
