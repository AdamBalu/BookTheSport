import { type CSSObject, styled, type Theme } from '@mui/material/styles'

import { staggeredEnter, trackHover } from 'src/app/motion'
import { layout, px } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'
import { visuallyHidden } from 'src/components/visuallyHidden'

import { Between } from './BookingView.styles'

const { booking, calendar, space } = mockupTokens
const inner = booking.runRadius - space.ring
const outer = booking.runRadius

const fadeRight: CSSObject = {
  maskImage: `linear-gradient(to right, ${calendar.fadeOpaque} calc(100% - ${px(calendar.fade)}), transparent)`,
}

// Mockup .tline-wrap: the box the calendar scrolls across in. With more courts than fit at 80 px the vertical grid
// scrolls sideways on its own while the page keeps scrolling the day (owner 2026-11-11: a box scrolling the day too
// trapped a phone's swipe inside it), its right edge fading while more courts lie that way (C5).
export const Scroll = styled('div', { shouldForwardProp: (prop) => prop !== 'boxed' && prop !== 'more' })<{
  boxed: boolean
  more: boolean
}>(({ boxed, more }) => ({
  position: 'relative',
  minWidth: 0,
  ...(boxed && { overflowX: 'auto', overflowY: 'hidden', overscrollBehaviorX: 'contain' }),
  ...(more && fadeRight),
}))

// A court's name over its column (phones and tablets): up to two lines, broken at its spaces and, for a word wider
// than a narrow column, inside the word; the court's icons shrink to fit a narrow column.
const courtName = (theme: Theme): CSSObject => ({
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  // Names sit on the row's floor: the switch above and the day below stand a section away (owner 2026-11-11).
  justifyContent: 'flex-end',
  textAlign: 'center',
  minWidth: 0,
  padding: theme.spacing(0, 1, calendar.nameGap / 2),
  gap: theme.spacing(2),
  ...theme.typography.subtitle1,
  lineHeight: calendar.nameLineHeight,
  backgroundColor: theme.vars.palette.background.default,
  containerType: 'inline-size',
  '& > span:first-of-type': {
    display: '-webkit-box',
    WebkitBoxOrient: 'vertical',
    WebkitLineClamp: calendar.nameLines,
    overflow: 'hidden',
    maxWidth: '100%',
    overflowWrap: 'anywhere',
    hyphens: 'auto',
  },
  '& > span + span': { marginLeft: 0, flexWrap: 'wrap', justifyContent: 'center' },
  [`@container (max-width: ${px(calendar.courtNameWrap - 1)})`]: {
    '& > span:first-of-type': { fontSize: tokens.type.caption.size },
  },
  // Surface, indoor and floodlights stay one row down to the narrowest column that fits.
  [`@container (max-width: ${px(calendar.attributesRow - 1)})`]: {
    '& [role="img"]': { width: calendar.narrowAttributeBox, height: calendar.narrowAttributeBox },
    '& [role="img"] svg': { fontSize: calendar.narrowAttributeIcon },
  },
})

// The names of a sideways-scrolling calendar: their own row, stuck to the top of the page, moved across with the grid.
export const StuckNames = styled('div', { shouldForwardProp: (prop) => prop !== 'more' })<{ more: boolean }>(
  ({ theme, more }) => ({
    position: 'sticky',
    top: 0,
    zIndex: booking.dockLayer,
    overflow: 'hidden',
    backgroundColor: theme.vars.palette.background.default,
    ...(more && fadeRight),
    // The hours' corner stays put over the names sliding under it, as the hours column does over the grid.
    '&::before': {
      content: '""',
      position: 'absolute',
      zIndex: 1,
      top: 0,
      bottom: 0,
      left: 0,
      width: calendar.timeColumn,
      backgroundColor: theme.vars.palette.background.default,
    },
    '& > div': { display: 'flex', alignItems: 'stretch', willChange: 'transform' },
    '& > div > span:first-of-type': { flex: `0 0 ${px(calendar.timeColumn)}` },
    '& .lab': { ...courtName(theme), flex: '0 0 auto' },
  }),
)

type GridProps = { vertical: boolean; wide: boolean; settled: boolean }

export const labelColumn = (wide: boolean, attributes: boolean) =>
  attributes
    ? wide
      ? calendar.labelColumnAttributesWide
      : calendar.labelColumnAttributes
    : wide
      ? calendar.labelColumnWide
      : calendar.labelColumn

const isObject = (value: unknown): value is CSSObject => typeof value === 'object' && value !== null

// The orientation's rules refine the shared ones selector by selector, so a spread must not drop the shared half.
const merged = (base: CSSObject, extra: CSSObject): CSSObject =>
  Object.fromEntries(
    [...new Set([...Object.keys(base), ...Object.keys(extra)])].map((key) => {
      const [left, right] = [base[key], extra[key]]
      return [key, isObject(left) && isObject(right) ? merged(left, right) : (right ?? left)]
    }),
  )

// Rows (or columns) enter one after another on load only, 45 ms apart, capped at 8 (classes s0 … s8).
const entering = (settled: boolean): CSSObject =>
  settled
    ? {}
    : Object.fromEntries(
        Array.from({ length: space.staggerCap + 1 }, (_, step) => [`& .s${String(step)}`, staggeredEnter(step)]),
      )

const shared = (theme: Theme): CSSObject => ({
  '& .hh': {
    position: 'relative',
    fontSize: tokens.type.label.size,
    fontWeight: tokens.type.label.weight,
    lineHeight: calendar.tightLineHeight,
    fontVariantNumeric: 'tabular-nums',
    whiteSpace: 'nowrap',
    color: theme.vars.palette.text.secondary,
    pointerEvents: 'none',
    '&::after': {
      content: '""',
      position: 'absolute',
      borderColor: calendar.lines.light.hour,
      borderStyle: 'solid',
      borderWidth: 0,
      ...theme.applyStyles('dark', { borderColor: calendar.lines.dark.hour }),
    },
  },
  '& .lab': {
    display: 'flex',
    alignItems: 'center',
    gap: theme.spacing(3),
    minWidth: 0,
    ...theme.typography.subtitle1,
    lineHeight: calendar.nameLineHeight,
  },
  '& .run': { borderRadius: booking.runRadius, minWidth: 0, minHeight: 0 },
  '& .busy': { backgroundColor: theme.vars.palette.stripe },
  '& .past': {
    background: `repeating-linear-gradient(135deg, ${theme.vars.palette.stripe} 0 ${px(booking.hatch)}, transparent ${px(booking.hatch)} ${px(booking.hatchPeriod)})`,
  },
  '& .free': {
    backgroundColor: theme.vars.palette.background.paper,
    boxShadow: `inset 0 0 0 ${px(space.ring)} ${theme.vars.palette.primary.main}`,
  },
  '& .z': {
    position: 'relative',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: 0,
    minHeight: 0,
    margin: 0,
    padding: 0,
    border: 'none',
    background: 'transparent',
    font: 'inherit',
    cursor: 'pointer',
    color: theme.vars.palette.primary.main,
    '&::after': { content: '""', position: 'absolute', ...trackHover('background-color') },
    '&:not(.first)::before': {
      content: '""',
      position: 'absolute',
      borderColor: calendar.lines.light.half,
      borderStyle: 'solid',
      borderWidth: 0,
      ...theme.applyStyles('dark', { borderColor: calendar.lines.dark.half }),
    },
    '&.hr:not(.first)::before': {
      borderColor: calendar.lines.light.hour,
      ...theme.applyStyles('dark', { borderColor: calendar.lines.dark.hour }),
    },
    '&:hover::after': { backgroundColor: theme.vars.palette.accentTint },
    '&[aria-pressed="true"]::after, &[aria-pressed="true"]:hover::after': {
      backgroundColor: theme.vars.palette.primary.main,
      transition: 'none',
    },
    '&[aria-pressed="true"]::before, &[aria-pressed="true"] + .z::before': { display: 'none' },
    '& > svg': {
      position: 'relative',
      zIndex: booking.iconLayer,
      fontSize: booking.tickIcon,
      opacity: 0,
      transform: `scale(${String(booking.tickScale)})`,
      ...trackHover('opacity, transform'),
    },
    '@media (hover: hover)': { '&:hover > svg': { opacity: 1, transform: 'none' } },
    '&[aria-pressed="true"] > svg': { display: 'none' },
    '&:focus-visible': {
      outline: `${px(space.focusRing)} solid ${theme.vars.palette.primary.main}`,
      outlineOffset: -space.focusRing * 2,
    },
  },
  '& .hl': {
    position: 'relative',
    pointerEvents: 'none',
    '&::before': {
      content: '""',
      position: 'absolute',
      borderColor: calendar.lines.light.half,
      borderStyle: 'solid',
      borderWidth: 0,
      ...theme.applyStyles('dark', { borderColor: calendar.lines.dark.half }),
    },
  },
  // owner 2026-10-30: a chosen block shows a check, no times.
  '& .mark': {
    zIndex: booking.iconLayer,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: 0,
    minHeight: 0,
    pointerEvents: 'none',
    color: theme.vars.palette.primary.contrastText,
    '& > svg': { fontSize: booking.tickIcon },
  },
  '& .now': { zIndex: booking.nowLayer, pointerEvents: 'none', position: 'relative' },
  '& .now::before': {
    content: '""',
    position: 'absolute',
    width: booking.nowDot,
    height: booking.nowDot,
    borderRadius: booking.nowDot / 2,
    backgroundColor: theme.vars.palette.text.primary,
  },
})

// Desktop (mockup .tline, from 1280 px with a fine pointer): courts are rows, each half-hour its own column; one grid
// carries the hour labels, the bands and the cells, so a label sits exactly on its line.
const horizontal = (theme: Theme, wide: boolean): CSSObject => ({
  rowGap: wide ? calendar.rowGapWide : booking.rowGap,
  gridAutoRows: px(wide ? calendar.rowHeightWide : calendar.rowHeight),
  paddingRight: calendar.endPad,
  '& .hh': {
    gridRow: 1,
    justifySelf: 'start',
    alignSelf: 'end',
    transform: 'translateX(-50%)',
    paddingBottom: calendar.labelGap,
    '&::after': {
      left: '50%',
      bottom: 0,
      height: calendar.tick,
      marginLeft: -space.hairline / 2,
      borderLeftWidth: space.hairline,
    },
    '&.end': { justifySelf: 'end', transform: 'translateX(50%)' },
  },
  '& .lab': {
    position: 'sticky',
    left: 0,
    zIndex: booking.labelLayer,
    gridColumn: 1,
    paddingRight: theme.spacing(6),
    backgroundColor: theme.vars.palette.background.paper,
    ...(wide && { fontSize: tokens.type.cardTitle.size, fontWeight: tokens.type.cardTitle.weight }),
  },
  '& .run': { margin: theme.spacing(0, booking.runInset / 2) },
  '& .hl::before': {
    left: 0,
    top: calendar.halfTickInset,
    bottom: calendar.halfTickInset,
    borderLeftWidth: space.hairline,
  },
  '& .z': {
    '&::after': { top: space.ring, bottom: space.ring, left: 0, right: 0 },
    '&.first::after': { left: booking.runInset + space.ring, borderRadius: `${px(inner)} 0 0 ${px(inner)}` },
    '&.last::after': { right: booking.runInset + space.ring, borderRadius: `0 ${px(inner)} ${px(inner)} 0` },
    '&.first.last::after': { borderRadius: inner },
    // A chosen block fills the band to its outer edge, the ring's own colour: inset by the 1.5 px ring, its two edges
    // round the same way on a whole-pixel screen and it lands a pixel off the band.
    '&[aria-pressed="true"]::after': { top: 0, bottom: 0 },
    '&.first[aria-pressed="true"]::after': { left: booking.runInset, borderRadius: `${px(outer)} 0 0 ${px(outer)}` },
    '&.last[aria-pressed="true"]::after': { right: booking.runInset, borderRadius: `0 ${px(outer)} ${px(outer)} 0` },
    '&.first.last[aria-pressed="true"]::after': { borderRadius: outer },
    '&:not(.first)::before': {
      left: 0,
      top: calendar.halfTickInset,
      bottom: calendar.halfTickInset,
      borderLeftWidth: space.hairline,
    },
    '&.hr:not(.first)::before': { top: space.ring, bottom: space.ring },
  },
  '& .now': { gridRow: '1 / -1', borderLeft: `${px(space.focusRing)} solid ${theme.vars.palette.text.primary}` },
  '& .now::before': { top: booking.nowDotTop, left: -(booking.nowDot / 2 + space.hairline) },
})

// Phones and tablets (mockup .tline.vt): time runs down, courts are columns; the names stick to the top, the hours to
// the left; in a column under 80 px a name takes the caption size.
const vertical = (theme: Theme): CSSObject => ({
  paddingBottom: calendar.spacerRow,
  // Its sticky layers order among themselves only: they scroll under the tab bar and the dock.
  isolation: 'isolate',
  '& .corner, & .tcol': { position: 'sticky', left: 0, backgroundColor: theme.vars.palette.background.default },
  '& .corner': { gridRow: 1, gridColumn: 1, top: 0, zIndex: booking.dockLayer },
  '& .tcol': { gridColumn: 1, zIndex: booking.nowLayer },
  '& .hh': {
    gridColumn: 1,
    justifySelf: 'end',
    alignSelf: 'start',
    position: 'sticky',
    left: 0,
    zIndex: booking.labelLayer,
    transform: 'translateY(-50%)',
    paddingRight: calendar.hourGap,
    '&::after': {
      right: 0,
      top: '50%',
      // Starts on the label's middle, as the cell's hour line starts on its row's top: the two meet on one pixel.
      width: calendar.tick,
      borderTopWidth: space.hairline,
    },
    '&.end': { alignSelf: 'end', transform: 'translateY(50%)' },
  },
  '& .lab': { ...courtName(theme), gridRow: 1, position: 'sticky', top: 0, zIndex: booking.labelLayer + 1 },
  '& .run': { margin: theme.spacing(booking.runInset / 2, 1.5) },
  '& .hl::before': {
    top: 0,
    left: calendar.halfTickInset,
    right: calendar.halfTickInset,
    borderTopWidth: space.hairline,
  },
  '& .z': {
    '&::after': {
      top: 0,
      bottom: 0,
      left: booking.runInset + space.ring + 1,
      right: booking.runInset + space.ring + 1,
    },
    '&.first::after': { top: booking.runInset + space.ring, borderRadius: `${px(inner)} ${px(inner)} 0 0` },
    '&.last::after': { bottom: booking.runInset + space.ring, borderRadius: `0 0 ${px(inner)} ${px(inner)}` },
    '&.first.last::after': { borderRadius: inner },
    '&[aria-pressed="true"]::after': { left: booking.runInset + 1, right: booking.runInset + 1 },
    '&.first[aria-pressed="true"]::after': { top: booking.runInset, borderRadius: `${px(outer)} ${px(outer)} 0 0` },
    '&.last[aria-pressed="true"]::after': { bottom: booking.runInset, borderRadius: `0 0 ${px(outer)} ${px(outer)}` },
    '&.first.last[aria-pressed="true"]::after': { borderRadius: outer },
    '&:not(.first)::before': {
      top: 0,
      left: calendar.halfTickInset,
      right: calendar.halfTickInset,
      borderTopWidth: space.hairline,
    },
    '&.hr:not(.first)::before': { left: booking.runInset + space.ring, right: booking.runInset + space.ring },
  },
  '& .now': {
    alignSelf: 'start',
    height: 0,
    borderTop: `${px(space.focusRing)} solid ${theme.vars.palette.text.primary}`,
    marginTop: -space.hairline,
  },
  '& .now::before': { top: -(booking.nowDot / 2 + space.hairline), left: -(booking.nowDot / 2 + space.hairline) },
})

export const Grid = styled('div', {
  shouldForwardProp: (prop) => prop !== 'vertical' && prop !== 'wide' && prop !== 'settled',
})<GridProps>(({ theme, vertical: down, wide, settled }) => ({
  display: 'grid',
  position: 'relative',
  width: '100%',
  justifyContent: 'start',
  ...merged(shared(theme), down ? vertical(theme) : horizontal(theme, wide)),
  ...entering(settled),
}))

// Mockup .legend: what the band styles mean.
export const Legend = styled('div')(({ theme }) => ({
  display: 'flex',
  flexWrap: 'wrap',
  gap: theme.spacing(7),
  ...theme.typography.caption,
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

// The phone and tablet draw the calendar straight on the page; the desktop holds it in a card with its heading.
export const TimelineCard = styled('section', { shouldForwardProp: (prop) => prop !== 'flat' })<{ flat: boolean }>(
  ({ theme, flat }) => ({
    display: 'flex',
    flexDirection: 'column',
    gap: theme.spacing(layout.gap),
    minWidth: 0,
    ...(!flat && {
      padding: theme.spacing(layout.section),
      borderRadius: tokens.space.radius,
      backgroundColor: theme.vars.palette.background.paper,
      boxShadow: theme.vars.palette.shadow.card,
    }),
  }),
)

export const TimelineHeader = styled(Between)({})

// A polite live region: the selection as a screen reader hears it after each tap.
export const Announcement = styled('p')(visuallyHidden)
