import { useRef } from 'react'
import { Box, Collapse, useMediaQuery } from '@mui/material'

import { tokens } from 'src/app/tokens'

import type { ReactNode } from 'react'

const { motion } = tokens

type CollapseAwayProps = { shown: boolean; children: ReactNode }

// A block that leaves by folding upwards: its height closes while it fades and drifts up by the rise, so what is below
// follows smoothly instead of jumping. It keeps the last content it had while it leaves. Instant under reduced motion.
export const CollapseAway = ({ shown, children }: CollapseAwayProps) => {
  const reduced = useMediaQuery('(prefers-reduced-motion: reduce)')
  const last = useRef(children)
  if (shown) last.current = children
  const duration = reduced ? 0 : motion.state
  return (
    <Collapse in={shown} timeout={duration} easing={motion.ease} unmountOnExit appear={false}>
      <Box
        sx={{
          opacity: shown ? 1 : 0,
          transform: shown ? 'none' : `translateY(-${String(motion.rise)}px)`,
          transition: `opacity ${String(duration)}ms ${motion.ease}, transform ${String(duration)}ms ${motion.ease}`,
        }}
      >
        {shown ? children : last.current}
      </Box>
    </Collapse>
  )
}
