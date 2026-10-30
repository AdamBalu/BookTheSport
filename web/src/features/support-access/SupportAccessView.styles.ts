import { styled } from '@mui/material/styles'

import { layout } from 'src/app/theme'

// Mockup .stack (gap 8px): a section's label above its cards or table.
export const Section = styled('section')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(4),
  minWidth: 0,
}))

// Mockup .row (align-items:flex-start): the avatar, who asked, then the state badge.
export const WhoRow = styled('div')(({ theme }) => ({
  display: 'flex',
  alignItems: 'flex-start',
  gap: theme.spacing(layout.gap),
}))

export const Grow = styled('div')({ flex: 1, minWidth: 0, overflowWrap: 'anywhere' })

// Mockup .row.wrap: "Přístup na", the 24/48/72 h choice, then Zamítnout and Schválit at the end.
export const ActionRow = styled('div')(({ theme }) => ({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
  '& > .grow': { flex: 1 },
}))

// A history cell's two lines (name over e-mail, badge over its caption); the reason may wrap.
export const CellLines = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'flex-start',
  gap: theme.spacing(2),
}))
