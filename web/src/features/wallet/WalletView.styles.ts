import { Card } from '@mui/material'
import { type CSSObject, styled } from '@mui/material/styles'

import { enterAnimation, motion, ms, reducedMotionQuery } from 'src/app/motion'
import { layout, px } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'
import { ListRow } from 'src/components/ListSurface.styles'
import { TOAST_FLOOR } from 'src/components/toastFloor'

const { booking, wallet } = mockupTokens

const DOCK_LAST = 1
const REDUCED = `@media ${reducedMotionQuery}`
const dockEnter = enterAnimation(motion.surfaceRise)

// Mockup .cd-half: one flat column on the phone, where the dock and the debt's buttons follow the entries; two columns
// from the desktop breakpoint, where they stay in the first.
export const Columns = styled('div')(({ theme }) => ({
  flex: 1,
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.section),
  minWidth: 0,
  [theme.breakpoints.up('md')]: {
    display: 'grid',
    gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
    alignItems: 'start',
  },
}))

export const FirstColumn = styled('div')(({ theme }) => ({
  display: 'contents',
  [theme.breakpoints.up('md')]: {
    display: 'flex',
    flexDirection: 'column',
    gap: theme.spacing(layout.section),
    minWidth: 0,
  },
}))

// Mockup .stack: a label and what it heads, or a figure under its caption.
export const Group = styled('section', { shouldForwardProp: (prop) => prop !== 'tight' })<{ tight?: boolean }>(
  ({ theme, tight = false }) => ({
    display: 'flex',
    flexDirection: 'column',
    gap: tight ? theme.spacing(2) : theme.spacing(layout.gap),
    minWidth: 0,
  }),
)

// "Dobít": no surface on the phone, where its dock floats on its own; a card holding the dock on the desktop.
export const TopUpCard = styled('section')(({ theme }) => ({
  display: 'contents',
  [theme.breakpoints.up('md')]: {
    display: 'flex',
    flexDirection: 'column',
    gap: theme.spacing(layout.section),
    padding: tokens.space.cardPadding,
    borderRadius: tokens.space.radius,
    backgroundColor: theme.vars.palette.background.paper,
    boxShadow: theme.vars.palette.shadow.card,
  },
}))

// Mockup .dock.kc-dock-slim, one row above the phone's tab bar while the entries scroll under it. It keeps its place in
// the flow when it steps away, so nothing on the page moves and the last entry always clears it. On the desktop the
// card's last row, the amount beside the button.
export const TopUpDock = styled('div', { shouldForwardProp: (prop) => prop !== 'away' })<{ away?: boolean }>(
  ({ theme, away = false }) => ({
    order: DOCK_LAST,
    position: 'sticky',
    bottom: `calc(max(var(${TOAST_FLOOR}, 0px), env(safe-area-inset-bottom)) + ${px(booking.dockFloat)})`,
    zIndex: booking.dockLayer,
    display: 'grid',
    gridTemplateColumns: 'minmax(0, 1fr) auto',
    gridTemplateAreas: '"amount action" "balance action"',
    alignItems: 'center',
    columnGap: theme.spacing(layout.gap),
    padding: `${px(wallet.dockRowInset)} ${px(wallet.dockRowInset)} ${px(wallet.dockRowInset)} ${theme.spacing(8)}`,
    borderRadius: tokens.space.radiusContainer,
    backgroundColor: theme.vars.palette.background.paper,
    boxShadow: `${booking.dockShadow}, ${theme.vars.palette.shadow.card}`,
    transition: `transform ${ms(wallet.dockAway)} ${motion.ease}, opacity ${ms(wallet.dockAway)} ${motion.ease}`,
    ...(away && {
      transform: `translateY(calc(100% + ${px(booking.dockFloat)}))`,
      opacity: 0,
      pointerEvents: 'none',
      '&:focus-within': { transform: 'none', opacity: 1, pointerEvents: 'auto' },
    }),
    ...dockEnter,
    [REDUCED]: { ...(dockEnter[REDUCED] as CSSObject), transition: 'none' },
    [theme.breakpoints.up('md')]: {
      position: 'static',
      gridTemplateAreas: '"amount action" "balance action" "note note"',
      gap: theme.spacing(0, layout.gap),
      padding: 0,
      borderRadius: 0,
      backgroundColor: 'transparent',
      boxShadow: 'none',
      animation: 'none',
      transform: 'none',
      opacity: 1,
      pointerEvents: 'auto',
    },
  }),
)

export const DockAmount = styled('p')(({ theme }) => ({
  gridArea: 'amount',
  margin: 0,
  ...theme.typography.subtitle1,
  fontVariantNumeric: 'tabular-nums',
}))

export const DockBalance = styled('p')(({ theme }) => ({
  gridArea: 'balance',
  margin: 0,
  ...theme.typography.caption,
  color: theme.vars.palette.text.secondary,
  fontVariantNumeric: 'tabular-nums',
}))

// With no amount the row is this one action alone.
export const DockAction = styled('div', { shouldForwardProp: (prop) => prop !== 'alone' })<{ alone?: boolean }>(
  ({ alone = false }) => ({
    gridArea: 'action',
    display: 'grid',
    ...(alone && { gridColumn: '1 / -1', gridRow: '1 / -1' }),
  }),
)

// What the phone's row has no room for, on the page above it, under the amounts.
export const PageNote = styled('p')(({ theme }) => ({
  margin: 0,
  ...theme.typography.caption,
  color: theme.vars.palette.text.secondary,
  [theme.breakpoints.up('md')]: { display: 'none' },
}))

export const DockNote = styled('p')(({ theme }) => ({
  gridArea: 'note',
  margin: 0,
  ...theme.typography.caption,
  color: theme.vars.palette.text.secondary,
  display: 'none',
  [theme.breakpoints.up('md')]: { display: 'block', marginTop: theme.spacing(layout.gap) },
}))

// Mockup .chip.pill.kc-chip-ro: the amounts of a centre without a gateway, to read and not to press.
export const ReadOnlyChip = styled('span')(({ theme }) => ({
  display: 'inline-flex',
  alignItems: 'center',
  minHeight: tokens.space.minTarget,
  padding: theme.spacing(0, 8),
  borderRadius: tokens.space.radius,
  backgroundColor: theme.vars.palette.background.paper,
  boxShadow: theme.vars.palette.shadow.card,
  fontSize: mockupTokens.type.segment.size,
  fontWeight: mockupTokens.type.segment.weight,
  fontVariantNumeric: 'tabular-nums',
  [theme.breakpoints.up('md')]: { backgroundColor: theme.vars.palette.background.default, boxShadow: 'none' },
}))

export const ReadOnlyChips = styled('div')(({ theme }) => ({
  display: 'flex',
  flexWrap: 'wrap',
  gap: theme.spacing(layout.gap),
}))

// The debt's buttons: last on the phone, under the balance on the desktop.
export const DebtActions = styled('div')(({ theme }) => ({
  order: DOCK_LAST,
  marginTop: 'auto',
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.gap),
  [theme.breakpoints.up('md')]: { marginTop: 0 },
}))

export const CentredCaption = styled('p')(({ theme }) => ({
  margin: 0,
  ...theme.typography.caption,
  color: theme.vars.palette.text.secondary,
  textAlign: 'center',
  fontVariantNumeric: 'tabular-nums',
}))

// Mockup .item, with .py-pay's document line when it has one.
export const EntryRow = styled(ListRow)(({ theme }) => ({
  flexWrap: 'wrap',
  gap: theme.spacing(3, layout.gap),
  padding: theme.spacing(7, layout.card),
  overflowWrap: 'anywhere',
}))

export const EntryText = styled('div')({ flex: 1, minWidth: 0 })

// Mockup .amount-plus and .amount-minus: plus in the success colour, minus in the text colour.
export const EntryAmount = styled('span', { shouldForwardProp: (prop) => prop !== 'plus' })<{ plus: boolean }>(
  ({ theme, plus }) => ({
    ...theme.typography.subtitle1,
    fontVariantNumeric: 'tabular-nums',
    whiteSpace: 'nowrap',
    color: plus ? theme.vars.palette.success.main : theme.vars.palette.text.primary,
  }),
)

export const EntryDocument = styled('div')({ flex: '1 0 100%' })

export const EmptyCard = styled(Card)(({ theme }) => ({
  ...theme.typography.body1,
  textAlign: 'center',
}))
