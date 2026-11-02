import { Link } from 'react-router'
import { Card } from '@mui/material'
import { styled } from '@mui/material/styles'

import { pressable } from 'src/app/motion'
import { focusRing, layout, px } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'
import { StaggerGroup } from 'src/components/motion/StaggerGroup'
import { SEGMENTED_TRACK_CLASS } from 'src/components/SegmentedControl.styles'

const { space } = mockupTokens

// Phone: the app bar title over the full-width toggle (mockup .seg.full); desktop: the toggle beside the title.
export const Header = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.section),
  '& > h1': { display: 'flex', alignItems: 'center', minHeight: space.appBarHeight },
  [theme.breakpoints.up('md')]: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing(layout.gap),
    [`& .${SEGMENTED_TRACK_CLASS}`]: { flex: '0 0 auto' },
  },
}))

// Mockup .stack on the phone, .grid2 with the section row gap on the desktop; the cards rise in on load (data-enter).
export const Cards = styled(StaggerGroup)(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.gap),
  [theme.breakpoints.up('md')]: {
    display: 'grid',
    gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
    gap: theme.spacing(layout.section, layout.gap),
  },
}))

// Mockup .card.tap.row: the whole card opens the booking.
export const CardLink = styled(Card)(({ theme }) => ({
  display: 'flex',
  alignItems: 'flex-start',
  gap: theme.spacing(layout.gap),
  color: theme.vars.palette.text.primary,
  textDecoration: 'none',
  '&:hover': { backgroundColor: theme.vars.palette.accentTint },
  ...pressable(),
  ...focusRing(theme),
  '& > svg': { flexShrink: 0, marginTop: theme.spacing(2), color: theme.vars.palette.text.secondary },
})) as typeof Card

// Mockup .card.stack: a card with its own button, where only the upper part opens the booking. On the desktop the
// button takes the free right side under the chevron at its own width, so the card is as tall as one without it; the
// text keeps its own column, so it wraps instead of running under the button.
export const PayCard = styled(Card)(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.gap),
  [theme.breakpoints.up('md')]: {
    display: 'grid',
    gridTemplateColumns: 'minmax(0, 1fr) auto',
    gridTemplateRows: 'auto auto',
    alignContent: 'start',
    rowGap: 0,
    '& > button': { gridColumn: 2, gridRow: 2, alignSelf: 'end', width: 'auto' },
  },
}))

export const PayCardLink = styled(Link)(({ theme }) => ({
  display: 'flex',
  alignItems: 'flex-start',
  gap: theme.spacing(layout.gap),
  minHeight: px(tokens.space.minTarget),
  color: theme.vars.palette.text.primary,
  textDecoration: 'none',
  ...focusRing(theme),
  '& > svg': { flexShrink: 0, marginTop: theme.spacing(2), color: theme.vars.palette.text.secondary },
  [theme.breakpoints.up('md')]: {
    display: 'grid',
    gridColumn: '1 / -1',
    gridRow: '1 / -1',
    gridTemplateColumns: 'subgrid',
    gridTemplateRows: 'subgrid',
    '& > div': { gridColumn: 1, gridRow: '1 / -1' },
    '& > svg': { gridColumn: 2, gridRow: 1, justifySelf: 'end' },
  },
}))

export const CardText = styled('div')(({ theme }) => ({
  flex: 1,
  minWidth: 0,
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(2),
  overflowWrap: 'anywhere',
  '& .tnum': { fontVariantNumeric: 'tabular-nums' },
}))

// A court of an order whose courts differ: its time and name, its own state at the end.
export const CourtRows = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(2),
}))

export const CourtRow = styled('div')(({ theme }) => ({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: theme.spacing(2, 3),
}))

export const Badges = styled('span')(({ theme }) => ({ display: 'flex', flexWrap: 'wrap', gap: theme.spacing(3) }))

// Mockup .btn.text.block on the phone, centred on the desktop.
export const MoreRow = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  [theme.breakpoints.up('md')]: { alignItems: 'center' },
}))
