import { styled } from '@mui/material/styles'

import { layout } from 'src/app/theme'
import { tokens } from 'src/app/tokens'

type Tone = 'accent' | 'muted'

// Mockup info card (.card.flat with the info icon): on the accent tint, or on the canvas with a muted icon.
export const InfoNote = styled('div', { shouldForwardProp: (prop) => prop !== 'tone' })<{ tone: Tone }>(
  ({ theme, tone }) => ({
    display: 'flex',
    alignItems: 'flex-start',
    gap: theme.spacing(layout.gap),
    padding: theme.spacing(layout.card),
    borderRadius: tokens.space.radius,
    backgroundColor: tone === 'accent' ? theme.vars.palette.accentTint : theme.vars.palette.background.default,
    color: theme.vars.palette.text.primary,
    '& > svg': { color: tone === 'accent' ? theme.vars.palette.accentStrong : theme.vars.palette.text.secondary },
  }),
)
