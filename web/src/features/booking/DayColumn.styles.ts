import { Typography } from '@mui/material'
import { type CSSObject, styled } from '@mui/material/styles'

import { motion, ms, pressable, staggeredEnter, trackHover } from 'src/app/motion'
import { focusRing, layout, px } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'

import { COURT_LIT } from './courtHighlight'

const { booking, space, type } = mockupTokens

const FINE = '@media (pointer: fine)'

// What stays on screen until the next day's answer is dimmed only when it takes a moment, so a quick one shows no change
// of tone at all.
const dimmed = (stale: boolean): CSSObject => ({
  opacity: stale ? booking.staleOpacity : 1,
  transition: stale ? `opacity ${ms(motion.state)} ${motion.ease} ${ms(booking.staleDimAfter)}` : 'none',
})

// Mockup .dc-grid: the same width for every column, however many the horizon leaves.
export const DayGrid = styled('div')(({ theme }) => ({
  display: 'grid',
  gap: theme.spacing(booking.dayColumnGap / 2),
  alignItems: 'start',
  minWidth: 0,
}))

// Mockup .dc-col: one day on one surface. Not a Card: its clipping would stop the day's name from sticking.
export const DaySection = styled('section')(({ theme }) => ({
  minWidth: 0,
  padding: theme.spacing(0, 6, 3),
  borderRadius: tokens.space.radius,
  backgroundColor: theme.vars.palette.background.paper,
  boxShadow: theme.vars.palette.shadow.card,
}))

// Mockup .dc-head: stays in sight down a long day.
export const DayHead = styled('h2')(({ theme }) => ({
  position: 'sticky',
  top: 0,
  zIndex: 1,
  margin: 0,
  padding: theme.spacing(6, 0, layout.gap),
  ...theme.typography.subtitle1,
  backgroundColor: theme.vars.palette.background.paper,
  boxShadow: `0 ${px(space.hairline)} 0 ${theme.vars.palette.divider}`,
}))

// The calendar's body while the previous day stands in. `inert`: it belongs to another day.
export const StaleBody = styled('div', { shouldForwardProp: (prop) => prop !== 'stale' })<{ stale: boolean }>(
  ({ theme, stale }) => ({
    display: 'flex',
    flexDirection: 'column',
    gap: theme.spacing(layout.section),
    minWidth: 0,
    ...dimmed(stale),
  }),
)

export const DayRows = styled('div', { shouldForwardProp: (prop) => prop !== 'step' && prop !== 'stale' })<{
  step: number | null
  stale: boolean
}>(({ step, stale }) => ({ ...dimmed(stale), ...(step !== null && staggeredEnter(step)) }))

// Mockup .dc-row: the time, then its free courts, wrapping inside the row.
export const DayRow = styled('div')(({ theme }) => ({
  display: 'grid',
  gridTemplateColumns: `${px(booking.dayTimeColumn)} minmax(0, 1fr)`,
  gap: theme.spacing(layout.gap),
  padding: theme.spacing(booking.dayRowPadding / 2, 0),
  '& + &': { boxShadow: `0 -${px(space.hairline)} 0 ${theme.vars.palette.divider}` },
}))

export const DayTime = styled('span')(({ theme }) => ({
  fontSize: theme.typography.caption.fontSize,
  fontWeight: type.segment.weight,
  lineHeight: px(tokens.space.minTarget),
  fontVariantNumeric: 'tabular-nums',
  [FINE]: { lineHeight: px(booking.dayChipHeight) },
}))

export const DayChips = styled('div')(({ theme }) => ({
  display: 'flex',
  flexWrap: 'wrap',
  gap: theme.spacing(booking.timeGap / 2),
  minWidth: 0,
  [FINE]: { gap: theme.spacing(booking.dayChipGap / 2) },
}))

// Mockup .dc-chip: 44 px on touch, smaller under a fine pointer, as the calendar's cells; the accent and check when
// chosen, faded at the court limit. A plain button: a wide screen draws hundreds of these on every tap.
export const CourtChip = styled('button')(({ theme }) => ({
  display: 'inline-flex',
  alignItems: 'center',
  gap: theme.spacing(1),
  minWidth: 0,
  height: tokens.space.minTarget,
  padding: theme.spacing(0, 6),
  border: 'none',
  borderRadius: booking.timeRadius,
  backgroundColor: theme.vars.palette.accentTint,
  fontFamily: 'inherit',
  fontSize: theme.typography.caption.fontSize,
  fontWeight: type.segment.weight,
  color: theme.vars.palette.text.primary,
  overflowWrap: 'anywhere',
  cursor: 'pointer',
  outline: `${px(space.focusRing)} solid var(${COURT_LIT}, transparent)`,
  outlineOffset: px(space.hairline),
  ...pressable(),
  ...trackHover('box-shadow'),
  '&:hover': { boxShadow: `inset 0 0 0 ${px(space.hairline)} ${theme.vars.palette.primary.main}` },
  '& svg': { flex: 'none', fontSize: booking.timeCheck },
  '&[aria-pressed="true"], &[aria-pressed="true"]:hover': {
    backgroundColor: theme.vars.palette.primary.main,
    color: theme.vars.palette.primary.contrastText,
    boxShadow: 'none',
  },
  '&:disabled': { opacity: space.disabledOpacity, cursor: 'default', boxShadow: 'none' },
  [FINE]: {
    height: booking.dayChipHeight,
    padding: theme.spacing(0, 4),
    borderRadius: booking.dayChipRadius,
  },
  ...focusRing(theme),
}))

// Mockup .dc-line: a closed or sold-out day.
export const DayLine = styled(Typography)(({ theme }) => ({
  padding: theme.spacing(5, 0, 3),
})) as typeof Typography

export const DayRetry = styled('div')(({ theme }) => ({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: theme.spacing(layout.gap),
  padding: theme.spacing(3, 0),
}))
