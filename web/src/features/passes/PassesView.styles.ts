import { Card, Typography } from '@mui/material'
import { styled } from '@mui/material/styles'

import { layout, px } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'
import { Button } from 'src/components/Button'
import { ListRow } from 'src/components/ListSurface.styles'
import { TapCardLink } from 'src/components/TapCardLink'

const { holdings } = mockupTokens

// Mockup .cd-half: one flat column on the phone, what is held beside what can be bought on the desktop.
export const Columns = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.section),
  minWidth: 0,
  [theme.breakpoints.up('md')]: {
    display: 'grid',
    gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
    alignItems: 'start',
  },
}))

export const Column = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.section),
  minWidth: 0,
}))

// Mockup .stack: a label and what it heads, or the cards under each other.
export const Group = styled('section')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.gap),
  minWidth: 0,
}))

// Mockup .row.between: what a line is and its figure, or a name with its date or badge.
export const BetweenRow = styled('div')(({ theme }) => ({
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'baseline',
  gap: theme.spacing(layout.gap),
  overflowWrap: 'anywhere',
}))

// Mockup .cu-progress.
export const Progress = styled('div')(({ theme }) => ({
  height: holdings.progressHeight,
  borderRadius: holdings.progressRadius,
  backgroundColor: theme.vars.palette.accentTint,
  overflow: 'hidden',
}))

export const ProgressFill = styled('div')(({ theme }) => ({
  height: '100%',
  borderRadius: holdings.progressRadius,
  backgroundColor: theme.vars.palette.primary.main,
}))

// Mockup .card .btn.secondary.sm: the canvas fill inside a card, as tall as a touch asks.
export const RenewButton = styled(Button)(({ theme }) => ({
  alignSelf: 'flex-start',
  backgroundColor: theme.vars.palette.background.default,
  color: theme.vars.palette.text.primary,
  boxShadow: theme.vars.palette.shadow.control,
  minHeight: px(tokens.space.minTarget),
  '&:hover': { backgroundColor: theme.vars.palette.accentTint, boxShadow: theme.vars.palette.shadow.control },
})) as typeof Button

// Mockup .item.pv-hold: a voucher's row, its document line under it.
export const HoldingRow = styled(ListRow)(({ theme }) => ({
  flexWrap: 'wrap',
  gap: theme.spacing(1.5, 6),
  padding: theme.spacing(7, layout.card),
  overflowWrap: 'anywhere',
  '& > svg': { flexShrink: 0, color: theme.vars.palette.text.secondary },
}))

export const RowText = styled('div')({ flex: 1, minWidth: 0 })

export const RowFigure = styled('span')(({ theme }) => ({
  ...theme.typography.subtitle1,
  fontVariantNumeric: 'tabular-nums',
  whiteSpace: 'nowrap',
}))

export const RowDocument = styled('div')({ flex: '1 0 100%', display: 'flex', alignItems: 'center' })

// Mockup .lbl.muted: what has ended.
export const EndedName = styled(Typography)(({ theme }) => ({
  color: theme.vars.palette.text.secondary,
})) as typeof Typography

// Mockup .grid2 > .card.tap.stack: a product on the desktop, its icon over its name.
export const BuyCard = styled(TapCardLink)(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(1),
  minWidth: 0,
  overflowWrap: 'anywhere',
  '& > svg': { color: theme.vars.palette.primary.main },
}))

// The same with nothing to open: sold at the desk (G-V6).
export const DeskCard = styled(Card)(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(1),
  minWidth: 0,
  overflowWrap: 'anywhere',
  '& > svg': { color: theme.vars.palette.text.secondary },
}))

// A row of "Koupit" that opens nothing, with the padding of the rows that open a checkout.
export const DeskRow = styled(ListRow)(({ theme }) => ({
  padding: theme.spacing(7, layout.card),
  '& > svg': { color: theme.vars.palette.text.secondary },
}))
