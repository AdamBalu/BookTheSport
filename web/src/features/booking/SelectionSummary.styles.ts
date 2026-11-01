import { ButtonBase } from '@mui/material'
import { styled, type Theme } from '@mui/material/styles'

import { enterAnimation, motion, ms, pressable, reducedMotionQuery, sizeMorph } from 'src/app/motion'
import { focusRing, layout, px } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'
import { FLOAT_REACH } from 'src/components/floatingRoom'
import { TOAST_FLOOR } from 'src/components/toastFloor'

import { DENSE } from './DayColumn.styles'

const { booking, calendar, space, type } = mockupTokens

// Mockup .dock: the running selection under the picker; a column when it carries a note and a full-width action
// (.bk-dock-col), and on the desktop the wider padding of the floating bar.
export const Dock = styled('section', { shouldForwardProp: (prop) => prop !== 'column' && prop !== 'sticky' })<{
  column: boolean
  sticky?: boolean
}>(({ theme, column, sticky = false }) => ({
  display: 'flex',
  flexDirection: column ? 'column' : 'row',
  alignItems: column ? 'stretch' : 'center',
  gap: theme.spacing(column ? layout.gap : 6),
  padding: theme.spacing(8),
  borderRadius: tokens.space.radiusContainer,
  backgroundColor: theme.vars.palette.background.paper,
  boxShadow: `${booking.dockShadow}, ${theme.vars.palette.shadow.card}`,
  ...enterAnimation(motion.surfaceRise),
  // The phone's dock stays above the tab bar while the day scrolls under it (screen-booking-calendar C1–C6).
  ...(sticky && {
    position: 'sticky',
    // Above the tab bar when there is one (its height is the toast floor), else above the screen's edge.
    bottom: `calc(var(${TOAST_FLOOR}, 0px) + ${px(booking.dockFloat)})`,
    zIndex: booking.dockLayer,
    // It stops short of the court map's window, which floats from 1000 px (T29).
    marginRight: `max(0px, var(${FLOAT_REACH}, 0px) - ${theme.spacing(12)})`,
  }),
  [theme.breakpoints.up('md')]: { padding: theme.spacing(8, layout.section) },
}))

export const Grow = styled('div')({ flex: 1, minWidth: 0, overflowWrap: 'anywhere' })

export const Figure = styled('span')({ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' })

// Mockup .bk-hint: the reason the selection cannot go on, in the text colour.
export const Hint = styled('p')(({ theme }) => ({
  margin: 0,
  ...theme.typography.caption,
  fontWeight: type.tooltip.weight,
  color: theme.vars.palette.text.primary,
}))

const RemoveCourt = styled(ButtonBase)(({ theme }) => ({
  width: booking.removeTarget,
  height: booking.removeTarget,
  borderRadius: tokens.space.radius,
  color: theme.vars.palette.text.secondary,
  ...pressable(),
  '&:hover': { backgroundColor: theme.vars.palette.accentTint },
  '& svg': { fontSize: booking.removeIcon },
  ...focusRing(theme),
  [DENSE]: {
    width: tokens.space.minTarget,
    height: tokens.space.minTarget,
    '& svg': { fontSize: booking.tickIcon },
  },
}))

// A chosen block as a row (owner 2026-10-30): "Kurt 2 · 18:00–19:00", its price, ×; a hairline between rows.
export const BlockRows = styled('ul')(({ theme }) => ({
  margin: 0,
  padding: 0,
  listStyle: 'none',
  display: 'flex',
  flexDirection: 'column',
  minWidth: 0,
  '& > li + li': { boxShadow: `0 -${px(space.hairline)} 0 ${theme.vars.palette.divider}` },
}))

export const BlockRow = styled('li')(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  gap: theme.spacing(4),
  minHeight: tokens.space.minTarget,
  minWidth: 0,
  '& > .when': {
    flex: 1,
    minWidth: 0,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    fontVariantNumeric: 'tabular-nums',
  },
  '& > .price': { ...theme.typography.subtitle1, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' },
}))

export const RemoveBlock = styled(RemoveCourt)(({ theme }) => ({ marginRight: theme.spacing(-5) }))

export const TotalRow = styled('div')(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  gap: theme.spacing(6),
  minWidth: 0,
}))

const barSizes = (theme: Theme) => ({
  '& .MuiTypography-h2': { fontSize: px(calendar.floatTotal) },
  '& button': {
    height: px(calendar.floatActionHeight),
    paddingInline: theme.spacing(14),
    fontSize: px(calendar.floatActionFont),
  },
})

// One court, the usual case: the figure and a larger "Pokračovat", at the bottom right under the minimise button.
export const BarEnd = styled('div')(({ theme }) => ({
  flex: 'none',
  alignSelf: 'flex-end',
  display: 'flex',
  alignItems: 'center',
  gap: theme.spacing(8),
  ...barSizes(theme),
}))

// Two courts and more (owner 2026-11-01): after a hairline, the total on one line over "Pokračovat", as wide as the
// button needs. They sit at the bottom, where one court has its button, so it stays put as courts are added.
export const BarZone = styled('div')(({ theme }) => ({
  flex: 'none',
  alignSelf: 'stretch',
  display: 'flex',
  flexDirection: 'column',
  justifyContent: 'flex-end',
  gap: theme.spacing(4),
  marginLeft: theme.spacing(4),
  paddingTop: px(tokens.space.minTarget - tokens.space.cardPadding),
  paddingLeft: theme.spacing(12),
  borderLeft: `${px(space.hairline)} solid ${theme.vars.palette.divider}`,
  ...barSizes(theme),
}))

// The zone's total. It keeps its height while the price loads.
export const BarTotal = styled('div')(({ theme }) => ({
  display: 'flex',
  alignItems: 'baseline',
  gap: theme.spacing(4),
  minHeight: px(calendar.floatTotalRow),
  '& > :last-child': { marginLeft: 'auto' },
}))

const barWidth = (theme: Theme) => `min(${px(calendar.floatWidth)}, calc(100vw - ${theme.spacing(layout.card * 2)}))`

// owner 2026-10-31: from 1280 px the summary floats at the viewport's bottom centre; the pill and the bar centre in it.
// It leaves the centre only as far as the court map's window requires (T28).
export const Floating = styled('div')(({ theme }) => ({
  position: 'fixed',
  right: `max((100% - ${barWidth(theme)}) / 2, var(${FLOAT_REACH}, 0px))`,
  bottom: px(calendar.floatBottom),
  zIndex: booking.dockLayer,
  display: 'flex',
  justifyContent: 'center',
  width: barWidth(theme),
  pointerEvents: 'none',
  transition: `right ${ms(mockupTokens.courtMap.windowMorph)} ${motion.ease}`,
  [`@media ${reducedMotionQuery}`]: { transition: 'none' },
}))

// The box the customer sees. It takes the measured size of what it holds, so the pill grows into the bar and the bar
// follows its courts; the content keeps its own size meanwhile, centred and revealed, so nothing reflows on the way.
export const FloatSurface = styled('div')(({ theme }) => ({
  display: 'flex',
  justifyContent: 'center',
  alignItems: 'flex-end',
  overflow: 'hidden',
  pointerEvents: 'auto',
  backgroundColor: theme.vars.palette.raised,
  boxShadow: theme.vars.palette.shadow.raised,
  borderRadius: tokens.space.radius,
  ...enterAnimation(motion.surfaceRise),
  ...sizeMorph(),
}))

export const FloatContent = styled('div')({
  flex: 'none',
  maxHeight: `calc(100dvh - ${px(calendar.floatTopGap)})`,
  overflowY: 'auto',
})

// Keeps the page scrollable past the floating summary (its measured height plus its offset).
export const FloatSpacer = styled('div')({ flex: '0 0 auto' })

// The surface is the card here: the dock inside gives up its own, and its rise, or changing the courts would replay it.
export const Expanded = styled('div')(({ theme }) => ({
  position: 'relative',
  display: 'flex',
  width: barWidth(theme),
  ...enterAnimation(0),
  '& > section': {
    flex: 1,
    minWidth: 0,
    // Room for the minimise button above "Pokračovat", so neither target covers the other.
    minHeight: px(tokens.space.minTarget + calendar.floatActionHeight + tokens.space.cardPadding),
    gap: theme.spacing(8),
    padding: theme.spacing(layout.card, 12),
    borderRadius: 0,
    backgroundColor: 'transparent',
    boxShadow: 'none',
    animation: 'none',
  },
}))

// The surface clips, so a focus ring on a control that touches its edge goes inside.
const insideRing = (theme: Theme) => ({
  '&.Mui-focusVisible, &:focus-visible': {
    outline: `${px(space.focusRing)} solid ${theme.vars.palette.accentInk}`,
    outlineOffset: px(-space.focusRing),
  },
})

// The card's minimise (owner 2026-10-31): a 44 px target in its top-right corner, a small minus with a smaller hover.
export const HideButton = styled(ButtonBase)(({ theme }) => ({
  position: 'absolute',
  top: 0,
  right: 0,
  width: tokens.space.minTarget,
  height: tokens.space.minTarget,
  color: theme.vars.palette.text.secondary,
  ...pressable(),
  '&::before': { content: '""', position: 'absolute', inset: theme.spacing(4), borderRadius: space.controlRadius },
  '&:hover::before': { backgroundColor: theme.vars.palette.accentTint },
  '& svg': { position: 'relative', fontSize: booking.tickIcon },
  ...insideRing(theme),
}))

export const PillButton = styled(ButtonBase)(({ theme }) => ({
  gap: theme.spacing(3),
  minHeight: tokens.space.minTarget,
  padding: theme.spacing(0, 8),
  ...theme.typography.subtitle1,
  color: theme.vars.palette.accentInk,
  ...pressable(),
  '&:hover': { backgroundColor: theme.vars.palette.accentTint },
  '& svg': { fontSize: booking.tickIcon },
  ...insideRing(theme),
  ...enterAnimation(0),
}))

export const Pill = styled('p')(({ theme }) => ({
  margin: 0,
  display: 'flex',
  alignItems: 'center',
  minHeight: tokens.space.minTarget,
  padding: theme.spacing(0, 8),
  ...theme.typography.subtitle1,
  color: theme.vars.palette.text.secondary,
  ...enterAnimation(0),
}))
