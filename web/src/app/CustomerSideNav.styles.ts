import { Link, NavLink } from 'react-router'
import { ButtonBase } from '@mui/material'
import { styled, type Theme } from '@mui/material/styles'

import { CentreLogo } from 'src/components/CentreLogo'

import { motion, ms, reducedMotionQuery } from './motion'
import { navItem } from './navItem'
import { focusRing } from './theme'
import { mockupTokens, tokens } from './tokens'

const { customerNav, space } = mockupTokens

export const RAIL = '[data-collapsed="true"]'
const ITEM = ':is(a, button)'

// Mockup .cn-side: fixed in the page's empty left margin, so collapsing it moves nothing else.
export const Side = styled('header')(({ theme }) => ({
  position: 'fixed',
  top: customerNav.edge,
  left: customerNav.edge,
  zIndex: theme.zIndex.appBar,
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(2),
  width: customerNav.sideWidth,
  padding: theme.spacing(4),
  borderRadius: tokens.space.radiusContainer,
  backgroundColor: theme.vars.palette.background.paper,
  boxShadow: theme.vars.palette.shadow.container,
  transition: `width ${ms(customerNav.morph)} ${motion.ease}`,
  [`&${RAIL}`]: { width: customerNav.railWidth },
  [`@media ${reducedMotionQuery}`]: { transition: 'none' },
}))

export const SideList = styled('nav')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(2),
}))

// Below the sections, a step apart from them.
export const SideFoot = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(2),
  marginTop: theme.spacing(4),
}))

// Every entry keeps its icon where it is when the card narrows to the rail, and every label starts on one line.
const sideItem = (theme: Theme) => ({
  ...navItem(theme),
  position: 'relative' as const,
  width: '100%',
  gap: theme.spacing(6),
  paddingInline: theme.spacing(5),
  ...focusRing(theme),
})

export const SideLink = styled(NavLink)(({ theme }) => sideItem(theme))

export const SideButton = styled(ButtonBase)(({ theme }) => ({ ...sideItem(theme), justifyContent: 'flex-start' }))

export const SideAccountButton = styled(ButtonBase)(({ theme }) => ({
  ...sideItem(theme),
  justifyContent: 'flex-start',
  gap: theme.spacing(3),
  paddingInline: theme.spacing(2, 3),
  '&[aria-expanded="true"]': { backgroundColor: theme.vars.palette.accentTint },
  // The chevron narrows with the card as it morphs out of the rail, rather than sticking out of it.
  '& > svg': { flexShrink: 1, minWidth: 0 },
}))

export const SideHomeLink = styled(Link)(({ theme }) => ({
  position: 'relative',
  display: 'flex',
  alignItems: 'center',
  gap: theme.spacing(4),
  width: '100%',
  minHeight: tokens.space.minTarget,
  paddingInline: theme.spacing(3, 5),
  marginBottom: theme.spacing(2),
  borderRadius: space.controlRadius,
  color: theme.vars.palette.text.primary,
  textDecoration: 'none',
  ...theme.typography.body1,
  fontWeight: tokens.type.cardTitle.weight,
  ...focusRing(theme),
}))

// The rail keeps a wide uploaded logo inside its one square.
export const SideLogo = styled(CentreLogo)({
  flexShrink: 0,
  [`${RAIL} & img`]: { maxWidth: space.logoMark },
})

// In the card: the entry's own text. On the rail: its name on the raised surface, on hover and keyboard focus. The text
// stays in the entry either way, so its accessible name never changes.
export const SideLabel = styled('span')(({ theme }) => ({
  flex: 1,
  minWidth: 0,
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
  textAlign: 'left',
  transition: `opacity ${ms(customerNav.morph)} ${motion.ease}`,
  [`${RAIL} &`]: {
    position: 'absolute',
    top: '50%',
    left: `calc(100% + ${theme.spacing(8)})`,
    flex: 'none',
    overflow: 'visible',
    padding: theme.spacing(3, 6),
    borderRadius: space.segmentRadius,
    backgroundColor: theme.vars.palette.raised,
    boxShadow: theme.vars.palette.shadow.raised,
    color: theme.vars.palette.text.primary,
    ...theme.typography.subtitle1,
    transform: 'translateY(-50%)',
    opacity: 0,
    pointerEvents: 'none',
    transition: 'none',
  },
  [`${RAIL} ${ITEM}:focus-visible > &`]: {
    opacity: 1,
    transition: `opacity ${ms(customerNav.label)} ${motion.ease}`,
  },
  '@media (hover: hover)': {
    [`${RAIL} ${ITEM}:hover > &`]: {
      opacity: 1,
      transition: `opacity ${ms(customerNav.label)} ${motion.ease}`,
    },
  },
}))

// A centre's name is longer than a section's: two lines in the card, then an ellipsis; one line on the rail.
export const SideCentreName = styled(SideLabel)({
  display: '-webkit-box',
  WebkitBoxOrient: 'vertical',
  WebkitLineClamp: 2,
  whiteSpace: 'normal',
  overflowWrap: 'anywhere',
  [`${RAIL} &`]: { display: 'block', whiteSpace: 'nowrap' },
})
