import { Card } from '@mui/material'
import { styled } from '@mui/material/styles'

import { layout } from 'src/app/theme'

// Mockup .card.stack: the centre's paragraphs on one paper card; a single line break stays a line break.
export const TextCard = styled(Card)(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.gap),
  '& > p': { whiteSpace: 'pre-line', overflowWrap: 'anywhere' },
}))
