import { styled } from '@mui/material/styles'

import { px } from 'src/app/theme'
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
