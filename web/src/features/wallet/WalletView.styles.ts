import { Card, Skeleton } from '@mui/material'
import { styled } from '@mui/material/styles'

import { enterAnimation, motion } from 'src/app/motion'
import { layout, px } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'
import { ListRow } from 'src/components/ListSurface.styles'
import { TOAST_FLOOR } from 'src/components/toastFloor'

const { booking } = mockupTokens

const DOCK_LAST = 1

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

// The balance on the centre's accent, its caption and figure in the on-accent: an owner's exception to "no KPI tiles"
// for this one figure. The plain fill stands in where a browser can't mix the gradient's far stop.
export const BalanceCard = styled(Group)(({ theme }) => ({
  padding: tokens.space.cardPadding,
  borderRadius: tokens.space.radius,
  color: theme.vars.palette.primary.contrastText,
  backgroundColor: theme.vars.palette.primary.main,
  backgroundImage: theme.vars.palette.balanceGradient,
  boxShadow: theme.vars.palette.shadow.card,
}))

export const BalanceCaption = styled('p')(({ theme }) => ({ margin: 0, ...theme.typography.caption }))

export const BalanceSkeleton = styled(Skeleton)(({ theme }) => ({
  backgroundColor: `color-mix(in srgb, ${theme.vars.palette.primary.contrastText} ${String(mockupTokens.balanceCard.skeletonInk)}%, transparent)`,
}))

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

// Mockup .dock.bk-dock-col, above the phone's tab bar while the entries scroll under it; on the desktop the card's last
// row, the amount beside the button.
export const TopUpDock = styled('div')(({ theme }) => ({
  order: DOCK_LAST,
  position: 'sticky',
  bottom: `calc(var(${TOAST_FLOOR}, 0px) + ${px(booking.dockFloat)})`,
  zIndex: booking.dockLayer,
  display: 'grid',
  gridTemplateColumns: 'minmax(0, 1fr) auto',
  gridTemplateAreas: '"amount balance" "action action" "note note"',
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
  padding: theme.spacing(8),
  borderRadius: tokens.space.radiusContainer,
  backgroundColor: theme.vars.palette.background.paper,
  boxShadow: `${booking.dockShadow}, ${theme.vars.palette.shadow.card}`,
  ...enterAnimation(motion.surfaceRise),
  [theme.breakpoints.up('md')]: {
    position: 'static',
    gridTemplateAreas: '"amount action" "balance action" "note note"',
    gap: theme.spacing(0, layout.gap),
    padding: 0,
    borderRadius: 0,
    backgroundColor: 'transparent',
    boxShadow: 'none',
    animation: 'none',
  },
}))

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

export const DockAction = styled('div')({ gridArea: 'action', display: 'grid' })

export const DockNote = styled('p')(({ theme }) => ({
  gridArea: 'note',
  margin: 0,
  ...theme.typography.caption,
  color: theme.vars.palette.text.secondary,
  textAlign: 'center',
  [theme.breakpoints.up('md')]: { marginTop: theme.spacing(layout.gap), textAlign: 'left' },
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
