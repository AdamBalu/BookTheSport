import { type CSSObject, styled, type Theme } from '@mui/material/styles'

import { markFade, motion, ms, reducedMotionQuery } from 'src/app/motion'
import { layout, px } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'

import { DAY_HEAD_TOP } from './courtHighlight'
import { CourtChip, DENSE } from './DayColumn.styles'

const { booking, courtMap, space } = mockupTokens
const focusRingReach = space.focusRing * 2

// The map, in the page or floating, and the rows.
export const PickerLayout = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.section),
  minWidth: 0,
}))

// Mockup .cm-full: a day's surface.
export const MapSurface = styled('section')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.gap),
  minWidth: 0,
  padding: theme.spacing(6),
  borderRadius: tokens.space.radius,
  backgroundColor: theme.vars.palette.background.paper,
  boxShadow: theme.vars.palette.shadow.card,
}))

// In the floating window a long list of courts scrolls here and never pushes the panel off screen, and the page behind
// stays put; room for a tile's focus ring, which a scroll edge would cut, taken back by the margin. In the page the map is
// as tall as it needs: there a scroll container with `contain` would keep a finger from the page, even with nothing to scroll.
export const MapScroll = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.gap),
  minHeight: 0,
  margin: -focusRingReach,
  padding: focusRingReach,
  [theme.breakpoints.up(courtMap.windowFrom)]: { overflowY: 'auto', overscrollBehavior: 'contain' },
}))

// The anchor is kept by hand on every browser (useRowAnchor); the sticky day names need `--day-head-top` under the strip.
export const RowsHost = styled('div')(({ theme }) => ({
  minWidth: 0,
  overflowAnchor: 'none',
  [theme.breakpoints.down(courtMap.windowFrom)]: {
    '&[data-strip="true"]': { [DAY_HEAD_TOP]: px(courtMap.stripHeight) },
  },
}))

export const StripSentinel = styled('span')({ display: 'block', height: 0 })

// No height of its own: the strip arrives over the rows, which do not move.
export const StripDock = styled('div')(({ theme }) => ({
  position: 'sticky',
  top: 0,
  height: 0,
  zIndex: courtMap.stripLayer,
  [theme.breakpoints.up(courtMap.windowFrom)]: { display: 'none' },
}))

// Mockup .cm-strip: edge to edge, raised, sliding in as the map leaves the screen.
export const Strip = styled('div')(({ theme }) => ({
  position: 'absolute',
  top: 0,
  left: theme.spacing(-layout.card),
  right: theme.spacing(-layout.card),
  height: courtMap.stripHeight,
  display: 'flex',
  alignItems: 'center',
  backgroundColor: theme.vars.palette.raised,
  boxShadow: theme.vars.palette.shadow.raised,
  transform: 'translateY(-100%)',
  opacity: 0,
  visibility: 'hidden',
  transition: `transform ${ms(motion.state)} ${motion.ease}, opacity ${ms(motion.state)} ${motion.ease}, visibility 0s linear ${ms(motion.state)}`,
  '&[data-shown="true"]': {
    transform: 'none',
    opacity: 1,
    visibility: 'visible',
    transition: `transform ${ms(motion.state)} ${motion.ease}, opacity ${ms(motion.state)} ${motion.ease}`,
  },
  [`@media ${reducedMotionQuery}`]: {
    transform: 'none',
    transition: 'none',
    '&[data-shown="true"]': { transition: 'none' },
  },
  [theme.breakpoints.up('md')]: { left: theme.spacing(-12), right: theme.spacing(-12) },
}))

export const StripList = styled('div')(({ theme }) => ({
  flex: 1,
  display: 'flex',
  alignItems: 'center',
  gap: theme.spacing(booking.timeGap / 2),
  minWidth: 0,
  height: '100%',
  padding: theme.spacing(0, layout.card),
  overflowX: 'auto',
  overscrollBehaviorX: 'contain',
  scrollbarWidth: 'none',
}))

// A chip's look, at a touch target's height under any pointer, in the strip's own height; the check takes no room, so a tap
// moves nothing in the list.
const stripToggle = (theme: Theme): CSSObject => ({
  flex: 'none',
  minHeight: tokens.space.minTarget,
  padding: theme.spacing(0, 8),
  borderRadius: booking.timeRadius,
  fontSize: theme.typography.caption.fontSize,
  whiteSpace: 'nowrap',
  '& svg': {
    position: 'absolute',
    top: courtMap.stripCheckInset,
    right: courtMap.stripCheckInset,
    fontSize: courtMap.stripCheck,
  },
})

export const StripToggle = styled(CourtChip)(({ theme }) => ({
  ...stripToggle(theme),
  ...markFade('background-color, color, box-shadow'),
  [DENSE]: stripToggle(theme),
  // The strip's list scrolls, so its edges cut anything further out than the 3 px left around a chip.
  '&:focus-visible': { outlineOffset: px(space.hairline) },
}))

export const StripClear = styled('div')({ flex: 'none' })
