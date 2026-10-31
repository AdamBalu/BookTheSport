import { styled } from '@mui/material/styles'

import { layout, px } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'
import { CellInput } from 'src/components/CellInput'

const { company, space } = mockupTokens

// Mockup .stack-s: one column of the page's cards.
export const CardColumn = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.section),
  minWidth: 0,
}))

// Mockup .py-lab: a stacked field's label, with its status at the end of the line.
export const LabelLine = styled('div')(({ theme }) => ({
  position: 'relative',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: theme.spacing(layout.gap / 2),
  minHeight: company.labelLine,
}))

// Mockup .row.between: a title with its caption, and the control at the end.
export const TitleSwitchRow = styled('div')(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: theme.spacing(layout.gap),
}))

// Mockup .row: an icon, the card's title and its badge.
export const GatewayHead = styled('div')(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
  '& > h2': { flex: 1, minWidth: 0 },
  '& > svg': { flexShrink: 0 },
}))

// Mockup .muted: body text in the secondary colour.
export const Muted = styled('span')(({ theme }) => ({ color: theme.vars.palette.text.secondary }))

// Mockup .py-ro: a read-only row; hairlines between rows, none on the block's edges.
export const ReadRow = styled('div')(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: theme.spacing(layout.gap),
  minHeight: tokens.space.minTarget,
  '& + &': { boxShadow: `0 -${px(space.hairline)} 0 ${theme.vars.palette.divider}` },
}))

// Mockup .py-mode: the mode's row. On a phone the action takes the width under the text, with its status inside it.
export const ModeRow = styled(ReadRow)(({ theme }) => ({
  [theme.breakpoints.down('sm')]: {
    flexWrap: 'wrap',
    padding: theme.spacing(3, 0),
    '& > :first-of-type': { flexBasis: '100%' },
    '& > :last-child': { flex: '1 0 100%' },
    '& button:not([tabindex="-1"])': { width: '100%' },
    '& [data-state]': { left: 0, right: 'auto', marginRight: 0 },
  },
}))

// Mockup .row with .grow: "Změnit klíče" at the start, "Odpojit" at the end.
export const GatewayActions = styled('div')(({ theme }) => ({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: theme.spacing(layout.gap),
}))

// Mockup .py-setup: a value to copy into the portal, wrapping where it must.
export const SetupRow = styled('div')(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
  minHeight: company.setupRow,
  '& + &': { boxShadow: `0 -${px(space.hairline)} 0 ${theme.vars.palette.divider}` },
  '& > div': { flex: 1, minWidth: 0 },
}))

export const SetupValue = styled('p')(({ theme }) => ({
  ...theme.typography.subtitle1,
  margin: 0,
  fontVariantNumeric: 'tabular-nums',
  overflowWrap: 'anywhere',
}))

// Mockup .py-rg: the series' label, its pattern and its next number; the label takes its own line on a phone, where the
// pattern's cell starts at the card's padding, so its status sits inside it, as the number's does.
export const SeriesRow = styled('div')(({ theme }) => ({
  display: 'grid',
  gridTemplateColumns: `minmax(0, 1fr) ${px(company.patternColumn)} ${px(company.numberColumn)}`,
  gap: theme.spacing(layout.gap),
  alignItems: 'center',
  [theme.breakpoints.down('sm')]: {
    gridTemplateColumns: `minmax(0, 1fr) ${px(company.numberColumn)}`,
    '& > :first-of-type': { gridColumn: '1 / -1' },
    '& [data-state]': { left: 0, right: 'auto', marginRight: 0 },
  },
}))

// The mockup's .py-rg .ad-cell: the columns set the width, at every breakpoint.
export const SeriesCell = styled(CellInput)(({ theme }) => ({
  [theme.breakpoints.up('sm')]: { minWidth: 0 },
  [theme.breakpoints.up('xl')]: { maxWidth: 'none' },
}))
