import { useState } from 'react'
import { useMediaQuery } from '@mui/material'

import { px } from 'src/app/theme'
import { mockupTokens } from 'src/app/tokens'

import { storedMapOpen, storeMapOpen } from './booking.storage'

import type { BookingPickMode } from 'src/api/model'

const WINDOW = `(min-width: ${px(mockupTokens.courtMap.windowFrom)})`

// screen-booking-timeslots T21, T28, T29: from 1000 px the court map is a floating window; narrower screens keep it in the
// page.
export const useFloatingMap = () => useMediaQuery(WINDOW, { noSsr: true })

// Open or minimised, remembered by the device for each mode.
export const useMapOpen = (mode: BookingPickMode, byDefault: boolean) => {
  const [open, setOpen] = useState(() => storedMapOpen(mode) ?? byDefault)
  const change = (next: boolean) => {
    setOpen(next)
    storeMapOpen(mode, next)
  }
  return [open, change] as const
}
