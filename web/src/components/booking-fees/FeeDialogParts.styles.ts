import { styled } from '@mui/material/styles'

import { layout, px } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'

// Mockup .stack gap 6.
export const Tight = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(3),
}))

export const MoneyLine = styled('div')(({ theme }) => ({
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'baseline',
  gap: theme.spacing(layout.gap),
  '& > .muted': { color: theme.vars.palette.text.secondary },
  '& .tnum': { fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' },
}))

export const Rule = styled('hr')(({ theme }) => ({
  width: '100%',
  margin: 0,
  border: 0,
  borderTop: `${px(mockupTokens.space.hairline)} solid ${theme.vars.palette.divider}`,
}))

// The strike box of the fee dialogs (mockup .card.flat.stack gap 2).
export const StrikeCard = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(1),
  padding: theme.spacing(layout.card),
  borderRadius: tokens.space.radius,
  backgroundColor: theme.vars.palette.background.default,
  '& p': { margin: 0 },
}))
