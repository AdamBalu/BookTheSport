import { ButtonBase, Divider } from '@mui/material'
import { styled } from '@mui/material/styles'

import { trackHover } from 'src/app/motion'
import { focusRing, layout, px } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'
import { Button } from 'src/components/Button'
import { DataTable } from 'src/components/DataTable.styles'
import { Chips } from 'src/components/PillChip.styles'
import { PopoverBody } from 'src/components/select/AppSelect.styles'
import { visuallyHidden } from 'src/components/visuallyHidden'

const { priceLists } = mockupTokens

// Mockup .cols: the editor, then the 360 px preview column; stacked below md.
export const Cols = styled('div')(({ theme }) => ({
  display: 'grid',
  gridTemplateColumns: `minmax(0, 1fr) ${px(priceLists.previewColumn)}`,
  gap: theme.spacing(layout.section),
  alignItems: 'start',
  [theme.breakpoints.down('md')]: { gridTemplateColumns: 'minmax(0, 1fr)' },
}))

// Mockup .row.wrap: the list dropdown, its badge, "Uložit koncept"; "Nový ceník" and ⋯ at the end.
export const ListBarRow = styled('div')(({ theme }) => ({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
  '& > .grow': { flex: 1 },
}))

// Mockup .stack: the grid with its actions row under it.
export const GridColumn = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.gap),
  minWidth: 0,
}))

// Mockup .row.wrap under the grid: the two add buttons, then the caption at the end.
export const GridActions = styled('div')(({ theme }) => ({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
  '& > p': { marginLeft: 'auto' },
}))

// Mockup .table with th.num and the 150 px "Dny a čas" column; read-only cells end-aligned in tabular figures.
export const PriceTable = styled(DataTable)(({ theme }) => ({
  '& thead th:first-of-type': { width: priceLists.dayColumn },
  // The row's day set and band head its row (th scope="row") but read as a body cell.
  '& tbody th': {
    padding: theme.spacing(6, 7),
    fontSize: 'inherit',
    fontWeight: 'inherit',
    color: 'inherit',
    verticalAlign: 'middle',
  },
  '& tr:last-of-type th': { borderBottom: 'none' },
  '& th.num, & td.num': { textAlign: 'right', fontVariantNumeric: 'tabular-nums' },
  '& td .muted': { color: theme.vars.palette.text.secondary },
  '& td .price': { fontWeight: tokens.type.label.weight },
  // The frame scrolls, so on a phone a price keeps its whole width instead of being squeezed under its group's name.
  '& td .MuiInputBase-root': { minWidth: mockupTokens.hoursEditor.cellMinWidth },
}))

// Mockup .row between: a card's title and its text action.
export const CardTitleRow = styled('div')(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: theme.spacing(layout.gap),
}))

// Mockup .row with .lbl.grow: a header line's label, then its control (or, read-only, its muted value) at the end.
export const ValueRow = styled('div')(({ theme }) => ({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
  '& > :first-of-type': { flex: 1 },
}))

// G6 archived: a header field's value as text, as tall as the input it replaces (mockup .lbl.tnum, min-height 52 px).
export const ValueText = styled('p')(({ theme }) => ({
  margin: 0,
  minHeight: tokens.space.buttonHeight,
  display: 'flex',
  alignItems: 'center',
  ...theme.typography.subtitle1,
  fontVariantNumeric: 'tabular-nums',
}))

// Mockup .stack (gap 6 px): a field group with its caption ("Platí pro kurty", "Dříve: …").
export const FieldStack = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(3),
  minWidth: 0,
}))

// Mockup .pop: as wide as G1 draws it; the tail's chevron turns while it is open.
export const ListPopover = styled(PopoverBody)({ width: mockupTokens.priceLists.listMenuWidth, maxWidth: '100%' })
export const TailButton = styled(Button)(({ theme }) => ({
  alignSelf: 'flex-start',
  '& svg': { transition: `transform ${String(tokens.motion.state)}ms ${tokens.motion.ease}` },
  '&[aria-expanded="true"] svg': { transform: 'rotate(180deg)' },
  ...focusRing(theme),
}))
export const TailRule = styled(Divider)(({ theme }) => ({ margin: theme.spacing(2, layout.gap - 1) }))

// The row label of the grid (G4: a tap edits the band): the day set over the band, at least a touch target tall.
export const RowLabel = styled(ButtonBase)(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'flex-start',
  justifyContent: 'center',
  minHeight: tokens.space.minTarget,
  // The hover fill reaches past the text, which stays in line with the column's header.
  width: `calc(100% + ${theme.spacing(4)})`,
  marginLeft: theme.spacing(-4),
  paddingInline: theme.spacing(4),
  textAlign: 'left',
  borderRadius: mockupTokens.space.optionRadius,
  ...trackHover('background-color'),
  '&:hover': { backgroundColor: theme.vars.palette.accentTint },
  ...focusRing(theme),
}))

// Mockup .ad-colbtn: a group's name in its column header. The fill and chevron stay hidden until hover or focus on a
// pointer screen, a touch screen always shows the chevron; the negative margins keep the header row's height and the
// name in line with the column.
export const ColumnFillTrigger = styled(ButtonBase)(({ theme }) => ({
  gap: theme.spacing(1),
  minHeight: tokens.space.minTarget,
  marginBlock: theme.spacing(-6),
  marginInline: theme.spacing(-4),
  paddingInline: theme.spacing(4),
  font: 'inherit',
  borderRadius: mockupTokens.space.optionRadius,
  ...trackHover('background-color'),
  '&:hover, &[aria-expanded="true"]': { backgroundColor: theme.vars.palette.accentTint },
  ...focusRing(theme),
  '& svg': { width: mockupTokens.space.checkIcon, height: mockupTokens.space.checkIcon },
  '@media (hover: hover)': {
    '& svg': { opacity: 0 },
    '&:hover svg, &:focus-visible svg, &[aria-expanded="true"] svg': { opacity: 1 },
  },
}))

// G-PF: the "Vyplnit sloupec" popover's percent, its one-line note and the action.
export const ColumnFillFields = styled('form')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.gap),
  '.MuiPopover-paper &': { width: priceLists.columnFillWidth },
}))

// Mockup .chips[data-multi]: the eight day chips wrap on a narrow dialog.
export const DayChips = styled(Chips)({ flexWrap: 'wrap' })

// Mockup .item > .grow: a surcharge's title over its caption.
export const SurchargeText = styled('span')({ display: 'flex', flexDirection: 'column', flex: 1, minWidth: 0 })

// G7: the Termín popover's fields (mockup .stack, padding 10 px); the popover is as wide as the field.
export const SlotFields = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.gap),
  maxWidth: '100%',
}))

// Mockup .stack (gap 4 px): "Zákazník zaplatí", the figure and its caption.
export const PreviewResult = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(2),
  '& .muted': { color: theme.vars.palette.text.secondary },
}))

// Mockup .row: the search icon in the accent before "Náhled ceny".
export const PreviewTitle = styled('div')(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
  '& > svg': { color: theme.vars.palette.accentInk },
}))

// The lock note's text with its action under it.
export const LockNoteText = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'flex-start',
  gap: theme.spacing(2),
}))

// The preview's settled result for screen readers (the animated figure is hidden from them).
export const LiveText = styled('span')(visuallyHidden)
