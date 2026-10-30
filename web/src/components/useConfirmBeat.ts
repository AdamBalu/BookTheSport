import { useState } from 'react'

import { motion } from 'src/app/motion'

// How long a confirmed action shows its done label before what it changed moves on (mockup data-confirm).
const CONFIRM_DONE_MS = motion.enter * 2

// The confirm interaction's beat (design language 5.2/2): `play` shows the done label, then runs `then`.
export const useConfirmBeat = () => {
  const [done, setDone] = useState(false)
  const play = (then: () => void) => {
    setDone(true)
    setTimeout(() => {
      setDone(false)
      then()
    }, CONFIRM_DONE_MS)
  }
  return { done, play }
}
