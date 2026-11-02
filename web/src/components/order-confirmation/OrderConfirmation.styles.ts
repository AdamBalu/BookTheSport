import { styled } from '@mui/material/styles'

import { enterAnimation, fadeEnter, motion } from 'src/app/motion'
import { layout, px } from 'src/app/theme'
import { mockupTokens } from 'src/app/tokens'
import { ListSurface } from 'src/components/ListSurface.styles'
import { PageStack } from 'src/components/PageStack'
import { QrCodeCard } from 'src/components/QrCodeCard'
import { noForward } from 'src/utils/noForward'

const { checkout, successMoment } = mockupTokens

// Mockup .cols' column: dissolves into the page on the phone.
export const ConfirmationColumn = styled('div')(({ theme }) => ({
  display: 'contents',
  [theme.breakpoints.up('md')]: { display: 'flex', flexDirection: 'column', gap: theme.spacing(layout.section) },
}))

// The success header (mockup .stack centred, data-enter): the mark and "Rezervováno". `still`: no entrance of its own.
export const Hero = styled(
  'div',
  noForward('still'),
)<{ still?: boolean }>(({ theme, still = false }) => ({
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
  paddingTop: theme.spacing(12),
  textAlign: 'center',
  ...(!still && enterAnimation(motion.surfaceRise)),
  [theme.breakpoints.up('md')]: { paddingTop: theme.spacing(8) },
}))

const ARRIVAL = ['title', 'code', 'details', 'actions'] as const

// Under the playing mark the page follows, each part marked `data-arrive` a step after the one before. Opacity and a
// small rise ask nothing of a tap, and the code is readable within a third of a second. The desktop's one card
// (`surface`) only fades, so that what is in it does not rise twice.
export const ConfirmationPage = styled(
  PageStack,
  noForward('play'),
)<{ play: boolean }>(({ play }) =>
  play
    ? {
        '& [data-arrive="surface"]': fadeEnter(),
        ...Object.fromEntries(
          ARRIVAL.map((part, step) => [
            `& [data-arrive="${part}"]`,
            enterAnimation(motion.surfaceRise, successMoment.arrive + step * motion.stagger),
          ]),
        ),
      }
    : {},
)

// Phone: the code card, the details and the actions under each other. Desktop (mockup .card.cd-narrow.cd-split):
// one card, the code on the left, details and actions on the right.
// Several courts (G41): the details card alone, under the code cards.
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
      boxShadow: theme.vars.palette.shadow.card,
    },
  }),
)

// Several courts (G41, mockup .cd-narrow.stack-s): the code cards, the caption and the details card in one column.
export const Narrow = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.section),
  width: '100%',
  maxWidth: px(checkout.narrowColumn),
  margin: '0 auto',
}))

// G41: a court's code card keeps its own surface on the desktop too (the one-court card drops it inside its split).
export const CourtCodeCard = styled(QrCodeCard)(({ theme }) => ({
  [theme.breakpoints.up('md')]: {
    padding: theme.spacing(layout.card),
    backgroundColor: theme.vars.palette.background.paper,
    boxShadow: theme.vars.palette.shadow.container,
  },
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
