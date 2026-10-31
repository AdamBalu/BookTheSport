import { Link } from 'react-router'
import { InputBase, Typography } from '@mui/material'
import { styled } from '@mui/material/styles'

import { layout } from 'src/app/theme'
import { mockupTokens } from 'src/app/tokens'
import { DataTable, RowLink, tapRows } from 'src/components/DataTable.styles'
import { ListSurface } from 'src/components/ListSurface.styles'
import { PaperButton } from 'src/components/PaperButton'

const { auditLog, space } = mockupTokens

// Mockup .btn.secondary.sm; on a phone .btn.block under the title.
export const DownloadButton = styled(PaperButton)(({ theme }) => ({
  [theme.breakpoints.down('sm')]: { flexBasis: '100%', minHeight: space.controlHeight },
}))

export const FilterStack = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.gap),
}))

// Mockup .row.wrap: the two dates, "Personál" and the customer that takes the rest; on a phone .grid2 for the dates.
export const FieldRow = styled('div')(({ theme }) => ({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'flex-start',
  gap: theme.spacing(layout.gap),
  [theme.breakpoints.down('sm')]: { display: 'grid', gridTemplateColumns: '1fr 1fr' },
}))

export const DateBox = styled('div')(({ theme }) => ({
  width: auditLog.dateField,
  [theme.breakpoints.down('sm')]: { width: 'auto', minWidth: 0 },
}))

export const StaffBox = styled('div')(({ theme }) => ({
  width: auditLog.staffField,
  [theme.breakpoints.down('sm')]: { width: 'auto', gridColumn: '1 / -1' },
}))

export const CustomerBox = styled('div')(({ theme }) => ({
  flex: 1,
  minWidth: auditLog.customerMinWidth,
  [theme.breakpoints.down('sm')]: { minWidth: 0, gridColumn: '1 / -1' },
}))

// Mockup .row.wrap.between: the categories and "Zrušit filtry".
export const ChipRow = styled('div')(({ theme }) => ({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: theme.spacing(layout.gap),
  '& > :first-of-type': { flexWrap: 'wrap' },
}))

// The picked customer in the field's place (G-A1 "Active filters"), the clear button at its end.
export const PickedInput = styled(InputBase)(({ theme }) => ({
  width: '100%',
  gap: theme.spacing(layout.gap / 2),
  paddingRight: theme.spacing(1),
  '& > svg': { flexShrink: 0, color: theme.vars.palette.text.secondary },
}))

export const LogTable = styled(DataTable)(({ theme }) => ({
  ...tapRows(theme),
  '& td.wrap': { whiteSpace: 'normal' },
  '& td.muted': { whiteSpace: 'normal' },
}))

export const ObjectLink = styled(RowLink)({ font: 'inherit', color: 'inherit' })

// Mockup .row: the action's muted mark and its noun.
export const ActionLine = styled('div')(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  gap: theme.spacing(4),
  '& > svg': { flexShrink: 0, color: theme.vars.palette.text.secondary },
}))

export const Detail = styled(Typography)({ fontVariantNumeric: 'tabular-nums' }) as typeof Typography

export const CardList = styled(ListSurface)({})

const cardRow = {
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'stretch',
  minHeight: space.listItemHeight,
} as const

// Mockup .list .item as a column on a phone: time and who, the action, what changed, the object.
export const CardRow = styled('div')(({ theme }) => ({
  ...cardRow,
  gap: theme.spacing(2),
  padding: theme.spacing(7, layout.card),
}))

export const CardRowLink = styled(Link)(({ theme }) => ({
  ...cardRow,
  gap: theme.spacing(2),
  padding: theme.spacing(7, layout.card),
  color: theme.vars.palette.text.primary,
  textDecoration: 'none',
  '&:hover': { backgroundColor: theme.vars.palette.accentTint },
  '&:focus-visible': { outlineOffset: -space.focusRing * 2 },
}))

export const CardHead = styled('div')(({ theme }) => ({
  display: 'flex',
  justifyContent: 'space-between',
  gap: theme.spacing(layout.gap),
  '& > :last-child': { textAlign: 'right' },
}))
