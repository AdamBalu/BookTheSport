import { styled } from '@mui/material/styles'

import { layout } from 'src/app/theme'

// A customer page that fills the shell's main column, its blocks a section apart (a bottom block can sit at the end
// with `margin-top: auto`).
export const PageStack = styled('div')(({ theme }) => ({
  flex: 1,
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.section),
  minWidth: 0,
}))
