import { useState } from 'react'
import { useMediaQuery } from '@mui/material'
import { useTheme } from '@mui/material/styles'

import { readDevice, writeDevice } from 'src/utils/deviceStorage'

export const STAFF_RAIL_KEY = 'bts-staff-rail'
const COLLAPSED = 'collapsed'
const EXPANDED = 'expanded'

// Whether the staff sidebar is the narrow rail: a per-device choice for desktop widths, read before the first paint.
export const useStaffRail = () => {
  const theme = useTheme()
  const desktop = useMediaQuery(theme.breakpoints.up('md'), { noSsr: true })
  const [collapsed, setCollapsed] = useState(() => readDevice(STAFF_RAIL_KEY) === COLLAPSED)
  const toggle = () => {
    writeDevice(STAFF_RAIL_KEY, collapsed ? EXPANDED : COLLAPSED)
    setCollapsed(!collapsed)
  }
  return { desktop, rail: desktop && collapsed, toggle }
}
