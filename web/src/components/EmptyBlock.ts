import { styled } from '@mui/material/styles'

import { layout } from 'src/app/theme'

// Mockup .card .empty: a muted icon, the line and its action centred in the card.
export const EmptyBlock = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
  padding: theme.spacing(14, 8),
  textAlign: 'center',
  '& > svg': { color: theme.vars.palette.text.secondary },
}))
