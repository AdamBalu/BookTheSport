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

// A card dropping its surface (inside the desktop's own card). The clip goes with it: with no padding left, the card's
// rounded corners would cut the glyphs of the first and last lines, which now reach them.
export const plainCard = { padding: 0, overflow: 'visible', backgroundColor: 'transparent', boxShadow: 'none' }
