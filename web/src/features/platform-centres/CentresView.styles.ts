import { Card, InputBase } from '@mui/material'
import { styled } from '@mui/material/styles'

import { staggerChildren } from 'src/app/motion'
import { layout } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'
import { InfoNote } from 'src/components/InfoNote'
import { StaggerGroup } from 'src/components/motion/StaggerGroup'

const { type } = mockupTokens

// Mockup .grid3 of .stat tiles, rising one after another on the first paint.
export const StatGrid = styled(StaggerGroup)(({ theme }) => ({
  display: 'grid',
  gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
  gap: theme.spacing(layout.gap),
  [theme.breakpoints.down('sm')]: { gridTemplateColumns: 'minmax(0, 1fr)' },
}))

export const StatCard = styled(Card)(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(2),
}))

export const SystemStatus = styled('p', { shouldForwardProp: (prop) => prop !== 'healthy' })<{ healthy: boolean }>(
  ({ theme, healthy }) => ({
    display: 'flex',
    alignItems: 'center',
    gap: theme.spacing(4),
    margin: 0,
    ...theme.typography.h2,
    color: healthy ? theme.vars.palette.success.main : theme.vars.palette.warning.main,
  }),
)

// Mockup .row.wrap: the search field, then the status chips.
export const Toolbar = styled('div')(({ theme }) => ({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
}))

// Mockup .input-wrap with the search icon, at most 420 px wide.
export const SearchField = styled(InputBase)(({ theme }) => ({
  flex: '1 1 auto',
  maxWidth: mockupTokens.console.searchMaxWidth,
  gap: theme.spacing(layout.gap),
  '& > svg': { flexShrink: 0, color: theme.vars.palette.text.secondary },
}))

export const StaggerBody = styled('tbody', { shouldForwardProp: (prop) => prop !== 'settled' })<{ settled: boolean }>(
  ({ settled }) => (settled ? {} : staggerChildren()),
)

export const TwoLines = styled('div')({ display: 'flex', flexDirection: 'column', minWidth: 0 })

export const RowActions = styled('div')({ display: 'flex', alignItems: 'center' })

// Mockup .ad-note: the shield on the accent tint, in 14 px text.
export const PrivacyNote = styled(InfoNote)(({ theme }) => ({
  padding: theme.spacing(7, layout.card),
  fontSize: type.segment.size,
  lineHeight: tokens.type.body.lineHeight,
}))
