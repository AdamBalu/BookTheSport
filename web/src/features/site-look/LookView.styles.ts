import { Card } from '@mui/material'
import { styled } from '@mui/material/styles'

import { layout } from 'src/app/theme'
import { mockupTokens } from 'src/app/tokens'

// Mockup .ad-look: the settings column beside the 548 px preview; stacked below md.
export const LookGrid = styled('div')(({ theme }) => ({
  display: 'grid',
  gridTemplateColumns: 'minmax(0, 1fr)',
  gap: theme.spacing(layout.section),
  alignItems: 'start',
  [theme.breakpoints.up('md')]: {
    gridTemplateColumns: `minmax(0, 1fr) ${String(mockupTokens.space.previewColumn)}px`,
  },
}))

export const SettingsColumn = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.section),
  minWidth: 0,
}))

export const StackCard = styled(Card)(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.gap),
  minWidth: 0,
}))

export const RowText = styled('div')({ flex: 1, minWidth: 0 })
