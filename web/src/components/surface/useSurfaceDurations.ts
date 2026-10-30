import { useMediaQuery } from '@mui/material'

import { motion, reducedMotionQuery } from 'src/app/motion'

// Surfaces enter through a CSS animation (reduced-motion aware); the transition only fades them out.
export const useSurfaceDurations = () => {
  const scale = useMediaQuery(reducedMotionQuery, { noSsr: true }) ? 1 / 2 : 1
  return {
    exitOnly: { enter: 0, exit: motion.exit * scale },
    backdrop: { enter: motion.enter * scale, exit: motion.exit * scale },
  }
}
