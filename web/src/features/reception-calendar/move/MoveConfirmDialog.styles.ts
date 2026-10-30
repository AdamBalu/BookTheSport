import { styled } from '@mui/material/styles'

import { layout } from 'src/app/theme'
import { tokens } from 'src/app/tokens'

// Mockup .card.flat.stack: "Z" and "Na" on the canvas, 8 px apart.
export const RouteCard = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(4),
  padding: theme.spacing(layout.card),
  borderRadius: tokens.space.radius,
  backgroundColor: theme.vars.palette.background.default,
}))

export const RouteLine = styled('div', { shouldForwardProp: (prop) => prop !== 'accent' })<{ accent?: boolean }>(
  ({ theme, accent }) => ({
    display: 'flex',
    alignItems: 'center',
    gap: theme.spacing(layout.gap),
    '& > svg': { color: accent ? theme.vars.palette.primary.main : theme.vars.palette.text.secondary },
    '& p': { margin: 0 },
  }),
)

// Mockup .stack gap 6: the label left, the amount right.
export const MoneyRows = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(3),
}))

export const MoneyRow = styled('div')(({ theme }) => ({
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'baseline',
  gap: theme.spacing(layout.gap),
  '& .muted': { color: theme.vars.palette.text.secondary },
  '& .tnum': { fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' },
}))

export const NewPrice = styled('div')(({ theme }) => ({
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'baseline',
  gap: theme.spacing(layout.gap),
}))
