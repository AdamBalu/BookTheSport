import { Card } from '@mui/material'
import { styled } from '@mui/material/styles'

import { layout, px } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'

const { space } = mockupTokens
// Long e-mails wrap inside the name column; below this width the table scrolls in its frame instead.
const NAME_COLUMN_MIN_WIDTH = 240

export const Header = styled('div')(({ theme }) => ({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
}))

export const TitleBlock = styled('div')({ flex: 1, minWidth: 0 })

// Mockup .table: one paper surface; on narrow screens it scrolls inside its own frame, never the page.
export const TableFrame = styled('div')(({ theme }) => ({
  overflowX: 'auto',
  borderRadius: tokens.space.radius,
  backgroundColor: theme.vars.palette.background.paper,
  boxShadow: theme.vars.palette.shadow.card,
}))

export const Table = styled('table')(({ theme }) => ({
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
  '& td:first-of-type': { minWidth: NAME_COLUMN_MIN_WIDTH, whiteSpace: 'normal', overflowWrap: 'break-word' },
  '& tr:last-of-type td': { borderBottom: 'none' },
  '& td.tnum': { fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' },
  '& td.muted': { color: theme.vars.palette.text.secondary, whiteSpace: 'nowrap' },
  // Deactivated members stay listed, muted (design §8); their action menu keeps full contrast.
  '& tr.deactivated td:not(:last-of-type)': { opacity: space.disabledOpacity },
}))

export const Person = styled('div')(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
  minWidth: 0,
}))

export const Badges = styled('div')(({ theme }) => ({ display: 'flex', gap: theme.spacing(3) }))

export const RoleCard = styled(Card)(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.gap),
  '& > div': { display: 'flex', alignItems: 'center', gap: theme.spacing(layout.gap) },
}))
