import { styled } from '@mui/material/styles'

import { layout } from 'src/app/theme'
import { tokens } from 'src/app/tokens'

export const Page = styled('main')(({ theme }) => ({
  minHeight: '100vh',
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.section),
  padding: theme.spacing(layout.section, layout.card),
  backgroundColor: theme.vars.palette.background.default,
  [theme.breakpoints.up('sm')]: { padding: theme.spacing(layout.section * 2) },
}))

export const Toolbar = styled('div')(({ theme }) => ({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
}))

export const Section = styled('section')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.gap),
}))

export const Stage = styled('div')(({ theme }) => ({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'flex-start',
  gap: theme.spacing(14),
}))

export const IconSheet = styled('div')(({ theme }) => ({
  display: 'grid',
  gridTemplateColumns: `repeat(auto-fill, minmax(${theme.spacing(95)}, 1fr))`,
  gap: theme.spacing(layout.gap),
  color: theme.vars.palette.text.primary,
}))

export const IconRow = styled('div')(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  gap: theme.spacing(6),
  minHeight: tokens.space.minTarget,
}))

export const LargeIcon = styled('span')(({ theme }) => ({
  display: 'inline-flex',
  '& svg': { fontSize: theme.spacing(12) },
}))

export const Anchor = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'flex-start',
  gap: theme.spacing(6),
}))
