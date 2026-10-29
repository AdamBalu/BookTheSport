import { ButtonBase, Card } from '@mui/material'
import { styled } from '@mui/material/styles'

import { layout, px } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'

const { space } = mockupTokens

// Phone: the app bar row with the page title (mockup .appbar); desktop: the title above the columns.
const APP_BAR_HEIGHT = 48

export const TitleBar = styled('div')({ display: 'flex', alignItems: 'center', minHeight: APP_BAR_HEIGHT })

// Mockup .cd-half: one column on the phone, two from the desktop breakpoint.
export const Columns = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.section),
  [theme.breakpoints.up('md')]: {
    display: 'grid',
    gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
    alignItems: 'start',
  },
}))

export const Column = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.section),
  minWidth: 0,
}))

export const IdentityCard = styled(Card)(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
}))

export const Grow = styled('div')({ flex: 1, minWidth: 0, overflowWrap: 'anywhere' })

export const Group = styled('section')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.gap),
}))

// The settings card of the desktop; on the phone the groups sit on the canvas. Inside the card the segmented
// control takes the canvas fill and the selected segment the paper (mockup .card .seg).
export const SettingsCard = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.section),
  [theme.breakpoints.up('md')]: {
    padding: theme.spacing(layout.card),
    borderRadius: tokens.space.radius,
    backgroundColor: theme.vars.palette.background.paper,
    boxShadow: theme.vars.palette.shadow.card,
    '& .MuiToggleButtonGroup-root': { backgroundColor: theme.vars.palette.background.default, boxShadow: 'none' },
    '& .MuiToggleButton-root.Mui-selected, & .MuiToggleButton-root.Mui-selected:hover': {
      backgroundColor: theme.vars.palette.background.paper,
      boxShadow: theme.vars.palette.shadow.card,
    },
  },
}))

// Mockup .list: rows on one paper surface, separated by hairlines.
export const List = styled('div')(({ theme }) => ({
  borderRadius: tokens.space.radius,
  backgroundColor: theme.vars.palette.background.paper,
  boxShadow: theme.vars.palette.shadow.card,
  overflow: 'hidden',
  '& > * + *': { borderTop: `${px(space.hairline)} solid ${theme.vars.palette.divider}` },
}))

const itemBase = {
  display: 'flex',
  alignItems: 'center',
  minHeight: space.listItemHeight,
  width: '100%',
} as const

export const Item = styled('div')(({ theme }) => ({
  ...itemBase,
  gap: theme.spacing(6),
  padding: theme.spacing(1, 2, 1, layout.card),
}))

export const ItemButton = styled(ButtonBase)(({ theme }) => ({
  ...itemBase,
  justifyContent: 'flex-start',
  gap: theme.spacing(6),
  padding: theme.spacing(7, layout.card),
  ...theme.typography.body1,
  textAlign: 'left',
  transition: `background-color ${String(tokens.motion.state)}ms ${tokens.motion.ease}`,
  '&:hover': { backgroundColor: theme.vars.palette.accentTint },
  '& > svg': { color: theme.vars.palette.text.secondary },
  '&.Mui-focusVisible': {
    outline: `${px(space.focusRing)} solid ${theme.vars.palette.primary.main}`,
    outlineOffset: px(-space.focusRing * 2),
  },
}))
