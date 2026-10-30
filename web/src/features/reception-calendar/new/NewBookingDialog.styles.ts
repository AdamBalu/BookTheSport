import { styled } from '@mui/material/styles'

import { layout, px } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'

const { space } = mockupTokens

type Ring = 'none' | 'accent' | 'danger'

// Mockup .dialog .card.flat: the slot card (.row), its open editor (.stack) and the picked customer, ringed in the
// accent (picked) or the danger colour (the slot was just taken, G-R16).
export const FlatCard = styled('div', { shouldForwardProp: (prop) => prop !== 'ring' && prop !== 'stack' })<{
  ring?: Ring
  stack?: boolean
}>(({ theme, ring = 'none', stack = false }) => ({
  display: 'flex',
  flexDirection: stack ? 'column' : 'row',
  alignItems: stack ? 'stretch' : 'center',
  gap: theme.spacing(layout.gap),
  padding: theme.spacing(layout.card),
  borderRadius: tokens.space.radius,
  backgroundColor: theme.vars.palette.background.default,
  boxShadow: {
    none: 'none',
    accent: `inset 0 0 0 ${px(space.ring)} ${theme.vars.palette.primary.main}`,
    danger: `inset 0 0 0 ${px(space.ring)} ${theme.vars.palette.error.main}`,
  }[ring],
  // The court icon leads the card, or its header row while the slot is being changed.
  '& > svg, & > div:first-of-type > svg': {
    flexShrink: 0,
    color: ring === 'danger' ? theme.vars.palette.error.main : theme.vars.palette.text.secondary,
  },
}))

export const CardRow = styled('div')(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
}))

export const Grow = styled('div')({ flex: 1, minWidth: 0 })

// Mockup .btn.text.sm[align-self:flex-start]: "Walk-in bez účtu" / "Hledat zákazníka" under the customer.
export const StartButton = styled('div')({ alignSelf: 'flex-start' })

export const BadgeRow = styled('div')(({ theme }) => ({
  display: 'flex',
  flexWrap: 'wrap',
  gap: theme.spacing(3),
}))

// Mockup .row.between: the price captions and the figure.
export const PriceRow = styled('div')(({ theme }) => ({
  display: 'flex',
  alignItems: 'flex-end',
  justifyContent: 'space-between',
  gap: theme.spacing(layout.gap),
  '& .figure': { whiteSpace: 'nowrap' },
}))

// A court's price line of a booking for several courts (G-R12).
export const CourtAmount = styled('span')(({ theme }) => ({
  ...theme.typography.body1,
  fontVariantNumeric: 'tabular-nums',
}))

// The loading dialog's blocks, a gap apart.
export const SkeletonStack = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.gap),
}))
