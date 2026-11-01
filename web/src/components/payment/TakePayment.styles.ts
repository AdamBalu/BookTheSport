import { ButtonBase } from '@mui/material'
import { styled } from '@mui/material/styles'

import { layout, px } from 'src/app/theme'
import { tokens } from 'src/app/tokens'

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

// What such a tile holds, one under the other.
export const TenderColumn = styled('span')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'flex-start',
  gap: theme.spacing(1),
  minWidth: 0,
  color: theme.vars.palette.text.primary,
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
