import { Card, Typography } from '@mui/material'
import { type CSSObject, styled, type Theme } from '@mui/material/styles'

import { layout, px } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'
import { plainCard, StackCard } from 'src/components/StackCard'

const { checkout, space } = mockupTokens

// Phone: one column (hold, booking, add-ons, payment, summary, consent, button). Desktop (mockup .cols): the booking,
// add-ons and payment on the left, the order card on the right; on the phone both columns dissolve into the page.
const page = (theme: Theme): CSSObject => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.section),
  minWidth: 0,
  [theme.breakpoints.up('md')]: {
    display: 'grid',
    gridTemplateColumns: `minmax(0, 1fr) ${px(checkout.sideColumn)}`,
    alignItems: 'start',
  },
})

export const Page = styled('div')(({ theme }) => page(theme))

export const FormPage = styled('form')(({ theme }) => page(theme))

export const TitleRow = styled('div')(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
  minHeight: space.appBarHeight,
  order: -2,
  [theme.breakpoints.up('md')]: { gridColumn: '1 / -1', order: 0 },
}))

export const MainColumn = styled('div')(({ theme }) => ({
  display: 'contents',
  [theme.breakpoints.up('md')]: { display: 'flex', flexDirection: 'column', gap: theme.spacing(layout.section) },
}))

// Mockup .card.cd-side: the sticky order card of the desktop.
export const SideCard = styled('section')(({ theme }) => ({
  display: 'contents',
  [theme.breakpoints.up('md')]: {
    position: 'sticky',
    top: theme.spacing(layout.section),
    display: 'flex',
    flexDirection: 'column',
    gap: theme.spacing(layout.section),
    padding: theme.spacing(layout.section),
    borderRadius: tokens.space.radius,
    backgroundColor: theme.vars.palette.background.paper,
    boxShadow: theme.vars.palette.shadow.container,
  },
}))

// Mockup .card.row: the booking with its price; dimmed (.bk-off) once the hold is gone.
export const BookingRow = styled(Card, { shouldForwardProp: (prop) => prop !== 'off' })<{ off?: boolean }>(
  ({ theme, off = false }) => ({
    display: 'flex',
    alignItems: 'center',
    gap: theme.spacing(6),
    '& > svg': { flexShrink: 0, color: theme.vars.palette.text.secondary },
    ...(off && { opacity: space.disabledOpacity }),
  }),
)

// G38: an order of several courts, its header over one row per court.
export const OrderCard = styled(StackCard, { shouldForwardProp: (prop) => prop !== 'off' })<{ off?: boolean }>(
  ({ off = false }) => ({ ...(off && { opacity: space.disabledOpacity }) }),
)

export const OrderHeader = styled('div')(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  gap: theme.spacing(6),
  '& > svg': { flexShrink: 0, color: theme.vars.palette.text.secondary },
}))

export const CourtRows = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.gap),
  paddingTop: theme.spacing(layout.gap),
  borderTop: `${px(space.hairline)} solid ${theme.vars.palette.divider}`,
}))

export const CourtRow = styled('div')(({ theme }) => ({
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'baseline',
  gap: theme.spacing(layout.gap),
  '& > :last-child': { ...theme.typography.subtitle1, fontVariantNumeric: 'tabular-nums' },
}))

export const Grow = styled('div')({ flex: 1, minWidth: 0, overflowWrap: 'anywhere' })

export const Figure = styled('span')({ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' })

// Mockup .t-card.tnum between the stepper's buttons: "2 karty".
export const CardCount = styled('span')(({ theme }) => ({
  ...theme.typography.h2,
  minWidth: checkout.cardCountWidth,
  textAlign: 'center',
  fontVariantNumeric: 'tabular-nums',
}))

// Mockup .stack with its .lbl heading (Doplňky, Platba). A group of tiles is as wide as the tiles beside it, without the
// cap a form field has on a wide monitor.
export const Section = styled('section')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.gap),
  // Also when it sits in a CollapseAway, which folds it away when a pass covers the order
  '& > [role="radiogroup"], & > .MuiCollapse-root [role="radiogroup"]': { maxWidth: 'none' },
}))

// The order summary: a card on the phone (mockup .card.stack), plain rows in the desktop order card.
export const Summary = styled(StackCard)(({ theme }) => ({
  [theme.breakpoints.up('md')]: {
    ...plainCard,
    gap: theme.spacing(layout.section),
  },
}))

export const SummaryRows = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.gap),
}))

export const CardsHead = styled('div')(({ theme }) => ({
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
}))

// Mockup .row.between: a muted label and its amount.
export const SummaryRow = styled('div')(({ theme }) => ({
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'baseline',
  gap: theme.spacing(layout.gap),
  '& > :first-of-type': { color: theme.vars.palette.text.secondary },
}))

export const TotalRow = styled('div')(({ theme }) => ({
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
}))

export const Divider = styled('hr')(({ theme }) => ({
  margin: 0,
  border: 'none',
  height: mockupTokens.space.hairline,
  backgroundColor: theme.vars.palette.divider,
}))

// The confirm button with the caption under it (mockup .stack).
// Mockup .cap.row under "Zaplatit": the lock, centred on a phone (G-P1-*-phone), at the left beside its text on a desktop.
export const GatewayNote = styled(Typography)(({ theme }) => ({
  display: 'flex',
  justifyContent: 'center',
  gap: theme.spacing(3),
  '& > svg': { flexShrink: 0, width: checkout.gatewayLock, height: checkout.gatewayLock },
  [theme.breakpoints.up('md')]: { justifyContent: 'flex-start', alignItems: 'flex-start', textAlign: 'left' },
})) as typeof Typography

// Mockup .bk-note's stack: the bold line and what can be done.
export const ResumeNote = styled('span')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.gap),
}))

export const Actions = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.gap),
  textAlign: 'center',
}))

// Mockup .card.stack with 20 px padding: the expired hold (G15) and a refused hold; on the phone right under the
// countdown, above the dimmed booking.
export const StateCard = styled(Card)(({ theme }) => ({
  order: -1,
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.gap),
  padding: theme.spacing(layout.section),
  [theme.breakpoints.up('md')]: { order: 0 },
}))
