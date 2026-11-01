import { ButtonBase, Drawer, Typography } from '@mui/material'
import { styled } from '@mui/material/styles'

import { layout, px } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'
import { DataTable, tapRows } from 'src/components/DataTable.styles'

const { dailyPayments, space } = mockupTokens

// Mockup .row.wrap: the title, the day, and at the end the filter and the export; on a phone the day alone.
export const HeadRow = styled('div')(({ theme }) => ({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
  '& > .grow': { flex: 1 },
}))

export const DayNav = styled('div')(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
}))

// On a phone the filter and the export share a row, under the tabs.
export const ToolRow = styled('div')(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: theme.spacing(layout.gap),
}))

// Mockup .seg: on a phone .seg.full; wider, the paper bar stays whole and the tabs keep their own width.
export const DayTabs = styled('div')(({ theme }) => ({
  [theme.breakpoints.up('sm')]: { '& [role="radio"]': { flex: '0 0 auto', padding: theme.spacing(0, 8) } },
}))

// Mockup .cols: the rows and the 360 px lists; narrower, the lists go under the rows.
export const Columns = styled('div')(({ theme }) => ({
  display: 'grid',
  gridTemplateColumns: 'minmax(0, 1fr)',
  alignItems: 'start',
  gap: theme.spacing(layout.section),
  [theme.breakpoints.up('lg')]: { gridTemplateColumns: `minmax(0, 1fr) ${px(dailyPayments.summaryColumn)}` },
}))

export const ColumnStack = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.section),
  minWidth: 0,
}))

export const Block = styled('section')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.gap),
  minWidth: 0,
}))

export const MoneyTable = styled(DataTable)(({ theme }) => ({
  ...tapRows(theme),
  '& tbody tr:has(button):hover': { backgroundColor: theme.vars.palette.accentTint },
  '& tbody tr:has(button:focus-visible)': {
    outline: `${px(space.focusRing)} solid ${theme.vars.palette.accentInk}`,
    outlineOffset: px(-space.focusRing),
  },
  '& th.num, & td.num': { textAlign: 'right', fontVariantNumeric: 'tabular-nums' },
  '& td.wrap': { whiteSpace: 'normal' },
  '& td.end': { textAlign: 'right' },
}))

// The row's button: the customer's name, stretched over the row.
export const RowOpen = styled(ButtonBase)({
  font: 'inherit',
  color: 'inherit',
  textAlign: 'left',
  outline: 'none',
  '&::after': { content: '""', position: 'absolute', inset: 0 },
})

export const Amount = styled('span', { shouldForwardProp: (prop) => prop !== 'muted' })<{ muted?: boolean }>(
  ({ theme, muted = false }) => ({
    color: muted ? theme.vars.palette.text.secondary : theme.vars.palette.text.primary,
    fontVariantNumeric: 'tabular-nums',
    whiteSpace: 'nowrap',
  }),
)

export const Muted = styled('span')(({ theme }) => ({ color: theme.vars.palette.text.secondary }))

export const MethodLine = styled('span')(({ theme }) => ({
  display: 'inline-flex',
  alignItems: 'center',
  gap: theme.spacing(3),
}))

// Mockup .list .item on a phone: three lines and the amount.
export const ItemLines = styled('span')({ display: 'flex', flexDirection: 'column', flex: 1, minWidth: 0 })

export const CardAmount = styled(Typography)({
  fontVariantNumeric: 'tabular-nums',
  whiteSpace: 'nowrap',
}) as typeof Typography

export const SumRow = styled('div')(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  gap: theme.spacing(6),
  minHeight: space.listItemHeight,
  padding: theme.spacing(4, layout.card),
  '& > svg': { flexShrink: 0, color: theme.vars.palette.text.primary },
}))

export const MutedLine = styled('p')(({ theme }) => ({
  margin: 0,
  color: theme.vars.palette.text.secondary,
}))

// Mockup .py-drawer: the raised surface at the right edge, the two actions at its foot.
export const PaymentPanel = styled(Drawer)(({ theme }) => ({
  '& .MuiDrawer-paper': {
    width: dailyPayments.drawerWidth,
    maxWidth: '100%',
    gap: theme.spacing(layout.section),
    padding: theme.spacing(layout.section, layout.section + layout.gap / 2),
    borderRadius: `${px(tokens.space.radiusContainer)} 0 0 ${px(tokens.space.radiusContainer)}`,
    backgroundColor: theme.vars.palette.raised,
    backgroundImage: 'none',
    boxShadow: theme.vars.palette.shadow.raised,
  },
}))

export const PanelHead = styled('div')(({ theme }) => ({
  display: 'flex',
  alignItems: 'flex-start',
  justifyContent: 'space-between',
  gap: theme.spacing(layout.gap),
}))

export const Lines = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(3),
}))

export const PanelActions = styled('div')(({ theme }) => ({
  display: 'grid',
  gridAutoColumns: 'minmax(0, 1fr)',
  gridAutoFlow: 'column',
  gap: theme.spacing(layout.gap),
  marginTop: 'auto',
  [theme.breakpoints.down('sm')]: { gridAutoFlow: 'row' },
}))

// Mockup .row on a phone's open item: the buttons under the lines, side by side.
export const ItemActions = styled('div')(({ theme }) => ({
  display: 'flex',
  flex: '1 0 100%',
  gap: theme.spacing(layout.gap),
  '& > *': { flex: 1 },
}))

export const OpenCard = styled('div')(({ theme }) => ({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'flex-start',
  gap: theme.spacing(layout.gap),
  padding: theme.spacing(7, layout.card),
}))

export const TableActions = styled('span')(({ theme }) => ({
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'flex-end',
  gap: theme.spacing(layout.gap),
}))
