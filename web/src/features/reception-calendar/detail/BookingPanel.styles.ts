import { Link } from 'react-router'
import { Drawer } from '@mui/material'
import { styled } from '@mui/material/styles'

import { fadeEnter, motion, ms, pressable, reducedMotionQuery, sizeMorph, staggerChildren } from 'src/app/motion'
import { focusRing, layout, px } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'

const { receptionCalendar: cal, space } = mockupTokens

// Mockup .cols: the grid and, on a wide screen, the 360 px panel beside it; without a panel the grid fills the row. The
// panel's column grows from nothing and the grid gives way, so the panel comes out from behind the grid.
export const GridAndPanel = styled('div')({
  display: 'grid',
  gridTemplateColumns: 'minmax(0, 1fr) auto',
  alignItems: 'start',
  isolation: 'isolate',
})

const panelFade = `opacity ${ms(motion.state)} ${motion.ease}, transform ${ms(motion.state)} ${motion.ease}`
const reducedFade = ms(motion.state / 2)

// The panel keeps its width and stays at the column's far end while the column changes size, so nothing inside it
// reflows. With reduced motion the column takes its size at once: on closing, once the panel has faded.
export const PanelSlot = styled('div', { shouldForwardProp: (prop) => prop !== 'expanded' })<{ expanded: boolean }>(
  ({ theme, expanded }) => ({
    gridColumn: 2,
    zIndex: -1,
    display: 'flex',
    justifyContent: 'flex-end',
    width: expanded ? `calc(${px(cal.panelWidth)} + ${theme.spacing(layout.section)})` : 0,
    transition: `width ${ms(motion.state)} ${motion.ease}`,
    '& > aside': {
      flex: `0 0 ${px(cal.panelWidth)}`,
      opacity: expanded ? 1 : 0,
      transform: expanded ? 'none' : `translateX(${px(motion.surfaceRise)})`,
      transition: panelFade,
    },
    [`@media ${reducedMotionQuery}`]: {
      transition: expanded ? 'none' : `width 0s linear ${reducedFade}`,
      '& > aside': { transform: 'none', transition: `opacity ${reducedFade} linear` },
    },
  }),
)

// Mockup .card.stack-s of G-R19.
export const PanelCard = styled('aside')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.card),
  minWidth: 0,
  padding: theme.spacing(layout.card),
  borderRadius: tokens.space.radius,
  backgroundColor: theme.vars.palette.background.paper,
  boxShadow: theme.vars.palette.shadow.card,
  '& p': { margin: 0 },
}))

export const PanelDrawer = styled(Drawer)(({ theme }) => ({
  '& .MuiDrawer-paper': {
    width: cal.panelWidth,
    maxWidth: '100%',
    padding: theme.spacing(layout.card),
    backgroundColor: theme.vars.palette.background.default,
  },
}))

// The content's box follows its height, so a booking with more lines opens the card instead of jumping; what it clips
// stops at the card's edge, so focus rings stay whole.
export const PanelMorph = styled('div')(({ theme }) => ({
  ...sizeMorph(),
  overflow: 'clip',
  overflowClipMargin: theme.spacing(layout.card),
}))

const swapFade = {
  transition: `opacity ${ms(motion.exit)} linear`,
  '&.leaving': { opacity: 0 },
}

export const PanelBadgeFade = styled('span')({ display: 'inline-flex', ...fadeEnter(), ...swapFade })

const contentEntrance = { fade: fadeEnter(), rise: staggerChildren(), none: {} }

export type PanelEntrance = keyof typeof contentEntrance

// One booking's content; another booking's fades in where this one faded out.
export const PanelContent = styled('div', { shouldForwardProp: (prop) => prop !== 'entrance' })<{
  entrance: PanelEntrance
}>(({ theme, entrance }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.card),
  ...swapFade,
  ...contentEntrance[entrance],
}))

export const PanelTitle = styled('div')(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
  '& > h2': { flex: 1, minWidth: 0 },
}))

// Mockup .card.flat.row.tap: the customer on the canvas, the accent tint under the pointer.
export const CustomerLink = styled(Link)(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
  minHeight: tokens.space.minTarget,
  padding: theme.spacing(layout.card),
  borderRadius: tokens.space.radius,
  backgroundColor: theme.vars.palette.background.default,
  color: theme.vars.palette.text.primary,
  textDecoration: 'none',
  ...pressable(),
  '&:hover': { backgroundColor: theme.vars.palette.accentTint },
  ...focusRing(theme),
  '& > .grow': { flex: 1, minWidth: 0 },
  '& > svg': { color: theme.vars.palette.text.secondary },
}))

// Mockup .stack: blocks of the panel, 12 px within.
export const Block = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.gap),
  '& .grow': { flex: 1, minWidth: 0 },
}))

// A list action's label over its caption.
export const ActionText = styled('span')({ display: 'flex', flexDirection: 'column', flex: 1, minWidth: 0 })

// Mockup .stack gap 6.
export const Tight = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(3),
}))

export const IconLine = styled('div')(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
  '& > svg': { flexShrink: 0, color: theme.vars.palette.text.secondary },
  '& .tnum': { fontVariantNumeric: 'tabular-nums' },
}))

// Under the court line's text; a name is a 44 px target on a touch screen (NFR-5).
export const SiblingLine = styled('div')(({ theme }) => ({
  paddingLeft: `calc(${px(space.icon)} + ${theme.spacing(layout.gap)})`,
  '& a': {
    color: 'inherit',
    borderRadius: tokens.space.radius,
    ...focusRing(theme),
    '&:hover': { color: theme.vars.palette.text.primary },
    '@media (pointer: coarse)': {
      display: 'inline-flex',
      alignItems: 'center',
      minHeight: tokens.space.minTarget,
    },
  },
}))

export const MoneyLine = styled('div')(({ theme }) => ({
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'baseline',
  gap: theme.spacing(layout.gap),
  '& > .muted': { color: theme.vars.palette.text.secondary },
  '& .tnum': { fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' },
}))

export const Rule = styled('hr')(({ theme }) => ({
  width: '100%',
  margin: 0,
  border: 0,
  borderTop: `${px(space.hairline)} solid ${theme.vars.palette.divider}`,
}))

// Mockup .row of a history entry: the icon at the top, the text and who with when.
export const HistoryRow = styled('li')(({ theme }) => ({
  display: 'flex',
  alignItems: 'flex-start',
  gap: theme.spacing(layout.gap),
  '& > svg': { flexShrink: 0, color: theme.vars.palette.text.secondary },
  '& > div': { flex: 1, minWidth: 0 },
}))

export const HistoryList = styled('ul')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.gap),
  margin: 0,
  padding: 0,
  listStyle: 'none',
}))

// The strike box of the fee dialogs (mockup .card.flat.stack gap 2).
export const StrikeCard = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(1),
  padding: theme.spacing(layout.card),
  borderRadius: tokens.space.radius,
  backgroundColor: theme.vars.palette.background.default,
  '& p': { margin: 0 },
}))

export const WaiveRow = styled('div')(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
  '& > div': { flex: 1, minWidth: 0 },
  '& p': { margin: 0 },
}))
