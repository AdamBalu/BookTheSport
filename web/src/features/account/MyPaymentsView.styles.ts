import { ButtonBase } from '@mui/material'
import { styled } from '@mui/material/styles'

import { layout, px } from 'src/app/theme'
import { tokens } from 'src/app/tokens'
import { ListRow } from 'src/components/ListSurface.styles'

// The desktop's Zpět and title; the phone has them in its app bar.
export const DesktopTitle = styled('div')(({ theme }) => ({
  display: 'none',
  [theme.breakpoints.up('md')]: { display: 'flex', alignItems: 'center', gap: theme.spacing(layout.gap) },
}))

// Mockup .item.py-pay: what it paid and the money side by side, then the refund and the documents on their own lines.
export const PaymentItem = styled(ListRow)(({ theme }) => ({
  flexWrap: 'wrap',
  gap: theme.spacing(3, layout.gap),
  padding: theme.spacing(7, layout.card),
  overflowWrap: 'anywhere',
  '& .tnum': { fontVariantNumeric: 'tabular-nums' },
}))

export const PaymentText = styled('div')({ flex: 1, minWidth: 0 })

// Mockup .py-amt.
export const PaymentAmount = styled('div')(({ theme }) => ({
  flex: '0 0 auto',
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'flex-end',
  gap: theme.spacing(2),
}))

// Mockup .py-sub.
export const PaymentSub = styled('p')(({ theme }) => ({
  ...theme.typography.caption,
  flex: '1 0 100%',
  margin: 0,
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
  color: theme.vars.palette.text.secondary,
}))

// Mockup .py-docs: its 44 px links sit tight against the row's edges.
export const PaymentDocs = styled('div')(({ theme }) => ({
  flex: '1 0 100%',
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  columnGap: theme.spacing(9),
  minHeight: px(tokens.space.minTarget),
  margin: theme.spacing(-2, 0, -5),
}))

// Mockup .btn.link: a 44 px text action on a row.
export const TextAction = styled(ButtonBase)(({ theme }) => ({
  ...theme.typography.subtitle1,
  minHeight: px(tokens.space.minTarget),
  color: theme.vars.palette.primary.main,
  borderRadius: tokens.space.radius,
  '&:hover': { textDecoration: 'underline' },
}))

export const ExistsNote = styled('div')(({ theme }) => ({
  flex: 1,
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.gap),
}))
