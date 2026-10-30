import { ButtonBase, Card } from '@mui/material'
import { styled } from '@mui/material/styles'

import { enterAnimation, motion, pressable } from 'src/app/motion'
import { focusRing, layout, px } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'
import { TOAST_FLOOR } from 'src/components/toastFloor'

const { booking, space, type } = mockupTokens

// Mockup .dock: the running selection under the picker; a column when it carries a note and a full-width action
// (.bk-dock-col), and on the desktop the wider padding of the calendar's summary row.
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
  width: tokens.space.minTarget,
  height: tokens.space.minTarget,
  borderRadius: tokens.space.radius,
  color: theme.vars.palette.text.secondary,
  ...pressable(),
  '&:hover': { backgroundColor: theme.vars.palette.accentTint },
  '& svg': { fontSize: booking.tickIcon },
  ...focusRing(theme),
}))

// Mockup .card.cd-side: "Vaše rezervace" on the desktop's right.
export const SideCard = styled(Card)(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.gap),
  padding: theme.spacing(layout.section),
  ...enterAnimation(motion.surfaceRise),
})) as typeof Card

export const Divider = styled('hr')(({ theme }) => ({
  width: '100%',
  margin: theme.spacing(layout.gap / 2, 0),
  border: 'none',
  height: px(space.hairline),
  backgroundColor: theme.vars.palette.divider,
}))

export const PriceRow = styled('div')(({ theme }) => ({
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
}))

// A chosen block as a row (owner 2026-10-30): "Kurt 2 · 18:00–19:00", its price, ×; a hairline between rows.
export const BlockRows = styled('ul', { shouldForwardProp: (prop) => prop !== 'columns' })<{ columns?: boolean }>(
  ({ theme, columns = false }) => ({
    margin: 0,
    padding: 0,
    listStyle: 'none',
    display: 'flex',
    flexDirection: 'column',
    minWidth: 0,
    '& > li + li': { boxShadow: `0 -${px(space.hairline)} 0 ${theme.vars.palette.divider}` },
    ...(columns && {
      display: 'grid',
      gridTemplateColumns: `repeat(auto-fill, minmax(${px(booking.blockColumn)}, 1fr))`,
      columnGap: theme.spacing(booking.blockColumnGap / 2),
      '& > li + li': { boxShadow: 'none' },
    }),
  }),
)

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

// owner 2026-10-30: from 1280 px the summary floats in the bottom-right corner like a chat popup, above the test
// guide's button (toasts keep the bottom left); a pill until something is chosen, then the card, scrolling inside.
export const Floating = styled('div')(({ theme }) => ({
  position: 'fixed',
  right: theme.spacing(layout.card),
  bottom: px(mockupTokens.calendar.floatBottom),
  zIndex: booking.dockLayer,
  display: 'flex',
  justifyContent: 'flex-end',
  width: `min(${px(mockupTokens.calendar.floatWidth)}, calc(100vw - ${theme.spacing(layout.card * 2)}))`,
  pointerEvents: 'none',
  '& > *': {
    pointerEvents: 'auto',
    maxHeight: `calc(100dvh - ${px(mockupTokens.calendar.floatTopGap)})`,
    overflowY: 'auto',
    boxShadow: theme.vars.palette.shadow.popover,
    borderRadius: tokens.space.radius,
  },
  '& > section, & > div': { width: '100%' },
}))

// Keeps the page scrollable past the floating summary (its measured height plus its offset).
export const FloatSpacer = styled('div')({ flex: '0 0 auto' })

export const Expanded = styled('div')({ position: 'relative' })

// The panel's fold toggle: a 44 px chevron in the card's top-right corner.
export const HideButton = styled(ButtonBase)(({ theme }) => ({
  position: 'absolute',
  top: theme.spacing(2),
  right: theme.spacing(2),
  width: tokens.space.minTarget,
  height: tokens.space.minTarget,
  borderRadius: space.controlRadius,
  color: theme.vars.palette.text.secondary,
  ...pressable(),
  '&:hover': { backgroundColor: theme.vars.palette.accentTint },
  '& svg': { fontSize: booking.tickIcon },
  ...focusRing(theme),
}))

export const PillButton = styled(ButtonBase)(({ theme }) => ({
  minHeight: tokens.space.minTarget,
  padding: theme.spacing(0, 8),
  backgroundColor: theme.vars.palette.background.paper,
  ...theme.typography.subtitle1,
  color: theme.vars.palette.accentInk,
  ...pressable(),
  '&:hover': { backgroundColor: theme.vars.palette.accentTint },
  ...focusRing(theme),
  ...enterAnimation(motion.surfaceRise),
}))

export const Pill = styled('p')(({ theme }) => ({
  margin: 0,
  display: 'inline-flex',
  alignItems: 'center',
  minHeight: tokens.space.minTarget,
  padding: theme.spacing(0, 8),
  backgroundColor: theme.vars.palette.background.paper,
  ...theme.typography.subtitle1,
  color: theme.vars.palette.text.secondary,
  ...enterAnimation(motion.surfaceRise),
}))
