import { styled } from '@mui/material/styles'

import { layout } from 'src/app/theme'
import { mockupTokens } from 'src/app/tokens'

// Phone app bar of a customer page (mockup .appbar); the desktop top bar shows the centre already.
export const PhoneAppBar = styled('div')(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
  minHeight: mockupTokens.space.appBarHeight,
  [theme.breakpoints.up('md')]: { display: 'none' },
}))
