import { Typography } from '@mui/material'
import { styled } from '@mui/material/styles'

import { layout } from 'src/app/theme'
import { DataTable } from 'src/components/DataTable.styles'

export const ReportColumn = styled('section')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.gap),
  minWidth: 0,
}))

// Mockup .row.wrap: the section's title, the month and the download.
export const ReportBar = styled('div')(({ theme }) => ({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
}))

// On a phone the title takes its own line above the month and the download.
export const ReportTitle = styled(Typography)(({ theme }) => ({
  flex: 1,
  minWidth: 0,
  [theme.breakpoints.down('sm')]: { flexBasis: '100%' },
})) as typeof Typography

// Mockup .table with .num figures at the end; .ben-sub: an activity under its provider, muted and indented.
export const ReportDataTable = styled(DataTable)(({ theme }) => ({
  '& .num': { textAlign: 'right', fontVariantNumeric: 'tabular-nums' },
  '& .sub td': { color: theme.vars.palette.text.secondary },
  '& .sub td:first-of-type': { paddingLeft: theme.spacing(15) },
}))

export const NameLine = styled('span')(({ theme }) => ({
  display: 'inline-flex',
  alignItems: 'center',
  gap: theme.spacing(3),
}))
