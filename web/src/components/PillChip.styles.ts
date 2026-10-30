import { ButtonBase } from '@mui/material'
import { styled } from '@mui/material/styles'

import { pressable } from 'src/app/motion'
import { focusRing, layout } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'

const { type } = mockupTokens

export const Chips = styled('div')(({ theme }) => ({ display: 'flex', gap: theme.spacing(layout.gap) }))

// Mockup .chip.pill: paper with the card shadow (on a card or dialog the canvas fill, .card .chip); pressed on the
// accent. A short fixed set only: an open-ended list is a dropdown.
export const PillChip = styled(ButtonBase, { shouldForwardProp: (prop) => prop !== 'onSurface' })<{
  onSurface?: boolean
}>(({ theme, onSurface = false }) => ({
  flex: '0 0 auto',
  minHeight: tokens.space.minTarget,
  padding: theme.spacing(0, 8),
  borderRadius: tokens.space.radius,
  backgroundColor: onSurface ? theme.vars.palette.background.default : theme.vars.palette.background.paper,
  boxShadow: onSurface ? 'none' : theme.vars.palette.shadow.card,
  fontSize: type.segment.size,
  fontWeight: type.segment.weight,
  color: theme.vars.palette.text.primary,
  ...pressable(),
  '&:hover': { backgroundColor: theme.vars.palette.accentTint },
  '&[aria-pressed="true"]': {
    backgroundColor: theme.vars.palette.primary.main,
    color: theme.vars.palette.primary.contrastText,
  },
  ...focusRing(theme),
}))
