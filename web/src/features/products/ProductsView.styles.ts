import { InputBase } from '@mui/material'
import { styled } from '@mui/material/styles'

import { layout } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'
import { Button } from 'src/components/Button'
import { Grid2 } from 'src/components/Grid2'
import { PaperButton } from 'src/components/PaperButton'

const { products } = mockupTokens

// Mockup .row.between: the editor's name with its badge or copy button.
export const EditorTitle = styled('div')(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  flexWrap: 'wrap',
  gap: theme.spacing(layout.gap),
  minHeight: tokens.space.minTarget,
}))

// Mockup .pv-code: a code in tabular figures that wraps anywhere rather than overflowing.
export const CodeText = styled('span')({
  fontVariantNumeric: 'tabular-nums',
  overflowWrap: 'anywhere',
})

// Mockup .row at the card's end: "Změny platí jen pro další prodeje." and "Archivovat".
export const EditorFooter = styled('div')(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: theme.spacing(layout.gap),
  '& > button:only-child': { marginLeft: 'auto' },
}))

// Mockup .grid2 with align-items: start, so that a hint under one field leaves its neighbour alone.
export const EditorGrid = styled(Grid2)({ alignItems: 'start' })

// Mockup .pv-span: a field that takes both columns.
export const WholeRow = styled('div')({ gridColumn: '1 / -1', minWidth: 0 })

// Mockup .pv-svc: the service, its uses and the remove button; `.one` has no button.
export const ItemGrid = styled('div', { shouldForwardProp: (prop) => prop !== 'single' })<{ single: boolean }>(
  ({ theme, single }) => ({
    display: 'grid',
    gridTemplateColumns: single
      ? `minmax(0, 1fr) ${String(products.usesCellWidth)}px`
      : `minmax(0, 1fr) ${String(products.usesCellWidth)}px ${String(tokens.space.minTarget)}px`,
    alignItems: 'start',
    gap: theme.spacing(layout.gap),
  }),
)

// Mockup .pv-n .input: the count at the cell's end, the room at its start for the save status.
export const UsesInput = styled(InputBase)(({ theme }) => ({
  backgroundColor: theme.vars.palette.background.default,
  boxShadow: 'none',
  paddingLeft: products.usesStatusRoom,
  '& input': { textAlign: 'right', fontVariantNumeric: 'tabular-nums' },
}))

// Mockup .stack: the services under their heading, then "Přidat službu" and the caption.
export const ItemsColumn = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.gap),
  minWidth: 0,
}))

// Mockup .row.wrap: "Přidat službu" with the caption at the row's end.
export const AddItemRow = styled('div')(({ theme }) => ({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: theme.spacing(layout.gap),
}))

// Mockup .card.flat.row.pv-box: the created code on the canvas with its copy button.
export const CodeBox = styled('div')(({ theme }) => ({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: theme.spacing(layout.gap),
  padding: theme.spacing(7, layout.card),
  borderRadius: tokens.space.radius,
  backgroundColor: theme.vars.palette.background.default,
  ...theme.typography.subtitle1,
}))

// Mockup .btn.secondary.sm under the list.
export const NewItemButton = styled(PaperButton)({ alignSelf: 'flex-start' })

// Mockup .btn.text.sm.py-back: the way from a phone's editor back to the tab.
export const BackButton = styled(Button)(({ theme }) => ({ alignSelf: 'flex-start', marginLeft: theme.spacing(-5) }))
