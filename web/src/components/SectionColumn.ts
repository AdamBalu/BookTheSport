import { styled } from '@mui/material/styles'

import { layout } from 'src/app/theme'

// Mockup .stack-s: blocks under each other, a section gap apart (one column of a two-column page).
export const SectionColumn = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.section),
  minWidth: 0,
}))
