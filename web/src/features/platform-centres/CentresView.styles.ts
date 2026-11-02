import { InputBase } from '@mui/material'
import { styled } from '@mui/material/styles'

import { staggerChildren } from 'src/app/motion'
import { layout } from 'src/app/theme'
import { mockupTokens } from 'src/app/tokens'
import { Chips } from 'src/components/PillChip.styles'

// Mockup .row.wrap: the search field, then the status chips.
export const Toolbar = styled('div')(({ theme }) => ({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
}))

// Four filters don't fit one row on a phone.
export const FilterChips = styled(Chips)({ flexWrap: 'wrap' })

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
