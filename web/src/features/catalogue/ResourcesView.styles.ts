import { Button, ButtonBase } from '@mui/material'
import { styled } from '@mui/material/styles'

import { trackHover } from 'src/app/motion'
import { focusRing, layout, px } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'
import { selectableStates } from 'src/components/form/SelectableCard.styles'
import { ListRow, ListRowButton } from 'src/components/ListSurface.styles'
import { Chips } from 'src/components/PillChip.styles'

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

// Mockup .btn.text.sm "Archivované (N)": left-aligned, its chevron turning while the tail is open.
export const ArchivedButton = styled(Button)(({ theme }) => ({
  alignSelf: 'flex-start',
  '& svg': { transition: `transform ${String(tokens.motion.state)}ms ${tokens.motion.ease}` },
  '&[aria-expanded="true"] svg': { transform: 'rotate(180deg)' },
  ...focusRing(theme),
}))

// Mockup .empty with a .cap: the centred note of a card with nothing in it yet.
export const EmptyNote = styled('p')(({ theme }) => ({
  margin: 0,
  padding: theme.spacing(14, 8),
  textAlign: 'center',
  ...theme.typography.caption,
  color: theme.vars.palette.text.secondary,
}))

// Mockup .list .item holding a toggle: the row's text and price open the dialog, the switch beside them applies.
export const ToggleRow = styled(ListRow)(({ theme }) => ({ padding: theme.spacing(0, 2, 0, 0), gap: 0 }))

export const RowButton = styled(ButtonBase)(({ theme }) => ({
  flex: 1,
  minWidth: 0,
  minHeight: space.listItemHeight,
  justifyContent: 'flex-start',
  gap: theme.spacing(6),
  padding: theme.spacing(7, layout.card),
  textAlign: 'left',
  ...trackHover('background-color'),
  '&:hover': { backgroundColor: theme.vars.palette.accentTint },
  '& > svg': { flexShrink: 0 },
  '&.Mui-focusVisible': {
    outline: `${px(space.focusRing)} solid ${theme.vars.palette.accentInk}`,
    outlineOffset: px(-space.focusRing * 2),
  },
}))

// Mockup .lbl.tnum: a price in the row, in tabular figures; muted on an archived row.
export const Price = styled('span', { shouldForwardProp: (prop) => prop !== 'muted' })<{ muted?: boolean }>(
  ({ theme, muted = false }) => ({
    ...theme.typography.subtitle1,
    fontVariantNumeric: 'tabular-nums',
    whiteSpace: 'nowrap',
    color: muted ? theme.vars.palette.text.secondary : theme.vars.palette.text.primary,
  }),
)

export const Badges = styled('span')(({ theme }) => ({
  display: 'inline-flex',
  flexWrap: 'wrap',
  gap: theme.spacing(3),
}))

// The offered lengths wrap onto a second line when a 15-minute slot gives many.
export const LengthChips = styled(Chips)({ flexWrap: 'wrap' })

// Mockup .row.wrap: "Výchozí zobrazení" with the segment at its end, wrapping under it when narrow.
export const DefaultModeRow = styled('div')(({ theme }) => ({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
  '& > span:first-of-type': { flex: 1 },
}))

// Mockup .list .item.tap: the leading icon in the text colour, the chevron muted; an archived row is muted whole.
export const ItemButton = styled(ListRowButton, { shouldForwardProp: (prop) => prop !== 'archived' })<{
  archived?: boolean
}>(({ theme, archived = false }) => ({
  '& > svg:first-of-type': { color: archived ? theme.vars.palette.text.secondary : theme.vars.palette.text.primary },
  ...(archived && { '& .MuiTypography-subtitle1': { color: theme.vars.palette.text.secondary } }),
}))

// Mockup .stack (gap 6 px): the two season days and the note under them.
export const SeasonFields = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(3),
}))

// Mockup .card .empty: the muted court icon over "Zatím tu není žádný sport.", centred.
export const EmptyCatalogue = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
  padding: theme.spacing(14, 8),
  textAlign: 'center',
  '& > svg': { color: theme.vars.palette.text.secondary },
}))
