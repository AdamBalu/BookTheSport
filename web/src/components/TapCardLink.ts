import { Link } from 'react-router'
import { styled } from '@mui/material/styles'

import { pressable } from 'src/app/motion'
import { focusRing, layout } from 'src/app/theme'
import { tokens } from 'src/app/tokens'

// Mockup .card.tap as a link: a paper card that takes the accent tint under the pointer and presses in.
export const TapCardLink = styled(Link)(({ theme }) => ({
  padding: theme.spacing(layout.card),
  borderRadius: tokens.space.radius,
  backgroundColor: theme.vars.palette.background.paper,
  boxShadow: theme.vars.palette.shadow.card,
  color: theme.vars.palette.text.primary,
  textDecoration: 'none',
  ...pressable(),
  '&:hover': { backgroundColor: theme.vars.palette.accentTint },
  ...focusRing(theme),
}))
