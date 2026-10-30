import { styled } from '@mui/material/styles'

import { layout } from 'src/app/theme'
import { DataTable } from 'src/components/DataTable.styles'
import { ListRow } from 'src/components/ListSurface.styles'

// Mockup .table with td.num: the member counts right-aligned in tabular figures; the edit button's cell hugs it.
export const Table = styled(DataTable)(({ theme }) => ({
  '& th.num, & td.num': { textAlign: 'right', fontVariantNumeric: 'tabular-nums' },
  '& td.action': { width: 0, padding: theme.spacing(0, 2) },
}))

// The join rule's badge over its caption (D6).
export const JoinRule = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'flex-start',
  gap: theme.spacing(2),
}))

// Mockup .stack: the table, "Archivované (N)", the archived list and its caption, a gap apart (G10).
export const GroupsColumn = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.gap),
}))

// Mockup .list .item of an archived group: the muted icon and name, the caption, the badge and "Obnovit".
export const ArchivedRow = styled(ListRow)(({ theme }) => ({
  '& > svg': { flexShrink: 0, color: theme.vars.palette.text.secondary },
  '& > div': { flex: 1, minWidth: 0 },
  '& .MuiTypography-subtitle1': { color: theme.vars.palette.text.secondary },
}))
