import { NavLink } from 'react-router'
import { styled } from '@mui/material/styles'

import { navItem } from 'src/app/navItem'
import { focusRing, layout } from 'src/app/theme'
import { mockupTokens } from 'src/app/tokens'

import { visuallyHidden } from './visuallyHidden'

const { space } = mockupTokens

// The desktop shells with a sidebar (staff, platform console): the sidebar column, then the page.
export const Shell = styled('div')(({ theme }) => ({
  minHeight: '100dvh',
  display: 'flex',
  flexDirection: 'column',
  backgroundColor: theme.vars.palette.background.default,
  [theme.breakpoints.up('md')]: {
    display: 'grid',
    gridTemplateColumns: `${String(space.sidebarWidth)}px minmax(0, 1fr)`,
  },
}))

// Mockup .sidebar: a column on desktop, a wrapping bar above the content on smaller screens.
export const Sidebar = styled('aside')(({ theme }) => ({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: theme.spacing(2),
  padding: theme.spacing(layout.gap, layout.card),
  backgroundColor: theme.vars.palette.background.paper,
  boxShadow: `0 ${String(space.hairline)}px 0 ${theme.vars.palette.divider}`,
  [theme.breakpoints.up('md')]: {
    flexDirection: 'column',
    flexWrap: 'nowrap',
    alignItems: 'stretch',
    position: 'sticky',
    top: 0,
    alignSelf: 'start',
    height: '100dvh',
    padding: theme.spacing(layout.section, 7),
    boxShadow: `${String(space.hairline)}px 0 0 ${theme.vars.palette.divider}`,
  },
}))

// The staff links between the logo and who is signed in, which scroll on their own in a short window. It reaches over
// the sidebar's padding, so the scrollbar sits in that padding and the links' focus rings are not cut off.
export const SideLinks = styled('div')(({ theme }) => ({
  display: 'contents',
  [theme.breakpoints.up('md')]: {
    flex: 1,
    minHeight: 0,
    display: 'flex',
    flexDirection: 'column',
    gap: theme.spacing(2),
    margin: theme.spacing(-2, -7),
    padding: theme.spacing(2, 7),
    overflowY: 'auto',
    overscrollBehavior: 'contain',
    scrollbarWidth: 'thin',
    scrollbarColor: `${theme.vars.palette.divider} transparent`,
  },
}))

export const SideNav = styled('nav')(({ theme }) => ({
  display: 'flex',
  flexWrap: 'wrap',
  gap: theme.spacing(2),
  [theme.breakpoints.up('md')]: { flexDirection: 'column', flexWrap: 'nowrap' },
}))

export const SideNavLink = styled(NavLink)(({ theme }) => ({
  ...navItem(theme),
  gap: theme.spacing(6),
  padding: theme.spacing(0, 6),
  ...focusRing(theme),
}))

// The sign-out target overhangs the row by its inner space and its own inner space is the gap before it, so the icon
// meets the row's edge and the longest role ("Recepce · Refundace") stays on one line in the sidebar's width.
export const Who = styled('div', { shouldForwardProp: (prop) => prop !== 'compact' })<{ compact: boolean }>(
  ({ theme, compact }) => ({
    display: 'flex',
    flexDirection: compact ? 'column' : 'row',
    alignItems: 'center',
    gap: theme.spacing(compact ? 2 : 4),
    marginLeft: 'auto',
    padding: theme.spacing(layout.gap, 0),
    [theme.breakpoints.up('md')]: { marginLeft: 0, marginTop: 'auto' },
    '& > button': { flex: '0 0 auto', margin: compact ? 0 : theme.spacing(0, -6, 0, -4) },
  }),
)

// Without room for it the text is still read out; the avatar's tooltip shows it.
export const WhoText = styled('div', { shouldForwardProp: (prop) => prop !== 'compact' })<{ compact: boolean }>(
  ({ compact }) => (compact ? visuallyHidden : { flex: 1, minWidth: 0 }),
)

export const Main = styled('main', { shouldForwardProp: (prop) => prop !== 'uncapped' })<{ uncapped?: boolean }>(
  ({ theme, uncapped = false }) => ({
    flex: 1,
    display: 'flex',
    flexDirection: 'column',
    gap: theme.spacing(layout.section),
    minWidth: 0,
    padding: theme.spacing(layout.section, layout.card),
    [theme.breakpoints.up('md')]: {
      width: '100%',
      maxWidth: uncapped ? 'none' : space.sidebarMainMaxWidth,
      marginInline: 'auto',
      padding: theme.spacing(layout.section, 12, 14),
    },
  }),
)
