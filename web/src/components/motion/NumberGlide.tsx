import { useEffect, useRef, useState } from 'react'
import { useMediaQuery } from '@mui/material'

import { motion, reducedMotionQuery } from 'src/app/motion'

type NumberGlideProps = {
  value: number
  format: (value: number) => string
  step?: number
  from?: number
  duration?: number
  delay?: number
}

const easeOut = (progress: number) => 1 - (1 - progress) ** 3

// Design-language rule 3: a changing number counts to its new value over the enter duration (whole `step`s on the
// way), instantly under reduced motion; `from` glides on arrival too. The animation frames are the effect's external sync.
export const NumberGlide = ({
  value,
  format,
  step = 1,
  from: start = value,
  duration = motion.enter,
  delay = 0,
}: NumberGlideProps) => {
  const reduced = useMediaQuery(reducedMotionQuery, { noSsr: true })
  const [shown, setShown] = useState(start)
  const current = useRef(start)

  useEffect(() => {
    if (reduced) {
      current.current = value
      return undefined
    }
    const from = current.current
    let began: number | null = null
    let frame = 0
    const tick = (now: number) => {
      began ??= now
      const progress = Math.min(1, Math.max(0, now - began - delay) / duration)
      const next = progress === 1 ? value : Math.round((from + (value - from) * easeOut(progress)) / step) * step
      current.current = next
      setShown(next)
      if (progress < 1) frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(frame)
    }
  }, [value, reduced, step, duration, delay])

  return <>{format(reduced ? value : shown)}</>
}
