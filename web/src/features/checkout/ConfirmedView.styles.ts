import { Card } from '@mui/material'
import { styled } from '@mui/material/styles'

import { enterAnimation, motion } from 'src/app/motion'
import { layout, px } from 'src/app/theme'
import { mockupTokens } from 'src/app/tokens'
import { ListSurface } from 'src/components/ListSurface.styles'
import { PaperButton } from 'src/components/PaperButton'

const { checkout, space } = mockupTokens

export const Page = styled('div')(({ theme }) => ({
  flex: 1,
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.section),
  minWidth: 0,
}))

// The calm success header (mockup .stack centred, data-enter): the check badge and "Rezervováno".
export const Hero = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
  paddingTop: theme.spacing(12),
  textAlign: 'center',
  ...enterAnimation(motion.surfaceRise),
  [theme.breakpoints.up('md')]: { paddingTop: theme.spacing(8) },
}))

// Mockup .cu-ok.
export const OkBadge = styled('span')(({ theme }) => ({
  width: space.stateBadge,
  height: space.stateBadge,
  borderRadius: '50%',
  display: 'grid',
  placeItems: 'center',
  backgroundColor: theme.vars.palette.successTint,
  color: theme.vars.palette.accentStrong,
  '& > svg': { fontSize: checkout.okIcon },
}))

// Phone: the code card, the details and the actions under each other. Desktop (mockup .card.cd-narrow.cd-split):
// one card, the code on the left, details and actions on the right.
// Several courts (G41): the codes side by side over the details, in the same card.
export const Body = styled('div', { shouldForwardProp: (prop) => prop !== 'several' })<{ several: boolean }>(
  ({ theme, several }) => ({
    display: 'contents',
    [theme.breakpoints.up('md')]: {
      display: 'grid',
      gridTemplateColumns: several ? 'minmax(0, 1fr)' : 'auto minmax(0, 1fr)',
      alignItems: 'center',
      gap: theme.spacing(layout.section),
      width: px(checkout.narrowColumn),
      maxWidth: '100%',
      margin: '0 auto',
      padding: theme.spacing(layout.section),
      borderRadius: theme.shape.borderRadius,
      backgroundColor: theme.vars.palette.background.paper,
      boxShadow: theme.vars.palette.shadow.container,
    },
  }),
)

// The courts' code cards: stacked on the phone, side by side on the desktop (G41).
export const Codes = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.gap),
  [theme.breakpoints.up('md')]: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center' },
}))

export const CodeCard = styled(Card)(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
  [theme.breakpoints.up('md')]: { padding: 0, boxShadow: 'none', backgroundColor: 'transparent' },
}))

// Mockup .list; inside the desktop card it takes the canvas fill without a shadow.
export const DetailList = styled(ListSurface)(({ theme }) => ({
  [theme.breakpoints.up('md')]: { backgroundColor: theme.vars.palette.background.default, boxShadow: 'none' },
  '& svg': { flexShrink: 0, color: theme.vars.palette.text.secondary },
}))

export const DetailText = styled('span')({ flex: 1, minWidth: 0, fontVariantNumeric: 'tabular-nums' })

// Phone: the buttons at the bottom, full width; desktop: side by side (mockup .row.wrap).
export const ActionStack = styled('div')(({ theme }) => ({
  marginTop: 'auto',
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.gap),
  [theme.breakpoints.up('md')]: { marginTop: 0, flexDirection: 'row', flexWrap: 'wrap' },
}))

// Mockup .btn.secondary: paper on the phone's canvas, the canvas fill inside the desktop card.
export const CalendarButton = styled(PaperButton)(({ theme }) => ({
  [theme.breakpoints.up('md')]: { backgroundColor: theme.vars.palette.background.default, boxShadow: 'none' },
}))
