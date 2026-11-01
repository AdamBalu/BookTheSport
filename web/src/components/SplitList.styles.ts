import { styled } from '@mui/material/styles'

import { layout, px } from 'src/app/theme'
import { mockupTokens } from 'src/app/tokens'
import { selectableStates } from 'src/components/form/SelectableCard.styles'

const { space, catalogue } = mockupTokens

// Mockup .ad-split: the activity list in a 300 px column, the selected activity's cards beside it; stacked below md.
export const Split = styled('div')(({ theme }) => ({
  display: 'grid',
  gridTemplateColumns: `${px(catalogue.listColumnWidth)} minmax(0, 1fr)`,
  gap: theme.spacing(layout.section),
  alignItems: 'start',
  [theme.breakpoints.down('md')]: { gridTemplateColumns: 'minmax(0, 1fr)' },
}))

// Mockup .stack: the list, the "Archivované (N)" button and the archived tail, a gap apart.
export const ListColumn = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.gap),
  minWidth: 0,
}))

// Mockup .list .item.tap.selectable: a radio row that settles into the accent tint with a ring when chosen; an
// archived one is muted (.ti.muted, .lbl.muted).
export const SelectRow = styled('label', { shouldForwardProp: (prop) => prop !== 'archived' })<{ archived?: boolean }>(
  ({ theme, archived = false }) => ({
    position: 'relative',
    display: 'flex',
    alignItems: 'center',
    gap: theme.spacing(6),
    minHeight: space.listItemHeight,
    padding: theme.spacing(7, layout.card),
    ...selectableStates(theme, -space.focusRing * 2),
    '& > svg': { flexShrink: 0, color: archived ? theme.vars.palette.text.secondary : theme.vars.palette.text.primary },
    ...(archived && { '& .MuiTypography-subtitle1': { color: theme.vars.palette.text.secondary } }),
  }),
)

// The name over its caption; each a block, so they read as two phrases.
export const RowText = styled('span')({
  display: 'flex',
  flexDirection: 'column',
  flex: 1,
  minWidth: 0,
  '& > *': { display: 'block' },
})

// Mockup .lbl.tnum: a price in the row, in tabular figures; muted on an archived row.
export const Price = styled('span', { shouldForwardProp: (prop) => prop !== 'muted' })<{ muted?: boolean }>(
  ({ theme, muted = false }) => ({
    ...theme.typography.subtitle1,
    fontVariantNumeric: 'tabular-nums',
    whiteSpace: 'nowrap',
    color: muted ? theme.vars.palette.text.secondary : theme.vars.palette.text.primary,
  }),
)
