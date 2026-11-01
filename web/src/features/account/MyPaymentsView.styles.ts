import { styled } from '@mui/material/styles'

import { layout } from 'src/app/theme'

// The desktop's Zpět and title; the phone has them in its app bar.
export const DesktopTitle = styled('div')(({ theme }) => ({
  display: 'none',
  [theme.breakpoints.up('md')]: { display: 'flex', alignItems: 'center', gap: theme.spacing(layout.gap) },
}))
