import { Typography } from '@mui/material'
import { styled } from '@mui/material/styles'

import { layout, px } from 'src/app/theme'
import { mockupTokens } from 'src/app/tokens'
import { AdminNote } from 'src/components/AdminNote'
import { DataTable, tapRows } from 'src/components/DataTable.styles'
import { PaperButton } from 'src/components/PaperButton'

const { customersList: list, space } = mockupTokens

// Mockup .btn.secondary.sm; on a phone .btn.block under the title.
export const ExportAction = styled(PaperButton)(({ theme }) => ({
  [theme.breakpoints.down('sm')]: { flexBasis: '100%', minHeight: space.controlHeight },
}))

// Mockup .row.wrap: the retention sentence with its dropdown and count.
export const RetentionRow = styled('div')(({ theme }) => ({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: theme.spacing(4),
}))

// Mockup .row.wrap: the search field (480 px at most) and the group dropdown.
export const FilterRow = styled('div')(({ theme }) => ({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
}))

export const FieldBox = styled('div')({
  flex: `1 1 ${px(list.fieldMaxWidth)}`,
  maxWidth: list.fieldMaxWidth,
  minWidth: 0,
})

// Mockup .table with tr.tap: the whole row opens the card through the name's link, stretched over the row; the
// name column wraps, the rest stays on one line and scrolls in the frame on a narrow screen.
export const Table = styled(DataTable)(({ theme }) => ({
  '& thead th.num, & td.num': { textAlign: 'right', fontVariantNumeric: 'tabular-nums' },
  '& td:first-of-type': { minWidth: list.nameColumn, whiteSpace: 'normal', overflowWrap: 'anywhere' },
  ...tapRows(theme),
  '& td.chevron': { width: 0, color: theme.vars.palette.text.secondary, '& svg': { display: 'block' } },
  '& td .MuiTypography-caption': { color: theme.vars.palette.text.secondary, fontVariantNumeric: 'tabular-nums' },
  '& td > div': { marginTop: 0, flexWrap: 'nowrap' },
}))

// Mockup .item.tap on a phone (G-KC6): the name and its contact, and the credit (.kc-list-amt) at the end.
export const CardLines = styled('span')({ display: 'flex', flexDirection: 'column', flex: 1, minWidth: 0 })

export const CardCredit = styled(Typography)({
  whiteSpace: 'nowrap',
  fontVariantNumeric: 'tabular-nums',
}) as typeof Typography

// Mockup .ad-banner: the icon, the sentence and the two actions; on a phone the actions wrap under the sentence.
export const Banner = styled(AdminNote)({ flexWrap: 'wrap' })

export const BannerText = styled('div')(({ theme }) => ({
  flex: `1 1 ${px(list.nameColumn)}`,
  minWidth: 0,
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(1),
}))
