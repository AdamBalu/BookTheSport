import { styled } from '@mui/material/styles'

import { layout } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'

// The sign-up composition of screen-sign-in; on wider screens the same column centred (mockup .cd-auth width).
export const Column = styled('form')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.section),
  width: '100%',
  maxWidth: mockupTokens.space.authColumnWidth,
  margin: '0 auto',
}))

// Phone app bar with the centre's logo (mockup sign-up .appbar); the desktop top bar shows it already.
export const AppBar = styled('div')(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  minHeight: mockupTokens.space.appBarHeight,
  [theme.breakpoints.up('md')]: { display: 'none' },
}))

export const Heading = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(2),
}))

export const Stack = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.gap),
}))

// Mockup info card (.card.flat on the accent tint).
export const Note = styled('div')(({ theme }) => ({
  display: 'flex',
  alignItems: 'flex-start',
  gap: theme.spacing(layout.gap),
  padding: theme.spacing(layout.card),
  borderRadius: tokens.space.radius,
  backgroundColor: theme.vars.palette.accentTint,
  color: theme.vars.palette.text.primary,
  '& > svg': { color: theme.vars.palette.accentStrong },
}))
