import { Link } from 'react-router'
import { Pagination } from '@mui/material'
import { styled, type Theme } from '@mui/material/styles'

import { layout, px } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'

const { space } = mockupTokens

// Mockup .table: one paper surface; on narrow screens it scrolls inside its own frame, never the page.
export const TableFrame = styled('div')(({ theme }) => ({
  overflowX: 'auto',
  borderRadius: tokens.space.radius,
  backgroundColor: theme.vars.palette.background.paper,
  boxShadow: theme.vars.palette.shadow.container,
}))

export const DataTable = styled('table')(({ theme }) => ({
  width: '100%',
  borderCollapse: 'separate',
  borderSpacing: 0,
  fontSize: mockupTokens.type.segment.size,
  '& th': {
    textAlign: 'left',
    padding: theme.spacing(6, 7),
    whiteSpace: 'nowrap',
    fontSize: mockupTokens.type.groupLabel.size,
    fontWeight: mockupTokens.type.groupLabel.weight,
    color: theme.vars.palette.text.secondary,
    borderBottom: `${px(space.hairline)} solid ${theme.vars.palette.divider}`,
  },
  '& td': {
    padding: theme.spacing(6, 7),
    whiteSpace: 'nowrap',
    borderBottom: `${px(space.hairline)} solid ${theme.vars.palette.divider}`,
    verticalAlign: 'middle',
  },
  '& tr:last-of-type td': { borderBottom: 'none' },
  '& td.tnum': { fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' },
  '& td.muted': { color: theme.vars.palette.text.secondary, whiteSpace: 'nowrap' },
}))

// A cell of free text (a reason, a note) that wraps, where the table's other cells stay on one line.
export const WrapCell = styled('td')({ '&&': { whiteSpace: 'normal' } })

// Mockup tr.tap: a row with a link opens it, the link stretched over the row (RowLink).
export const tapRows = (theme: Theme) =>
  ({
    '& tbody tr': {
      position: 'relative',
      transition: `background-color ${String(tokens.motion.state)}ms ${tokens.motion.ease}`,
    },
    '& tbody tr:has(a):hover': { backgroundColor: theme.vars.palette.accentTint },
    '& tbody tr:has(a:focus-visible)': {
      outline: `${px(space.focusRing)} solid ${theme.vars.palette.accentInk}`,
      outlineOffset: px(-space.focusRing),
    },
  }) as const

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

// Mockup .pg with .btn.text.sm: 44 px targets, the current page on the accent tint.
export const PageNumbers = styled(Pagination)(({ theme }) => ({
  '& ul': { flexWrap: 'nowrap', gap: theme.spacing(1) },
  '& .MuiPaginationItem-root': {
    ...theme.typography.body2,
    minWidth: space.controlHeight,
    height: space.controlHeight,
    margin: 0,
    padding: 0,
    borderRadius: space.controlRadius,
    color: theme.vars.palette.primary.main,
    fontVariantNumeric: 'tabular-nums',
    '&:hover': { backgroundColor: theme.vars.palette.accentTint },
  },
  '& .MuiPaginationItem-ellipsis': {
    color: theme.vars.palette.text.secondary,
    lineHeight: px(space.controlHeight),
    height: space.controlHeight,
  },
  '& .MuiPaginationItem-root.Mui-selected': {
    backgroundColor: theme.vars.palette.accentTint,
    '&:hover': { backgroundColor: theme.vars.palette.accentTint },
  },
  '& .MuiPaginationItem-root.Mui-disabled': { color: theme.vars.palette.text.secondary },
}))

// The table or cards with the pager under them, the page's gap between them; a page move lands here.
export const ResultStack = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.section),
  minWidth: 0,
  scrollMarginTop: theme.spacing(layout.section),
}))
