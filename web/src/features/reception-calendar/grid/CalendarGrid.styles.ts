import { type CSSObject, keyframes, styled, type Theme } from '@mui/material/styles'

import { enterAnimation, motion, reducedMotionQuery, staggeredEnter, trackHover } from 'src/app/motion'
import { px } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'

const { receptionCalendar: cal, space } = mockupTokens

const stripes = (theme: Theme) =>
  `repeating-linear-gradient(135deg, ${theme.vars.palette.stripe} 0 ${px(mockupTokens.stripe.width)}, transparent ${px(mockupTokens.stripe.width)} ${px(mockupTokens.stripe.width * 2)})`

const ring = (width: number, color: string) => `inset 0 0 0 ${px(width)} ${color}`

// A dashed frame in place of a block's ring; the padding gives back the border's width.
const dashedFrame = (theme: Theme, color: string): CSSObject => ({
  boxShadow: 'none',
  border: `${px(space.ring)} dashed ${color}`,
  padding: theme.spacing(cal.blockPadY / 2 - space.ring / 2, cal.blockPadX / 2 - space.ring / 2),
})

// The words of a closed stretch: a closure's block and the note in the week's striped time.
const closedWords = (theme: Theme): CSSObject => ({
  position: 'relative',
  minWidth: 0,
  margin: px(cal.blockMarginY),
  padding: theme.spacing(cal.blockPadY / 2, cal.blockPadX / 2),
  color: theme.vars.palette.text.secondary,
  fontSize: px(cal.nameSize),
  fontWeight: tokens.type.button.weight,
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
})

// A block that arrived by a live update rises 8 px once (G-R8); nothing else re-animates.
const arrive = keyframes`from { opacity: 0; transform: translateY(${px(motion.surfaceRise)}); }`

// A ghost that could not land returns to its block from the target's offset (G-R20).
const springBack = keyframes`from { transform: translate(var(--dx), var(--dy)); }`

// Blocks enter column by column on the first view only (design-language §5.3; classes s0 … s8).
const entering = (settled: boolean): CSSObject =>
  settled
    ? {}
    : Object.fromEntries(
        Array.from({ length: space.staggerCap + 1 }, (_, step) => [`& .bk.s${String(step)}`, staggeredEnter(step)]),
      )

// The room a tall window gives the grid below the page's own bars.
const gridRoom = `(100dvh - ${px(cal.pageAroundGrid)})`

// Mockup .cal (screen-reception-calendar): the time column and the courts (or days), a header row, half-hour rows of
// 28 px with a mouse, growing to fill a tall window, and 44 px on a touch screen (D8). Grid areas come from the layout
// as inline styles.
export const Grid = styled('div', {
  shouldForwardProp: (prop) => prop !== 'columns' && prop !== 'rowCount' && prop !== 'settled',
})<{
  columns: number
  rowCount: number
  settled: boolean
}>(({ theme, columns, rowCount, settled }) => ({
  '--rh': `clamp(${px(cal.rowHeight)}, calc((${gridRoom} - ${px(cal.headerHeight)}) / ${String(rowCount)}), ${px(cal.rowHeightMax)})`,
  '@media (pointer: coarse)': { '--rh': px(cal.rowHeightTouch) },
  display: 'grid',
  position: 'relative',
  isolation: 'isolate',
  gridTemplateColumns: `${px(cal.timeColumn)} repeat(${String(columns)}, minmax(${px(cal.columnMin)}, 1fr))`,
  gridAutoRows: 'var(--rh)',
  gridTemplateRows: 'auto',
  backgroundColor: theme.vars.palette.background.paper,
  borderRadius: tokens.space.radius,
  boxShadow: theme.vars.palette.shadow.card,
  '& .ch': {
    position: 'sticky',
    top: 0,
    zIndex: 9,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: theme.spacing(1),
    minWidth: 0,
    padding: theme.spacing(cal.headerPadY / 2, cal.headerPadX / 2),
    fontSize: px(cal.headerSize),
    fontWeight: tokens.type.button.weight,
    borderBottom: `${px(space.hairline)} solid ${theme.vars.palette.divider}`,
    backgroundColor: theme.vars.palette.background.paper,
    borderRadius: `${px(tokens.space.radius)} ${px(tokens.space.radius)} 0 0`,
    '& > .name': { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
    '&.today': { color: theme.vars.palette.accentStrong, backgroundColor: theme.vars.palette.accentTint },
  },
  '& .ch:first-of-type': { left: 0, zIndex: 10 },
  '& .tl': {
    position: 'sticky',
    left: 0,
    zIndex: 7,
    padding: theme.spacing(cal.timePadTop / 2, cal.timePadX / 2, 0, cal.timePadLeft / 2),
    fontSize: px(cal.timeSize),
    color: theme.vars.palette.text.secondary,
    fontVariantNumeric: 'tabular-nums',
    backgroundColor: theme.vars.palette.background.paper,
    borderTop: `${px(space.hairline)} solid ${theme.vars.palette.divider}`,
    '&.half': { borderTopStyle: 'dashed' },
  },
  '& .ln': {
    pointerEvents: 'none',
    borderTop: `${px(space.hairline)} solid ${theme.vars.palette.divider}`,
    borderLeft: `${px(space.hairline)} solid ${theme.vars.palette.divider}`,
    '&.half': { borderTopStyle: 'dashed' },
    '&.off': { background: stripes(theme) },
  },
  '& .plus': {
    position: 'relative',
    margin: 0,
    padding: 0,
    border: 'none',
    background: 'transparent',
    font: 'inherit',
    cursor: 'pointer',
    zIndex: 1,
    '&::after': {
      content: '"+"',
      position: 'absolute',
      inset: px(cal.plusInset),
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: cal.blockRadius,
      backgroundColor: theme.vars.palette.accentTint,
      color: theme.vars.palette.primary.main,
      fontWeight: tokens.type.button.weight,
      opacity: 0,
      ...trackHover('opacity'),
    },
    '&:hover::after, &:focus-visible::after': { opacity: 1 },
    '&:focus-visible': { outline: 'none' },
    '&:focus-visible::after': { boxShadow: ring(space.focusRing, theme.vars.palette.primary.main) },
    // Mockup .slot.fit: where the moved booking fits, the whole cell tinted and no "+".
    '&.fit': { zIndex: -1, backgroundColor: theme.vars.palette.accentTint },
    '&.fit::after': { content: 'none' },
    '&.fit:focus-visible': { outline: `${px(space.focusRing)} solid ${theme.vars.palette.primary.main}`, zIndex: 3 },
    '&.fit:hover': { backgroundColor: theme.vars.palette.successTint },
  },
  '& .bk': {
    position: 'relative',
    zIndex: 2,
    scrollMarginLeft: px(cal.timeColumn),
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'stretch',
    justifyContent: 'flex-start',
    minWidth: 0,
    minHeight: 0,
    margin: px(cal.blockMarginY),
    marginInline: `calc(var(--lane-start, 0%) + ${px(cal.blockMarginX)}) calc(var(--lane-end, 0%) + ${px(cal.blockMarginX)})`,
    padding: theme.spacing(cal.blockPadY / 2, cal.blockPadX / 2),
    border: 'none',
    borderRadius: cal.blockRadius,
    font: 'inherit',
    fontSize: px(cal.blockSize),
    lineHeight: cal.blockLineHeight,
    textAlign: 'left',
    overflow: 'hidden',
    cursor: 'pointer',
    color: theme.vars.palette.text.primary,
    backgroundColor: `color-mix(in srgb, ${theme.vars.palette.primary.main} ${cal.paidTint}, ${theme.vars.palette.background.paper})`,
    boxShadow: ring(space.hairline, theme.vars.palette.divider),
    transition: `transform ${String(motion.press)}ms ease, box-shadow ${String(motion.state)}ms ${motion.ease}`,
    '&:active': { transform: `scale(${String(motion.pressScale)})` },
    '&:hover': { zIndex: 30 },
    '&:focus-visible': { outline: `${px(space.focusRing)} solid ${theme.vars.palette.primary.main}`, zIndex: 30 },
    '& .nm': {
      display: 'flex',
      alignItems: 'center',
      gap: theme.spacing(3),
      minWidth: 0,
      fontSize: px(cal.nameSize),
      fontWeight: tokens.type.button.weight,
      color: theme.vars.palette.text.primary,
    },
    '& .nm > span:first-of-type': { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 },
    '& .sub': {
      fontSize: px(cal.subSize),
      fontWeight: mockupTokens.type.tooltip.weight,
      color: theme.vars.palette.text.secondary,
      overflow: 'hidden',
      textOverflow: 'ellipsis',
      whiteSpace: 'nowrap',
    },
    '& .mk': {
      flex: '0 0 auto',
      fontSize: px(cal.markSize),
      fontWeight: tokens.type.button.weight,
      lineHeight: 1,
      padding: theme.spacing(cal.markPadY / 2, cal.markPadX / 2),
      borderRadius: cal.markRadius,
    },
    '& .mk.kc': { backgroundColor: theme.vars.palette.warning.main, color: theme.vars.palette.background.paper },
    '& .mk.ns': { backgroundColor: theme.vars.palette.error.main, color: theme.vars.palette.background.paper },
    '& .mk.ms': { backgroundColor: theme.vars.palette.primary.main, color: theme.vars.palette.primary.contrastText },
    '& .mk.ok, & .mk.fl': { padding: 0, display: 'inline-flex', fontSize: px(cal.markIcon) },
    '& .mk.ok': { color: theme.vars.palette.success.main },
    '& .mk.fl': { color: theme.vars.palette.warning.main },
    '&.unpaid': {
      backgroundColor: theme.vars.palette.warningTint,
      color: theme.vars.palette.warning.main,
      boxShadow: 'none',
    },
    // Cards to verify need the desk: the caution colour, dashed because a solid one is the flagged ring, and so it stays
    // apart from the selection's solid ring when a centre's accent is itself yellow.
    '&.benefit': {
      ...dashedFrame(theme, theme.vars.palette.warning.main),
      backgroundColor: theme.vars.palette.background.paper,
      color: theme.vars.palette.accentStrong,
    },
    '&.noshow': { backgroundColor: theme.vars.palette.dangerTint, boxShadow: 'none' },
    '&.noshow .nm': { color: theme.vars.palette.error.main },
    '&.held': {
      ...dashedFrame(theme, theme.vars.palette.text.secondary),
      backgroundColor: theme.vars.palette.background.paper,
    },
    '&.flag': {
      backgroundColor: theme.vars.palette.background.paper,
      boxShadow: ring(space.ring, theme.vars.palette.warning.main),
    },
    '&.past': { opacity: cal.pastOpacity },
    // Mockup .bk.moving: the booking being moved stays in place, dashed.
    '&.moving': {
      ...dashedFrame(theme, theme.vars.palette.primary.main),
      opacity: cal.pastOpacity,
    },
    // Mockup .bk.ghost: the booking at its target, snapped to the slot grid; red over a place it cannot go.
    '&.ghost': {
      zIndex: 31,
      pointerEvents: 'none',
      backgroundColor: theme.vars.palette.background.paper,
      boxShadow: `${ring(space.ring, theme.vars.palette.primary.main)}, ${theme.vars.palette.shadow.popover}`,
      '& .sub': { color: theme.vars.palette.accentStrong },
    },
    '&.ghost.bad': {
      backgroundColor: theme.vars.palette.dangerTint,
      boxShadow: `${ring(space.ring, theme.vars.palette.error.main)}, ${theme.vars.palette.shadow.popover}`,
      '& .sub': { color: theme.vars.palette.error.main },
    },
    '&.ghost.bounce': {
      animation: `${springBack} ${String(motion.enter)}ms ${motion.ease} both`,
      [`@media ${reducedMotionQuery}`]: enterAnimation(0),
    },
    '&.past:hover, &.past.open, &.past:focus-visible': { opacity: 1 },
    '&.open': { boxShadow: ring(space.focusRing, theme.vars.palette.primary.main), zIndex: 30 },
    // The selection goes outside the dashed frame, a hairline clear of it, so both read.
    '&.benefit.open': {
      boxShadow: `0 0 0 ${px(space.hairline)} ${theme.vars.palette.background.paper}, 0 0 0 ${px(space.hairline + space.focusRing)} ${theme.vars.palette.primary.main}`,
    },
    '&.moving.open': { boxShadow: 'none' },
    '&.arrive': {
      animation: `${arrive} ${String(motion.enter)}ms ${motion.ease} backwards`,
      [`@media ${reducedMotionQuery}`]: enterAnimation(0),
    },
    [`@media ${reducedMotionQuery}`]: { '&:active': { transform: 'none' } },
    userSelect: 'none',
    WebkitTouchCallout: 'none',
    // A shortest block fills its 44 px row on a touch screen (NFR-5).
    '@media (pointer: coarse)': { marginBlock: 0 },
  },
  '& .closure': {
    ...closedWords(theme),
    zIndex: 2,
    marginInline: `calc(var(--lane-start, 0%) + ${px(cal.blockMarginX)}) calc(var(--lane-end, 0%) + ${px(cal.blockMarginX)})`,
    borderRadius: cal.blockRadius,
    background: stripes(theme),
  },
  // Mockup .bk.closed of screen-reception-week: the cells beneath already carry the stripes.
  '& .closedNote': { ...closedWords(theme), zIndex: 1, marginInline: px(cal.blockMarginX), pointerEvents: 'none' },
  '& .now': {
    position: 'relative',
    zIndex: 8,
    alignSelf: 'start',
    height: 0,
    marginTop: 'calc(var(--now) * var(--rh))',
    borderTop: `${px(cal.nowLine)} solid ${theme.vars.palette.text.primary}`,
    pointerEvents: 'none',
    '&::before': {
      content: '""',
      position: 'absolute',
      left: cal.nowDotOffset,
      top: cal.nowDotOffset,
      width: cal.nowDot,
      height: cal.nowDot,
      borderRadius: cal.nowDot / 2,
      backgroundColor: theme.vars.palette.text.primary,
    },
  },
  '& .sk': {
    margin: px(cal.blockMarginY),
    marginInline: px(cal.blockMarginX),
    borderRadius: cal.blockRadius,
  },
  ...entering(settled),
}))

// A grid wider than its box (many courts, a tablet): it scrolls in its own box, the time column and the header row
// staying put (G-R9).
export const Scroll = styled('div', { shouldForwardProp: (prop) => prop !== 'boxed' })<{ boxed: boolean }>(
  ({ theme, boxed }) => ({
    minWidth: 0,
    ...(boxed && {
      overflow: 'auto',
      overscrollBehavior: 'contain',
      maxHeight: `max(${cal.scrollMaxHeight}, calc${gridRoom})`,
      borderRadius: tokens.space.radius,
      boxShadow: theme.vars.palette.shadow.card,
      '& > div': { boxShadow: 'none', width: 'max-content', minWidth: '100%' },
    }),
  }),
)
