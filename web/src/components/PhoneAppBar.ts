import { styled } from '@mui/material/styles'

import { layout } from 'src/app/theme'
import { mockupTokens } from 'src/app/tokens'

// Phone app bar of a customer page (mockup .appbar); the desktop top bar shows the centre already.
export const PhoneAppBar = styled('div')(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
  minHeight: mockupTokens.space.appBarHeight,
  // The bar's buttons keep their 44 px; only the centre name gives way.
  '& > .MuiButtonBase-root': { flexShrink: 0 },
  [theme.breakpoints.up('md')]: { display: 'none' },
}))
