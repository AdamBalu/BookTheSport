import { Card } from '@mui/material'
import { styled } from '@mui/material/styles'

import { layout } from 'src/app/theme'

// Mockup .card.stack centred around a check-in code: a card on the phone, plain inside the desktop's own card.
export const QrCodeCard = styled(Card)(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
  [theme.breakpoints.up('md')]: { padding: 0, boxShadow: 'none', backgroundColor: 'transparent' },
}))
