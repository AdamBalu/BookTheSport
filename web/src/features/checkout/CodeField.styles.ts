import { styled } from '@mui/material/styles'

import { layout } from 'src/app/theme'

// Mockup .field .row: the code and "Použít".
export const CodeRow = styled('div')(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
}))

// Mockup .pv-applied .grow: what a code does, and what stays on it.
export const CodeText = styled('div')(({ theme }) => ({ flex: 1, minWidth: 0, paddingBlock: theme.spacing(4) }))

export const CodeLine = styled('p')({ margin: 0, fontVariantNumeric: 'tabular-nums' })
