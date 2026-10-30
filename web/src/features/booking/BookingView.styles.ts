import { Card } from '@mui/material'
import { styled } from '@mui/material/styles'

import { layout, px } from 'src/app/theme'
import { mockupTokens } from 'src/app/tokens'
import { SignInButton } from 'src/auth/SignInButton'
import { SEGMENTED_TRACK_CLASS } from 'src/components/SegmentedControl.styles'

const { booking } = mockupTokens

export const BarSignIn = styled(SignInButton)({ marginLeft: 'auto' })

// Phone: one column. Desktop (mockup .cd-body): the picker, and the summary card on the right when there is one.
export const Page = styled('div', { shouldForwardProp: (prop) => prop !== 'withSide' && prop !== 'sideWidth' })<{
  withSide: boolean
  sideWidth?: number
}>(({ theme, withSide, sideWidth = booking.sideColumn }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.section),
  minWidth: 0,
  [theme.breakpoints.up('md')]: withSide
    ? { display: 'grid', gridTemplateColumns: `minmax(0, 1fr) ${px(sideWidth)}`, alignItems: 'start' }
    : {},
}))

// A fieldset, so a hold on its way disables every control of the picker at once (review MEDIUM 1).
export const Column = styled('fieldset')(({ theme }) => ({
  margin: 0,
  padding: 0,
  border: 'none',
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.section),
  minWidth: 0,
}))

// Mockup .stack-s: the title, the date chips and the controls sit a gap apart.
export const Controls = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.gap),
  minWidth: 0,
}))

// Mockup .row.between.wrap: the activity name and its dropdown; the chips and the mode toggle.
export const Between = styled('div')(({ theme }) => ({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: theme.spacing(layout.gap),
  minWidth: 0,
}))

// The mode toggle fills the phone's width (mockup .seg.full) and hugs its labels on the desktop.
export const ToggleBox = styled('div')(({ theme }) => ({
  flex: '1 1 100%',
  [theme.breakpoints.up('md')]: { flex: '0 0 auto', [`& .${SEGMENTED_TRACK_CLASS}`]: { display: 'inline-flex' } },
}))

// "Délka hry" over its full-width lengths on the phone, beside them on the desktop.
export const LengthBox = styled('div')(({ theme }) => ({
  flex: '1 1 100%',
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.gap),
  [theme.breakpoints.up('md')]: { flex: '0 0 auto', flexDirection: 'row', alignItems: 'center' },
}))

export const SideColumn = styled('aside')(({ theme }) => ({
  display: 'none',
  [theme.breakpoints.up('md')]: {
    display: 'flex',
    flexDirection: 'column',
    position: 'sticky',
    top: theme.spacing(layout.section),
  },
}))

// Mockup .card.stack with 20 px padding: the timeline, the sold-out and closed cards.
export const PanelCard = styled(Card)(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.gap),
  padding: theme.spacing(layout.section),
  minWidth: 0,
})) as typeof Card
