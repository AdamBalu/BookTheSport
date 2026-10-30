import { styled } from '@mui/material/styles'

import { layout } from 'src/app/theme'

// Mockup .grid2 (align-items: start): the weekly card left, exceptions and closures right; stacked below md.
export const HoursGrid = styled('div')(({ theme }) => ({
  display: 'grid',
  alignItems: 'start',
  gap: theme.spacing(layout.gap),
  gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
  [theme.breakpoints.down('md')]: { gridTemplateColumns: 'minmax(0, 1fr)', gap: theme.spacing(layout.section) },
}))

// Mockup .select-btn in the page .stack: stretched across the column, its content kept at the start.
export const ScopeBar = styled('div')({
  display: 'flex',
  flexDirection: 'column',
  '& > .MuiButtonBase-root': { justifyContent: 'flex-start' },
})
