import { NavLink } from 'react-router'
import { styled } from '@mui/material/styles'

import { navItem } from 'src/app/navItem'
import { focusRing, layout } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'
import { CentreHomeLink } from 'src/components/CentreHomeLink'

const { calendar, customerNav, space, type } = mockupTokens

export const Shell = styled('div')(({ theme }) => ({
  minHeight: '100dvh',
  display: 'flex',
  flexDirection: 'column',
  backgroundColor: theme.vars.palette.background.default,
}))

// Desktop top bar (mockup .cd-top, screen-customer-nav N1): a floating card on the page's own side edges, which stops
// with the widest page; the phone uses the bottom tab bar instead.
export const TopBar = styled('header')(({ theme }) => ({
  display: 'none',
  [theme.breakpoints.up('md')]: {
    display: 'flex',
    alignItems: 'center',
    gap: theme.spacing(layout.gap),
    alignSelf: 'center',
    width: `calc(100% - ${theme.spacing(layout.pageInset * 2)})`,
    maxWidth: calendar.pageMaxWidth - 2 * customerNav.pageInset,
    marginTop: customerNav.edge,
    padding: theme.spacing(4, 6),
    borderRadius: tokens.space.radiusContainer,
    backgroundColor: theme.vars.palette.background.paper,
    boxShadow: theme.vars.palette.shadow.container,
  },
}))

export const TopBarLogo = styled(CentreHomeLink)(({ theme }) => ({ marginRight: theme.spacing(9) }))

export const TopNav = styled('nav')(({ theme }) => ({ display: 'flex', gap: theme.spacing(2), flex: 1 }))

export const TopNavLink = styled(NavLink)(({ theme }) => ({
  ...navItem(theme),
  gap: theme.spacing(4),
  padding: theme.spacing(0, 7),
  ...focusRing(theme),
}))

export const AccountLink = styled(NavLink)(({ theme }) => ({
  width: tokens.space.minTarget,
  height: tokens.space.minTarget,
  borderRadius: space.controlRadius,
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  textDecoration: 'none',
  ...focusRing(theme),
}))

type MainPage = 'column' | 'wide' | 'home'

// The booking picker breaks out of the 1120 px customer column up to 2080 px, centred (screen-booking-calendar C9);
// the centre home uses the same cap with its own page padding from 1280 and 1800 px (screen-public-home H4–H9).
export const Main = styled('main', { shouldForwardProp: (prop) => prop !== 'page' })<{ page: MainPage }>(
  ({ theme, page }) => ({
    flex: 1,
    width: '100%',
    display: 'flex',
    flexDirection: 'column',
    gap: theme.spacing(layout.section),
    padding: theme.spacing(2, layout.card, layout.section),
    [theme.breakpoints.up('md')]: {
      maxWidth: page === 'column' ? space.contentMaxWidth : calendar.pageMaxWidth,
      margin: '0 auto',
      padding: theme.spacing(14, layout.pageInset, 18),
    },
    ...(page === 'home' && {
      [theme.breakpoints.up(calendar.horizontalFrom)]: { padding: theme.spacing(16, 16, 20) },
      [theme.breakpoints.up(calendar.wideFrom)]: { padding: theme.spacing(20, 20, 24) },
    }),
  }),
)

// Phone bottom tab bar (mockup .tabbar), sticky so it stays within thumb reach.
export const TabBar = styled('nav')(({ theme }) => ({
  position: 'sticky',
  bottom: 0,
  display: 'grid',
  gridAutoFlow: 'column',
  gridAutoColumns: '1fr',
  padding: theme.spacing(4, 4, 9),
  backgroundColor: theme.vars.palette.background.paper,
  boxShadow: `0 -${String(space.hairline)}px 0 ${theme.vars.palette.divider}`,
  [theme.breakpoints.up('md')]: { display: 'none' },
}))

export const TabLink = styled(NavLink)(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  gap: theme.spacing(1),
  minHeight: tokens.space.minTarget,
  padding: theme.spacing(3, 0),
  borderRadius: space.dayRadius,
  fontSize: type.tabLabel.size,
  fontWeight: type.tabLabel.weight,
  lineHeight: type.tabLabel.lineHeight,
  color: theme.vars.palette.text.secondary,
  textDecoration: 'none',
  '&.active': { color: theme.vars.palette.accentInk },
  ...focusRing(theme),
}))
