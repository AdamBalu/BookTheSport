import { styled } from '@mui/material/styles'

import { motion, staggeredEnter, trackHover } from 'src/app/motion'
import { px } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'
import { visuallyHidden } from 'src/components/visuallyHidden'

import { Between, PanelCard } from './BookingView.styles'

const { booking, space, type } = mockupTokens

// Mockup .tline-wrap: the phone scrolls the day sideways; the desktop fits it to the width.
export const Scroll = styled('div')(({ theme }) => ({
  overflowX: 'auto',
  overscrollBehaviorX: 'contain',
  scrollbarWidth: 'thin',
  [theme.breakpoints.up('md')]: { overflowX: 'visible' },
}))

type GridProps = { columns: number; attributes: boolean }

// Mockup .tline: the court labels, then one column per slot of the day's span (44 px on the phone, the width shared
// out on the desktop), a header row for the hours and one row per court.
export const Grid = styled('div', {
  shouldForwardProp: (prop) => prop !== 'columns' && prop !== 'attributes',
})<GridProps>(({ theme, columns, attributes }) => ({
  display: 'grid',
  position: 'relative',
  rowGap: booking.rowGap,
  gridTemplateColumns: `${px(attributes ? booking.labelColumnAttributes : booking.labelColumn)} repeat(${String(columns)}, ${px(booking.cellWidth)})`,
  gridTemplateRows: px(booking.headerRow),
  gridAutoRows: px(booking.rowHeight),
  width: 'max-content',
  [theme.breakpoints.up('md')]: {
    width: '100%',
    gridTemplateColumns: `${px(attributes ? booking.labelColumnAttributes : booking.labelColumnDesktop)} repeat(${String(columns)}, minmax(0, 1fr))`,
  },
}))

const entering = (step: number | null) => (step === null ? {} : staggeredEnter(step))

export const Hour = styled('span')(({ theme }) => ({
  gridRow: 1,
  alignSelf: 'end',
  marginLeft: -space.hairline * 2,
  fontSize: type.tooltip.size,
  fontWeight: type.tooltip.weight,
  fontVariantNumeric: 'tabular-nums',
  whiteSpace: 'nowrap',
  color: theme.vars.palette.text.secondary,
}))

export const CourtLabel = styled('span', { shouldForwardProp: (prop) => prop !== 'step' })<{ step: number | null }>(
  ({ theme, step }) => ({
    position: 'sticky',
    left: 0,
    zIndex: booking.labelLayer,
    gridColumn: 1,
    display: 'flex',
    alignItems: 'center',
    paddingRight: theme.spacing(4),
    backgroundColor: theme.vars.palette.background.paper,
    ...theme.typography.caption,
    fontWeight: tokens.type.cardTitle.weight,
    ...entering(step),
  }),
)

type RunKind = 'busy' | 'past' | 'free'

// Mockup .run: booked (and closed) time is one quiet band, past time is hatched, a free stretch is a white band with
// the accent ring holding one button per slot.
export const Run = styled('div', { shouldForwardProp: (prop) => prop !== 'kind' && prop !== 'step' })<{
  kind: RunKind
  step: number | null
}>(({ theme, kind, step }) => ({
  margin: theme.spacing(0, booking.runInset / 2),
  borderRadius: booking.runRadius,
  minWidth: 0,
  ...(kind === 'busy' && { backgroundColor: theme.vars.palette.stripe }),
  ...(kind === 'past' && {
    background: `repeating-linear-gradient(135deg, ${theme.vars.palette.stripe} 0 ${px(booking.hatch)}, transparent ${px(booking.hatch)} ${px(booking.hatchPeriod)})`,
  }),
  ...(kind === 'free' && {
    display: 'grid',
    gridAutoFlow: 'column',
    gridAutoColumns: 'minmax(0, 1fr)',
    overflow: 'hidden',
    backgroundColor: theme.vars.palette.background.paper,
    boxShadow: `inset 0 0 0 ${px(space.ring)} ${theme.vars.palette.primary.main}`,
  }),
  ...entering(step),
}))

const inner = booking.runRadius - space.ring

// Mockup .z: a slot of a free band; a faint tick between slots, the tint and "+" under the pointer, the accent and a
// check once chosen.
export const Cell = styled('button')(({ theme }) => ({
  position: 'relative',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  minWidth: 0,
  minHeight: tokens.space.minTarget,
  margin: 0,
  padding: 0,
  border: 'none',
  background: 'transparent',
  cursor: 'pointer',
  color: theme.vars.palette.primary.main,
  transition: `background-color ${String(motion.state)}ms ${motion.ease}`,
  '& + &::before': {
    content: '""',
    position: 'absolute',
    left: 0,
    top: booking.tickInset,
    bottom: booking.tickInset,
    borderLeft: `${px(space.hairline)} solid ${theme.vars.palette.divider}`,
  },
  '&::after': {
    content: '""',
    position: 'absolute',
    inset: `${px(space.ring)} 0`,
    ...trackHover('background-color'),
  },
  '&:first-of-type::after': { left: space.ring, borderRadius: `${px(inner)} 0 0 ${px(inner)}` },
  '&:last-of-type::after': { right: space.ring, borderRadius: `0 ${px(inner)} ${px(inner)} 0` },
  '&:only-of-type::after': { borderRadius: inner },
  '&:hover::after': { backgroundColor: theme.vars.palette.accentTint },
  '& svg': {
    position: 'relative',
    zIndex: booking.iconLayer,
    fontSize: booking.tickIcon,
    opacity: 0,
    transform: `scale(${String(booking.tickScale)})`,
    ...trackHover('opacity, transform'),
  },
  '&:hover svg': { opacity: 1, transform: 'none' },
  '&[aria-pressed="true"]': {
    backgroundColor: theme.vars.palette.primary.main,
    color: theme.vars.palette.primary.contrastText,
    '&::after, &:hover::after': { backgroundColor: 'transparent' },
    '& svg': { opacity: 1, transform: 'none' },
  },
  '&[aria-pressed="true"] + &::before, & + &[aria-pressed="true"]::before': { display: 'none' },
  '&:focus-visible': {
    outline: `${px(space.focusRing)} solid ${theme.vars.palette.primary.main}`,
    outlineOffset: -space.focusRing * 2,
  },
}))

// Mockup .now: a line through every row at the current time, with its dot under the hours.
export const NowLine = styled('span')(({ theme }) => ({
  gridRow: '1 / -1',
  zIndex: booking.nowLayer,
  position: 'relative',
  pointerEvents: 'none',
  borderLeft: `${px(space.focusRing)} solid ${theme.vars.palette.text.primary}`,
  '&::before': {
    content: '""',
    position: 'absolute',
    top: booking.nowDotTop,
    left: -(booking.nowDot / 2 + space.hairline),
    width: booking.nowDot,
    height: booking.nowDot,
    borderRadius: booking.nowDot / 2,
    backgroundColor: theme.vars.palette.text.primary,
  },
}))

// Mockup .legend: what the band styles mean.
export const Legend = styled('div')(({ theme }) => ({
  display: 'flex',
  flexWrap: 'wrap',
  gap: theme.spacing(7),
  ...theme.typography.legend,
  color: theme.vars.palette.text.secondary,
  '& > span': { display: 'inline-flex', alignItems: 'center', gap: theme.spacing(3) },
  '& i': { width: booking.legendSwatch, height: booking.legendSwatch, borderRadius: booking.legendSwatchRadius },
  '& .free': {
    backgroundColor: theme.vars.palette.background.paper,
    boxShadow: `inset 0 0 0 ${px(space.ring)} ${theme.vars.palette.primary.main}`,
  },
  '& .busy': { backgroundColor: theme.vars.palette.stripe },
  '& .selected': { backgroundColor: theme.vars.palette.primary.main },
  '& .now': { width: space.focusRing, borderRadius: 0, backgroundColor: theme.vars.palette.text.primary },
}))

// The phone draws the timeline straight on the page (screen-booking-calendar); the desktop holds it in a card with its
// heading and legend.
export const TimelineCard = styled(PanelCard)(({ theme }) => ({
  [theme.breakpoints.down('md')]: {
    padding: 0,
    backgroundColor: 'transparent',
    boxShadow: 'none',
    overflow: 'visible',
  },
})) as typeof PanelCard

export const TimelineHeader = styled(Between)(({ theme }) => ({
  [theme.breakpoints.down('md')]: { display: 'none' },
}))

// A polite live region: the selection as a screen reader hears it after each tap.
export const Announcement = styled('p')(visuallyHidden)
