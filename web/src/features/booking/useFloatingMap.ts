import { useState } from 'react'
import { useMediaQuery } from '@mui/material'

import { px } from 'src/app/theme'
import { mockupTokens } from 'src/app/tokens'

import { storedMapOpen, storeMapOpen } from './booking.storage'

const WINDOW = `(min-width: ${px(mockupTokens.courtMap.windowFrom)})`

// screen-booking-timeslots T21, T28, T29: from 1000 px the court map is a floating window; narrower screens keep it in the
// page.
export const useFloatingMap = () => useMediaQuery(WINDOW, { noSsr: true })

// Open by default, or as this device left it.
export const useMapOpen = () => {
  const [open, setOpen] = useState(() => storedMapOpen() ?? true)
  const change = (next: boolean) => {
    setOpen(next)
    storeMapOpen(next)
  }
  return [open, change] as const
}
