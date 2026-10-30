import { ButtonBase, Card } from '@mui/material'
import { styled } from '@mui/material/styles'

import { enterAnimation, motion, pressable } from 'src/app/motion'
import { focusRing, layout, px } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'

const { booking, space, type } = mockupTokens

// Mockup .dock: the running selection under the picker; a column when it carries a note and a full-width action
// (.bk-dock-col), and on the desktop the wider padding of the calendar's summary row.
export const Dock = styled('section', { shouldForwardProp: (prop) => prop !== 'column' })<{ column: boolean }>(
  ({ theme, column }) => ({
    display: 'flex',
    flexDirection: column ? 'column' : 'row',
    alignItems: column ? 'stretch' : 'center',
    gap: theme.spacing(column ? layout.gap : 6),
    padding: theme.spacing(8),
    borderRadius: tokens.space.radiusContainer,
    backgroundColor: theme.vars.palette.background.paper,
    boxShadow: `${booking.dockShadow}, ${theme.vars.palette.shadow.card}`,
    ...enterAnimation(motion.surfaceRise),
    [theme.breakpoints.up('md')]: { padding: theme.spacing(8, layout.section) },
  }),
)

export const Grow = styled('div')({ flex: 1, minWidth: 0, overflowWrap: 'anywhere' })

export const Row = styled('div')(({ theme }) => ({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: theme.spacing(6),
}))

export const Figure = styled('span')({ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' })

// Mockup .bk-hint: the reason the selection cannot go on, in the text colour.
export const Hint = styled('p')(({ theme }) => ({
  margin: 0,
  ...theme.typography.caption,
  fontWeight: type.tooltip.weight,
  color: theme.vars.palette.text.primary,
}))

// G34: a chosen court with its remove button (mockup .chip.pill with ×).
export const CourtChip = styled('span')(({ theme }) => ({
  display: 'inline-flex',
  alignItems: 'center',
  gap: theme.spacing(1),
  minHeight: tokens.space.minTarget,
  paddingLeft: theme.spacing(8),
  borderRadius: tokens.space.radius,
  backgroundColor: theme.vars.palette.background.default,
  fontSize: type.segment.size,
  fontWeight: type.segment.weight,
}))

export const RemoveCourt = styled(ButtonBase)(({ theme }) => ({
  width: tokens.space.minTarget,
  height: tokens.space.minTarget,
  borderRadius: tokens.space.radius,
  color: theme.vars.palette.text.secondary,
  ...pressable(),
  '&:hover': { backgroundColor: theme.vars.palette.accentTint },
  '& svg': { fontSize: booking.tickIcon },
  ...focusRing(theme),
}))

// Mockup .card.cd-side: "Vaše rezervace" on the desktop's right.
export const SideCard = styled(Card)(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.gap),
  padding: theme.spacing(layout.section),
  ...enterAnimation(motion.surfaceRise),
})) as typeof Card

export const Divider = styled('hr')(({ theme }) => ({
  width: '100%',
  margin: theme.spacing(layout.gap / 2, 0),
  border: 'none',
  height: px(space.hairline),
  backgroundColor: theme.vars.palette.divider,
}))

export const PriceRow = styled('div')(({ theme }) => ({
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
}))
