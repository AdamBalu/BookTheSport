import { Typography } from '@mui/material'
import { styled, type Theme } from '@mui/material/styles'

import { layout, px } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'
import { InfoNote } from 'src/components/InfoNote'
import { ListRow } from 'src/components/ListSurface.styles'
import { CardPaperButton } from 'src/components/PaperButton'

const { checkout } = mockupTokens

// Phone: the code card, the details, the note, then the actions at the bottom (in a PageStack). Desktop (mockup
// .cols): the details on the left, the code and the actions in one card on the right.

// A desktop heading spans the left column only (owner, 2026-11-03): its status ends where the card it describes ends,
// not across an empty side column (mockup .cols, whose G25 frame drew it at the page's far end).
const leftColumnWidth = (theme: Theme) => `calc(100% - ${px(checkout.sideColumn)} - ${theme.spacing(layout.section)})`

// Phone: the booking under the app bar, its status badge below; desktop: Zpět, the booking as the page title, the
// badge at the end (G25).
export const TitleRow = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'flex-start',
  gap: theme.spacing(2),
  '& > a': { display: 'none' },
  '& h1': { ...theme.typography.h2 },
  '& .tnum': { fontVariantNumeric: 'tabular-nums' },
  [theme.breakpoints.up('md')]: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing(layout.gap),
    width: leftColumnWidth(theme),
    '& > a': { display: 'inline-flex' },
    '& h1': { ...theme.typography.h1 },
  },
}))

export const TitleText = styled('div')(({ theme }) => ({
  flex: 1,
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(2),
  minWidth: 0,
  overflowWrap: 'anywhere',
}))

export const Columns = styled('div')(({ theme }) => ({
  display: 'contents',
  [theme.breakpoints.up('md')]: {
    display: 'grid',
    gridTemplateColumns: `minmax(0, 1fr) ${px(checkout.sideColumn)}`,
    alignItems: 'start',
    gap: theme.spacing(layout.section),
  },
}))

export const DetailsColumn = styled('div')(({ theme }) => ({
  display: 'contents',
  '& > *': { order: 1 },
  [theme.breakpoints.up('md')]: { display: 'flex', flexDirection: 'column', gap: theme.spacing(layout.section) },
}))

// One court of an opened order (G44): after the order's own blocks, its parts in the same order as a booking's detail.
export const CourtBlock = styled('section')(({ theme }) => ({
  order: 4,
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.section),
}))

export const CourtHeading = styled('header')(({ theme }) => ({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: theme.spacing(2, layout.gap),
  '& .tnum': { fontVariantNumeric: 'tabular-nums' },
  [theme.breakpoints.up('md')]: { width: leftColumnWidth(theme) },
}))

// Mockup .card.stack-s on the desktop; on the phone its parts join the page.
export const SideCard = styled('div')(({ theme }) => ({
  display: 'contents',
  [theme.breakpoints.up('md')]: {
    display: 'flex',
    flexDirection: 'column',
    gap: theme.spacing(layout.section),
    padding: theme.spacing(layout.card),
    borderRadius: tokens.space.radius,
    backgroundColor: theme.vars.palette.background.paper,
    boxShadow: theme.vars.palette.shadow.card,
  },
}))

export const Actions = styled('div')(({ theme }) => ({
  order: 3,
  marginTop: 'auto',
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.gap),
  [theme.breakpoints.up('md')]: { marginTop: 0 },
}))

// Under the pay buttons: what they pay is the whole order, not only this court.
export const WholeOrderNote = styled(Typography)<{ component: 'p' }>({ textAlign: 'center' })

// Mockup .btn.danger: the calendar button's surfaces with the danger text.
export const CancelButton = styled(CardPaperButton)(({ theme }) => ({
  color: theme.vars.palette.error.main,
  '&:hover': { backgroundColor: theme.vars.palette.dangerTint },
}))

// The policy line: p.cap on the phone, a flat card with the info icon on the desktop (mockup .card.flat.row).
export const PolicyNote = styled(InfoNote)(({ theme }) => ({
  ...theme.typography.caption,
  color: theme.vars.palette.text.secondary,
  [theme.breakpoints.down('md')]: {
    padding: 0,
    backgroundColor: 'transparent',
    '& > svg': { display: 'none' },
  },
  '& > svg': { flexShrink: 0 },
}))

// Mockup .list .item: a label and its value, padded alike on both sides.
export const DetailRow = styled(ListRow)(({ theme }) => ({ paddingRight: theme.spacing(layout.card) }))

export const Value = styled('span')({ fontVariantNumeric: 'tabular-nums', textAlign: 'right' })

// Mockup .py-amt: the lines of "Platba", at the row's end.
export const PaymentBadges = styled('span')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'flex-end',
  gap: theme.spacing(2),
}))

export const Label = styled('span')(({ theme }) => ({ flex: 1, color: theme.vars.palette.text.secondary }))

export const Together = styled('span')({ flex: 1, minWidth: 0 })
