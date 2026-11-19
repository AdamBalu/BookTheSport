import { Typography } from '@mui/material'
import { type CSSObject, styled, type Theme } from '@mui/material/styles'

import { markFade, motion, ms, pressable, reducedMotionQuery, staggeredEnter } from 'src/app/motion'
import { focusRing, layout, px } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'

import { DAY_HEAD_TOP } from './courtHighlight'
import { columnsFrom } from './dayColumns.model'

const { booking, space, type } = mockupTokens

// A mouse with room for several columns. Everything else, a touch screen or one column, gets the thumb's sizes.
export const DENSE = `@media (pointer: fine) and (min-width: ${px(columnsFrom(2))})`
const HOVER = '@media (hover: hover)'

// What stays on screen until the next day's answer is dimmed only when it takes a moment, so a quick one shows no change
// of tone at all.
const dimmed = (stale: boolean): CSSObject => ({
  opacity: stale ? booking.staleOpacity : 1,
  transition: stale ? `opacity ${ms(motion.state)} ${motion.ease} ${ms(booking.staleDimAfter)}` : 'none',
})

// Mockup .dc-grid: the same width for every column, however many the horizon leaves.
// Its own stacking context: a sticky day name stays under what floats over the rows, the strip and the phone's tab bar.
export const DayGrid = styled('div')(({ theme }) => ({
  isolation: 'isolate',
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
  top: `var(${DAY_HEAD_TOP}, 0px)`,
  zIndex: 1,
  transition: `top ${ms(motion.state)} ${motion.ease}`,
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

// Mockup .dc-row: the time, then its count button or its free courts, wrapping inside the row.
export const DayRow = styled('div')(({ theme }) => ({
  display: 'grid',
  gridTemplateColumns: `${px(booking.dayTimeColumn)} minmax(0, 1fr)`,
  gap: theme.spacing(layout.gap),
  padding: theme.spacing(booking.dayTouchRowPadding / 2, 0),
  ...markFade('opacity'),
  '& + &': { boxShadow: `0 -${px(space.hairline)} 0 ${theme.vars.palette.divider}` },
  [DENSE]: { padding: theme.spacing(booking.dayRowPadding / 2, 0) },
}))

export const DayTime = styled('span')(({ theme }) => ({
  fontSize: theme.typography.subtitle1.fontSize,
  fontWeight: type.segment.weight,
  lineHeight: px(booking.dayTouchHeight),
  fontVariantNumeric: 'tabular-nums',
  [DENSE]: { fontSize: tokens.type.label.size, lineHeight: px(booking.dayChipHeight) },
}))

// What a time shows beside it; useRowReveal eases its height when the courts open or close.
export const RowSlot = styled('div')({ minWidth: 0 })

// The count button, and under it the courts while the row is open.
export const RowContent = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(booking.dayTouchChipGap / 2),
  [DENSE]: { gap: theme.spacing(booking.dayChipGap / 2) },
}))

// On touch the chips wrap and share each line. Under a mouse they sit on a grid: lines of three of one size in court
// order, from the row's left edge, so a wider column never leaves four and two.
export const DayChips = styled('div')(({ theme }) => ({
  display: 'flex',
  flexWrap: 'wrap',
  gap: theme.spacing(booking.dayTouchChipGap / 2),
  minWidth: 0,
  [DENSE]: {
    display: 'grid',
    gridTemplateColumns: `repeat(${String(booking.dayChipColumns)}, minmax(0, ${px(booking.dayChipMaxWidth)}))`,
    gridAutoRows: '1fr',
    gap: theme.spacing(booking.dayChipGap / 2),
  },
}))

// What a chip and the count button share: a thumb's size on touch, smaller under a fine pointer, as the calendar's cells;
// faded at the court limit. A plain button: a wide screen draws hundreds of these.
const rowButton = (theme: Theme): CSSObject => ({
  alignItems: 'center',
  minWidth: 0,
  minHeight: booking.dayTouchHeight,
  padding: theme.spacing(0, 6),
  border: 'none',
  borderRadius: booking.timeRadius,
  backgroundColor: theme.vars.palette.accentTint,
  fontFamily: 'inherit',
  fontSize: theme.typography.body1.fontSize,
  fontWeight: type.segment.weight,
  color: theme.vars.palette.text.primary,
  cursor: 'pointer',
  ...pressable(),
  // The hover's outline is instant, both ways (owner 2026-10-31).
  transition: 'none',
  [`@media ${reducedMotionQuery}`]: { transition: 'none', '&:active': { transform: 'none' } },
  [HOVER]: { '&:hover': { boxShadow: `inset 0 0 0 ${px(space.hairline)} ${theme.vars.palette.primary.main}` } },
  '& svg': { flex: 'none', fontSize: booking.timeCheck },
  '&:disabled': { opacity: space.disabledOpacity, cursor: 'default', boxShadow: 'none' },
  ...focusRing(theme),
})

const denseButton = (theme: Theme): CSSObject => ({
  minHeight: booking.dayChipHeight,
  padding: theme.spacing(0, booking.dayChipPadding / 2),
  borderRadius: booking.dayChipRadius,
  fontSize: tokens.type.label.size,
})

// Mockup .dc-count: as wide as the row, a time's free courts behind one tap.
export const CountButton = styled('button')(({ theme }) => ({
  ...rowButton(theme),
  display: 'flex',
  justifyContent: 'space-between',
  gap: theme.spacing(2),
  width: '100%',
  whiteSpace: 'nowrap',
  '& svg': {
    flex: 'none',
    fontSize: booking.dayTouchChevron,
    color: theme.vars.palette.text.secondary,
    transition: `transform ${ms(motion.state)} ${motion.ease}`,
    [`@media ${reducedMotionQuery}`]: { transition: 'none' },
  },
  '&[aria-expanded="true"] svg': { transform: 'rotate(180deg)' },
  [DENSE]: { ...denseButton(theme), '& svg': { fontSize: booking.dayChipIcon } },
}))

// Mockup .dc-chip: the accent and check when chosen. A long name wraps inside it. On touch the chips share the row evenly,
// a name too long for its share taking more, and the check sits in the corner, so a tap changes no chip's size.
export const CourtChip = styled('button')(({ theme }) => ({
  ...rowButton(theme),
  position: 'relative',
  display: 'inline-flex',
  justifyContent: 'center',
  flex: `1 1 ${booking.dayTouchChipBasis}`,
  minWidth: 'min-content',
  maxWidth: '100%',
  gap: theme.spacing(1),
  padding: theme.spacing(0, booking.dayTouchChipPadding / 2),
  overflowWrap: 'break-word',
  '& svg': { position: 'absolute', top: booking.dayTouchCheckInset, right: booking.dayTouchCheckInset },
  [DENSE]: {
    ...denseButton(theme),
    padding: theme.spacing(0, booking.dayChipCellPadding / 2),
    flex: '0 1 auto',
    minWidth: 0,
    overflowWrap: 'anywhere',
    // The check sits in the corner, as on touch: inline it took the name's room and split "Badminton 1" mid-word.
    '& svg': { fontSize: booking.dayChipIcon },
  },
  '&[aria-pressed="true"], &[aria-pressed="true"]:hover': {
    backgroundColor: theme.vars.palette.primary.main,
    color: theme.vars.palette.primary.contrastText,
    boxShadow: 'none',
  },
}))

// Mockup .dc-full: lined up with the count buttons' text, muted, nothing to tap.
export const DayFull = styled('span')(({ theme }) => ({
  display: 'block',
  paddingLeft: theme.spacing(6),
  fontSize: theme.typography.body1.fontSize,
  lineHeight: px(booking.dayTouchHeight),
  color: theme.vars.palette.text.secondary,
  [DENSE]: {
    paddingLeft: theme.spacing(booking.dayChipPadding / 2),
    fontSize: tokens.type.label.size,
    lineHeight: px(booking.dayChipHeight),
  },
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
