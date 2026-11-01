import { Card, IconButton, Typography } from '@mui/material'
import { styled } from '@mui/material/styles'

import { layout, px } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'
import { SignInButton } from 'src/auth/SignInButton'
import { FLOAT_ROOM } from 'src/components/floatingRoom'
import { SEGMENTED_TRACK_CLASS } from 'src/components/SegmentedControl.styles'

export const BarSignIn = styled(SignInButton)({ marginLeft: 'auto' })

export const Page = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.section),
  minWidth: 0,
}))

// A fieldset, so a hold on its way disables every control of the picker at once (review MEDIUM 1). Its content can scroll
// clear of the court map's window.
export const Column = styled('fieldset')(({ theme }) => ({
  margin: 0,
  padding: `0 0 var(${FLOAT_ROOM}, 0px)`,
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

// Mockup h1.bk-sport: the heading holds the sport's dropdown, which truncates a long name.
export const SportHeading = styled(Typography)({
  display: 'flex',
  minWidth: 0,
})

// The title with the help at its far end. `spaced`, added to the Controls gap: the sport's dropdown stands as far from
// the days as the days from the calendar.
export const TitleRow = styled('div', { shouldForwardProp: (prop) => prop !== 'spaced' })<{ spaced: boolean }>(
  ({ theme, spaced }) => ({
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing(layout.gap),
    minWidth: 0,
    marginBottom: spaced ? theme.spacing(layout.section - layout.gap) : 0,
  }),
)

// Quiet, and its negative margins keep a one-sport title row exactly as tall as the heading alone.
export const HelpButton = styled(IconButton)(({ theme }) => ({
  flexShrink: 0,
  marginBlock: px(-tokens.space.minTarget / 2),
  color: theme.vars.palette.text.secondary,
}))

export const HelpLines = styled('ul')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(3),
  maxWidth: px(mockupTokens.booking.helpWidth),
  margin: 0,
  padding: 0,
  listStyle: 'none',
  ...theme.typography.body1,
}))

// Mockup .row.between.wrap: the chips and the mode toggle.
export const Between = styled('div')(({ theme }) => ({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: theme.spacing(layout.gap),
  minWidth: 0,
}))

// Mockup .cm-row: the mode toggle and "Mapa kurtů", one row on the phone that wraps when both do not fit.
export const ModeRow = styled('div')(({ theme }) => ({
  flex: '1 1 100%',
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
  minWidth: 0,
  [theme.breakpoints.up('md')]: { flex: '0 0 auto' },
}))

// The mode toggle takes the phone's room left by the map button (mockup .seg.full) and hugs its labels on the desktop,
// after the button.
export const ToggleBox = styled('div')(({ theme }) => ({
  flex: `1 1 ${px(mockupTokens.courtMap.toggleMin)}`,
  minWidth: 0,
  '& .MuiButtonBase-root': { paddingInline: theme.spacing(2) },
  [theme.breakpoints.up('md')]: {
    flex: '0 0 auto',
    order: 1,
    '& .MuiButtonBase-root': { paddingInline: theme.spacing(8) },
    [`& .${SEGMENTED_TRACK_CLASS}`]: { display: 'inline-flex' },
  },
}))

// "Délka hry" over its full-width lengths on the phone, beside them on the desktop.
export const LengthBox = styled('div')(({ theme }) => ({
  flex: '1 1 100%',
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.gap),
  [theme.breakpoints.up('md')]: { flex: '0 0 auto', flexDirection: 'row', alignItems: 'center' },
}))

// Mockup .card.stack with 20 px padding: the timeline, the sold-out and closed cards.
export const PanelCard = styled(Card)(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.gap),
  padding: theme.spacing(layout.section),
  minWidth: 0,
})) as typeof Card

// A skeleton's room before it may show (motion.loaderDelay): the page keeps its size, and a quick answer never flashes.
export const Reserved = styled('div', { shouldForwardProp: (prop) => prop !== 'shown' })<{ shown: boolean }>(
  ({ shown }) => ({ minWidth: 0, visibility: shown ? 'visible' : 'hidden' }),
)
