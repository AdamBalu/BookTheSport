import { ButtonBase } from '@mui/material'
import { styled } from '@mui/material/styles'

import { layout, px } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'
import { selectableStates } from 'src/components/form/SelectableCard.styles'

// Mockup .stack in the dialog: a label and what it heads.
export const Section = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.gap),
  minWidth: 0,
}))

// What a tile holds, its check after it (mockup .selectable).
export const TileLine = styled('span')(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
  flex: 1,
  minWidth: 0,
  color: theme.vars.palette.text.primary,
  '& > .grow': { display: 'flex', flexDirection: 'column', flex: 1, minWidth: 0 },
}))

// Mockup .grid3.kc-tiles: the desk's three methods, three columns at every width.
export const TenderGrid = styled('div')(({ theme }) => ({
  display: 'grid',
  gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
  gap: theme.spacing(layout.gap),
  '& > label': { alignItems: 'flex-start', padding: theme.spacing(layout.gap) },
  '& > label > span[aria-hidden]': {
    position: 'absolute',
    top: theme.spacing(layout.gap),
    right: theme.spacing(layout.gap),
  },
}))

// Mockup .pv-tiles4: four methods, two by two, every row as tall as the tallest.
export const TenderGrid4 = styled(TenderGrid)({ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gridAutoRows: '1fr' })

// What such a tile holds, one under the other.
export const TenderColumn = styled('span')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'flex-start',
  gap: theme.spacing(2),
  minWidth: 0,
  color: theme.vars.palette.text.primary,
}))

// Mockup .kc-tile-label: a tile's label and, on the same line, its figure. The dot sits in the gap between them, so
// the clip takes it away when a figure too long for the line wraps under the label.
export const TileLabel = styled('span')(({ theme }) => ({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'baseline',
  columnGap: theme.spacing(layout.gap),
  minWidth: 0,
  overflow: 'hidden',
  '& > .tnum': { position: 'relative' },
  '& > .tnum::before': {
    content: '"·"',
    position: 'absolute',
    left: theme.spacing(-layout.gap),
    width: theme.spacing(layout.gap),
    textAlign: 'center',
  },
}))

// Mockup .card.flat.stack: the refund section on the canvas fill.
export const RefundCard = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.gap),
  minWidth: 0,
  padding: theme.spacing(layout.card),
  borderRadius: tokens.space.radius,
  backgroundColor: theme.vars.palette.background.default,
}))

// Mockup .py-dl: the document's number as a link, a thumb high.
export const DocumentLink = styled(ButtonBase)(({ theme }) => ({
  ...theme.typography.subtitle1,
  alignSelf: 'flex-start',
  gap: theme.spacing(3),
  minHeight: px(tokens.space.minTarget),
  color: theme.vars.palette.primary.main,
  fontVariantNumeric: 'tabular-nums',
  borderRadius: tokens.space.radius,
  '&:hover': { textDecoration: 'underline' },
}))

// Mockup .pv-applied.flat: what a voucher or a pass already holds in the dialog, with its way back.
export const AppliedList = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  borderRadius: tokens.space.radius,
  backgroundColor: theme.vars.palette.background.default,
}))

export const AppliedRow = styled('div')(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
  padding: theme.spacing(1, 2, 1, layout.card),
  minHeight: px(mockupTokens.space.listItemHeight),
  '& > .grow': { display: 'flex', flexDirection: 'column', flex: 1, minWidth: 0 },
  '& + &': { boxShadow: `inset 0 ${px(mockupTokens.space.hairline)} 0 ${theme.vars.palette.divider}` },
}))

// Mockup .card.tap.selectable under "Permanentka": a tap applies the pass at once, so it is a button, not a choice.
export const PassTile = styled(ButtonBase)(({ theme }) => ({
  ...selectableStates(theme, mockupTokens.space.focusRing),
  display: 'flex',
  justifyContent: 'flex-start',
  gap: theme.spacing(5),
  width: '100%',
  minHeight: px(tokens.space.minTarget),
  padding: theme.spacing(8),
  textAlign: 'left',
  borderRadius: tokens.space.radius,
  backgroundColor: theme.vars.palette.background.paper,
  boxShadow: theme.vars.palette.shadow.container,
  '& > svg': { flexShrink: 0, color: theme.vars.palette.text.secondary },
  '& > .grow': { display: 'flex', flexDirection: 'column', flex: 1, minWidth: 0 },
  '&.Mui-disabled': { opacity: mockupTokens.space.disabledOpacity },
}))

// The code and its "Ověřit", side by side.
export const CodeRow = styled('div')(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
  '& > :first-of-type': { flex: 1, minWidth: 0 },
}))

// "K této platbě už faktura je." and the invoice's link, in the note.
export const ExistsNote = styled('div')(({ theme }) => ({
  flex: 1,
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.gap),
}))

// Mockup: "Není co přijmout." in the middle of the dialog.
export const EmptyLine = styled('p')(({ theme }) => ({
  margin: 0,
  padding: theme.spacing(6, 0),
  textAlign: 'center',
  color: theme.vars.palette.text.secondary,
}))
