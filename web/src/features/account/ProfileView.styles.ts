import { Card } from '@mui/material'
import { styled } from '@mui/material/styles'

import { layout } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'
import { SEGMENTED_TRACK_CLASS, segmentedOnSurface } from 'src/components/SegmentedControl.styles'

import type { DocumentStatusTone } from './documentStatus.format'

// Phone: the app bar row with the page title (mockup .appbar); desktop: the title above the columns.
export const TitleBar = styled('div')({
  display: 'flex',
  alignItems: 'center',
  minHeight: mockupTokens.space.appBarHeight,
})

// Mockup .cd-half: one column on the phone, two from the desktop breakpoint.
export const Columns = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.section),
  [theme.breakpoints.up('md')]: {
    display: 'grid',
    gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
    alignItems: 'start',
  },
}))

export const IdentityCard = styled(Card)(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
}))

// Mockup .card.row on --primary-tint with the --primary-strong icon; the warning tint while it ends soon, plain and muted
// once it has ended.
export const StatusCard = styled(IdentityCard, { shouldForwardProp: (prop) => prop !== 'tone' })<{
  tone: DocumentStatusTone
}>(({ theme, tone }) => ({
  ...(tone === 'expired' && { color: theme.vars.palette.text.secondary }),
  ...(tone === 'valid' && { backgroundColor: theme.vars.palette.accentTint }),
  ...(tone === 'expiring' && { backgroundColor: theme.vars.palette.warningTint }),
  '& > svg': {
    flexShrink: 0,
    ...(tone === 'valid' && { color: theme.vars.palette.accentStrong }),
    ...(tone === 'expiring' && { color: theme.vars.palette.warning.main }),
  },
}))

export const Grow = styled('div')({ flex: 1, minWidth: 0, overflowWrap: 'anywhere' })

export const Group = styled('section')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.gap),
}))

// The settings card of the desktop; on the phone the groups sit on the canvas. Inside the card the segmented
// control takes the canvas fill and the selected segment the paper (mockup .card .seg).
export const SettingsCard = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.section),
  [theme.breakpoints.up('md')]: {
    padding: theme.spacing(layout.card),
    borderRadius: tokens.space.radius,
    backgroundColor: theme.vars.palette.background.paper,
    boxShadow: theme.vars.palette.shadow.container,
    [`& .${SEGMENTED_TRACK_CLASS}`]: segmentedOnSurface(theme),
  },
}))
