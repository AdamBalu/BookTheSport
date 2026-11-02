import { styled } from '@mui/material/styles'

import { layout } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'

const { type } = mockupTokens

// Mockup .ad-note (the accent tint, its icon in the strong accent) and .ad-banner (the warning tint and icon): an
// icon and a 14 px line in a 14 × 16 px padded block.
export const AdminNote = styled('div', { shouldForwardProp: (prop) => prop !== 'tone' })<{
  tone: 'accent' | 'warning'
}>(({ theme, tone }) => ({
  display: 'flex',
  alignItems: tone === 'accent' ? 'flex-start' : 'center',
  gap: theme.spacing(layout.gap + 1),
  padding: theme.spacing(7, layout.card),
  borderRadius: tokens.space.radius,
  backgroundColor: tone === 'accent' ? theme.vars.palette.accentTint : theme.vars.palette.warningTint,
  color: theme.vars.palette.text.primary,
  fontSize: type.segment.size,
  lineHeight: tokens.type.body.lineHeight,
  '& > svg': {
    flexShrink: 0,
    color: tone === 'accent' ? theme.vars.palette.accentStrong : theme.vars.palette.warning.main,
  },
}))

// Mockup G-S3 .ad-note with align-items:center: a session's or a centre's one line above the page.
export const AdminNoteLine = styled(AdminNote)({ alignItems: 'center' })
