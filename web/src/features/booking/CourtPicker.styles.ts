import { styled } from '@mui/material/styles'

import { motion, ms, reducedMotionQuery } from 'src/app/motion'
import { layout, px } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'

import { DAY_HEAD_TOP } from './courtHighlight'
import { TILE_COLUMNS } from './CourtMap.styles'
import { CourtChip } from './DayColumn.styles'

const { booking, calendar, courtMap } = mockupTokens

const FINE = '@media (pointer: fine)'

// Mockup .cm-layout: the rows under the map; from 1280 px the map's panel beside them.
export const PickerLayout = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.section),
  minWidth: 0,
  [theme.breakpoints.up(calendar.horizontalFrom)]: {
    display: 'grid',
    gridTemplateColumns: `${px(courtMap.sideWidth)} minmax(0, 1fr)`,
    gap: theme.spacing(booking.dayColumnGap / 2),
    alignItems: 'start',
  },
}))

// Mockup .cm-full and .cm-side: a day's surface; beside the rows it stays in view, clear of the floating summary.
export const MapSurface = styled('section')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.gap),
  minWidth: 0,
  padding: theme.spacing(6),
  borderRadius: tokens.space.radius,
  backgroundColor: theme.vars.palette.background.paper,
  boxShadow: theme.vars.palette.shadow.card,
  [theme.breakpoints.up(calendar.horizontalFrom)]: {
    [TILE_COLUMNS]: courtMap.sideColumns,
    position: 'sticky',
    top: courtMap.sideTop,
    maxHeight: `calc(100dvh - ${px(courtMap.sideTop + courtMap.sideBottomReserve)})`,
  },
}))

// A long list of courts scrolls here and never pushes the panel off screen.
export const MapScroll = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.gap),
  minHeight: 0,
  overflowY: 'auto',
  overscrollBehavior: 'contain',
}))

// The anchor is kept by hand on every browser (useRowAnchor); the sticky day names need `--day-head-top` under the strip.
export const RowsHost = styled('div')(({ theme }) => ({
  minWidth: 0,
  overflowAnchor: 'none',
  [theme.breakpoints.down(calendar.horizontalFrom)]: {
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
  [theme.breakpoints.up(calendar.horizontalFrom)]: { display: 'none' },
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

// A chip's look, at a touch target's height under any pointer.
export const StripToggle = styled(CourtChip)(({ theme }) => ({
  flex: 'none',
  whiteSpace: 'nowrap',
  [FINE]: {
    minHeight: tokens.space.minTarget,
    padding: theme.spacing(0, 6),
    borderRadius: booking.timeRadius,
  },
}))

export const StripClear = styled('div')({ flex: 'none' })
