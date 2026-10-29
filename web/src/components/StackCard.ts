import { Card } from '@mui/material'
import { styled } from '@mui/material/styles'

import { layout } from 'src/app/theme'

// Mockup .card.stack: a card whose children sit a gap apart; `component` keeps Card's polymorphism (e.g. "section").
export const StackCard = styled(Card)(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.gap),
  minWidth: 0,
})) as typeof Card
