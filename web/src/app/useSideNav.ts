import { useState } from 'react'
import { useMediaQuery } from '@mui/material'

import { readDevice, writeDevice } from 'src/utils/deviceStorage'

import { px } from './theme'
import { mockupTokens } from './tokens'

const { calendar, customerNav } = mockupTokens

const COLLAPSED_KEY = 'bts-customer-nav-collapsed'
const COLLAPSED = 'collapsed'

// The narrowest left margin of any customer screen is the booking calendar's: it fills the window up to its cap, then
// centres. The side navigation appears where that margin holds the card and its gaps, so no page gives up any width.
const sideNavReach = customerNav.edge + customerNav.sideWidth + customerNav.gap
export const SIDE_NAV_FROM =
  calendar.pageMaxWidth + 2 * (sideNavReach - customerNav.pageInset) + customerNav.scrollbarRoom

export const useSideNavFits = () => useMediaQuery(`(min-width: ${px(SIDE_NAV_FROM)})`, { noSsr: true })

// Expanded by default, or as this device left it.
export const useSideNavCollapsed = () => {
  const [collapsed, setCollapsed] = useState(() => readDevice(COLLAPSED_KEY) === COLLAPSED)
  const toggle = () => {
    setCollapsed(!collapsed)
    writeDevice(COLLAPSED_KEY, collapsed ? 'expanded' : COLLAPSED)
  }
  return [collapsed, toggle] as const
}
