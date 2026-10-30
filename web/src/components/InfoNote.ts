import { styled, type Theme } from '@mui/material/styles'

import { layout } from 'src/app/theme'
import { tokens } from 'src/app/tokens'

type Tone = 'accent' | 'muted' | 'warning'

const ICON_COLOR: Record<Tone, (theme: Theme) => string> = {
  accent: (theme) => theme.vars.palette.accentStrong,
  muted: (theme) => theme.vars.palette.text.secondary,
  warning: (theme) => theme.vars.palette.warning.main,
}

// Mockup info card (.card.flat with the info icon): on the accent tint, or on the canvas with a muted icon or the
// warning icon (the restore dialog's .card.flat with i-alert in var(--warning)).
export const InfoNote = styled('div', { shouldForwardProp: (prop) => prop !== 'tone' })<{ tone: Tone }>(
  ({ theme, tone }) => ({
    display: 'flex',
    alignItems: 'flex-start',
    gap: theme.spacing(layout.gap),
    padding: theme.spacing(layout.card),
    borderRadius: tokens.space.radius,
    backgroundColor: tone === 'accent' ? theme.vars.palette.accentTint : theme.vars.palette.background.default,
    color: theme.vars.palette.text.primary,
    '& > svg': { color: ICON_COLOR[tone](theme) },
  }),
)
