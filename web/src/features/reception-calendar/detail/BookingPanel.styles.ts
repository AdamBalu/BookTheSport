import { Link } from 'react-router'
import { Drawer } from '@mui/material'
import { styled } from '@mui/material/styles'

import { pressable } from 'src/app/motion'
import { focusRing, layout, px } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'

const { receptionCalendar: cal, space } = mockupTokens

// Mockup .cols: the grid and, on a wide screen, the 360 px panel beside it; without a panel the grid fills the row.
export const GridAndPanel = styled('div')(({ theme }) => ({
  display: 'grid',
  gridTemplateColumns: 'minmax(0, 1fr)',
  gap: theme.spacing(layout.section),
  alignItems: 'start',
  [`@media (min-width: ${px(cal.panelWide)})`]: {
    '&:has(> aside)': { gridTemplateColumns: `minmax(0, 1fr) ${px(cal.panelWidth)}` },
  },
}))

// Mockup .card.stack-s of G-R19.
export const PanelCard = styled('aside')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.card),
  minWidth: 0,
  padding: theme.spacing(layout.card),
  borderRadius: tokens.space.radius,
  backgroundColor: theme.vars.palette.background.paper,
  boxShadow: theme.vars.palette.shadow.card,
  '& p': { margin: 0 },
}))

export const PanelDrawer = styled(Drawer)(({ theme }) => ({
  '& .MuiDrawer-paper': {
    width: cal.panelWidth,
    maxWidth: '100%',
    padding: theme.spacing(layout.card),
    backgroundColor: theme.vars.palette.background.default,
  },
}))

export const PanelTitle = styled('div')(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
  '& > h2': { flex: 1, minWidth: 0 },
}))

// Mockup .card.flat.row.tap: the customer on the canvas, the accent tint under the pointer.
export const CustomerLink = styled(Link)(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
  minHeight: tokens.space.minTarget,
  padding: theme.spacing(layout.card),
  borderRadius: tokens.space.radius,
  backgroundColor: theme.vars.palette.background.default,
  color: theme.vars.palette.text.primary,
  textDecoration: 'none',
  ...pressable(),
  '&:hover': { backgroundColor: theme.vars.palette.accentTint },
  ...focusRing(theme),
  '& > .grow': { flex: 1, minWidth: 0 },
  '& > svg': { color: theme.vars.palette.text.secondary },
}))

// Mockup .stack: blocks of the panel, 12 px within.
export const Block = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.gap),
  '& .grow': { flex: 1, minWidth: 0 },
}))

// A list action's label over its caption.
export const ActionText = styled('span')({ display: 'flex', flexDirection: 'column', flex: 1, minWidth: 0 })

// Mockup .stack gap 6.
export const Tight = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(3),
}))

export const IconLine = styled('div')(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
  '& > svg': { flexShrink: 0, color: theme.vars.palette.text.secondary },
  '& .tnum': { fontVariantNumeric: 'tabular-nums' },
}))

// Under the court line's text; a name is a 44 px target on a touch screen (NFR-5).
export const SiblingLine = styled('div')(({ theme }) => ({
  paddingLeft: `calc(${px(space.icon)} + ${theme.spacing(layout.gap)})`,
  '& a': {
    color: 'inherit',
    borderRadius: tokens.space.radius,
    ...focusRing(theme),
    '&:hover': { color: theme.vars.palette.text.primary },
    '@media (pointer: coarse)': {
      display: 'inline-flex',
      alignItems: 'center',
      minHeight: tokens.space.minTarget,
    },
  },
}))

export const MoneyLine = styled('div')(({ theme }) => ({
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'baseline',
  gap: theme.spacing(layout.gap),
  '& > .muted': { color: theme.vars.palette.text.secondary },
  '& .tnum': { fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' },
}))

export const Rule = styled('hr')(({ theme }) => ({
  width: '100%',
  margin: 0,
  border: 0,
  borderTop: `${px(space.hairline)} solid ${theme.vars.palette.divider}`,
}))

// Mockup .row of a history entry: the icon at the top, the text and who with when.
export const HistoryRow = styled('li')(({ theme }) => ({
  display: 'flex',
  alignItems: 'flex-start',
  gap: theme.spacing(layout.gap),
  '& > svg': { flexShrink: 0, color: theme.vars.palette.text.secondary },
  '& > div': { flex: 1, minWidth: 0 },
}))

export const HistoryList = styled('ul')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.gap),
  margin: 0,
  padding: 0,
  listStyle: 'none',
}))

// The strike box of the fee dialogs (mockup .card.flat.stack gap 2).
export const StrikeCard = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(1),
  padding: theme.spacing(layout.card),
  borderRadius: tokens.space.radius,
  backgroundColor: theme.vars.palette.background.default,
  '& p': { margin: 0 },
}))

export const WaiveRow = styled('div')(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
  '& > div': { flex: 1, minWidth: 0 },
  '& p': { margin: 0 },
}))
