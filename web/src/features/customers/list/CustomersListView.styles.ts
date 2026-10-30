import { Link } from 'react-router'
import { styled } from '@mui/material/styles'

import { layout, px } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'
import { AdminNote } from 'src/components/AdminNote'
import { DataTable } from 'src/components/DataTable.styles'

const { customersList: list, space } = mockupTokens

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
  '& tbody tr': {
    position: 'relative',
    transition: `background-color ${String(tokens.motion.state)}ms ${tokens.motion.ease}`,
  },
  '& tbody tr:hover': { backgroundColor: theme.vars.palette.accentTint },
  '& tbody tr:has(a:focus-visible)': {
    outline: `${px(space.focusRing)} solid ${theme.vars.palette.accentInk}`,
    outlineOffset: px(-space.focusRing),
  },
  '& td.chevron': { width: 0, color: theme.vars.palette.text.secondary, '& svg': { display: 'block' } },
  '& td .MuiTypography-caption': { color: theme.vars.palette.text.secondary, fontVariantNumeric: 'tabular-nums' },
  '& td > div': { marginTop: 0, flexWrap: 'nowrap' },
}))

export const RowLink = styled(Link)(({ theme }) => ({
  ...theme.typography.subtitle1,
  color: theme.vars.palette.text.primary,
  textDecoration: 'none',
  outline: 'none',
  '&::after': { content: '""', position: 'absolute', inset: 0 },
}))

// Mockup .row under the table: "Zobrazeno 50 z 4 812" and "Načíst další".
export const Pager = styled('div')(({ theme }) => ({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
  '& > p': { flex: 1, fontVariantNumeric: 'tabular-nums' },
}))

// Mockup .ad-banner: the icon, the sentence and the two actions; on a phone the actions wrap under the sentence.
export const Banner = styled(AdminNote)({ flexWrap: 'wrap' })

export const BannerText = styled('div')(({ theme }) => ({
  flex: `1 1 ${px(list.nameColumn)}`,
  minWidth: 0,
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(1),
}))
