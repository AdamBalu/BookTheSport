import { styled } from '@mui/material/styles'

import { layout } from 'src/app/theme'
import { tokens } from 'src/app/tokens'

// Mockup .stack (gap 6 px): a field or field pair with the caption under it ("Dříve: …", "Způsob nejde …").
export const FieldStack = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(3),
  minWidth: 0,
}))

// Mockup .card.flat.stack (gap 8 px): the change's impact on the canvas, its options raised above it.
export const ImpactSurface = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(4),
  padding: theme.spacing(layout.card),
  borderRadius: tokens.space.radius,
  backgroundColor: theme.vars.palette.background.default,
}))

// Mockup .row (gap 8 px): the warning icon in var(--warning) beside "Týká se N zákazníků ve skupině".
export const ImpactTitle = styled('div')(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  gap: theme.spacing(4),
  '& > svg': { flexShrink: 0, color: theme.vars.palette.warning.main },
}))
