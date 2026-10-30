import { ButtonBase, Card, InputBase, Menu } from '@mui/material'
import { styled } from '@mui/material/styles'

import { pressable, staggerChildren } from 'src/app/motion'
import { focusRing, layout, px } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'
import { InfoNote } from 'src/components/InfoNote'
import { StaggerGroup } from 'src/components/motion/StaggerGroup'

const { space, type } = mockupTokens

// Mockup .grid3 of .stat tiles, rising one after another on the first paint.
export const StatGrid = styled(StaggerGroup)(({ theme }) => ({
  display: 'grid',
  gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
  gap: theme.spacing(layout.gap),
  [theme.breakpoints.down('sm')]: { gridTemplateColumns: 'minmax(0, 1fr)' },
}))

export const StatCard = styled(Card)(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(2),
}))

export const SystemStatus = styled('p', { shouldForwardProp: (prop) => prop !== 'healthy' })<{ healthy: boolean }>(
  ({ theme, healthy }) => ({
    display: 'flex',
    alignItems: 'center',
    gap: theme.spacing(4),
    margin: 0,
    ...theme.typography.h2,
    color: healthy ? theme.vars.palette.success.main : theme.vars.palette.warning.main,
  }),
)

// Mockup .row.wrap: the search field, then the status chips.
export const Toolbar = styled('div')(({ theme }) => ({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
}))

// Mockup .input-wrap with the search icon, at most 420 px wide.
export const SearchField = styled(InputBase)(({ theme }) => ({
  flex: '1 1 auto',
  maxWidth: mockupTokens.console.searchMaxWidth,
  gap: theme.spacing(layout.gap),
  '& > svg': { flexShrink: 0, color: theme.vars.palette.text.secondary },
}))

export const Chips = styled('div')(({ theme }) => ({ display: 'flex', gap: theme.spacing(layout.gap) }))

// Mockup .chip.pill: paper with the card shadow; the current filter on the accent.
export const Chip = styled(ButtonBase)(({ theme }) => ({
  flex: '0 0 auto',
  minHeight: tokens.space.minTarget,
  padding: theme.spacing(0, 8),
  borderRadius: tokens.space.radius,
  backgroundColor: theme.vars.palette.background.paper,
  boxShadow: theme.vars.palette.shadow.card,
  fontSize: type.segment.size,
  fontWeight: type.segment.weight,
  color: theme.vars.palette.text.primary,
  ...pressable(),
  '&:hover': { backgroundColor: theme.vars.palette.accentTint },
  '&[aria-pressed="true"]': {
    backgroundColor: theme.vars.palette.primary.main,
    color: theme.vars.palette.primary.contrastText,
  },
  ...focusRing(theme),
}))

export const StaggerBody = styled('tbody', { shouldForwardProp: (prop) => prop !== 'settled' })<{ settled: boolean }>(
  ({ settled }) => (settled ? {} : staggerChildren()),
)

export const TwoLines = styled('div')({ display: 'flex', flexDirection: 'column', minWidth: 0 })

export const RowActions = styled('div')({ display: 'flex', alignItems: 'center' })

// Mockup .pop holding a .list: 280 px wide, 56 px rows split by hairlines.
export const RowMenu = styled(Menu)(({ theme }) => ({
  '& .MuiPaper-root': { width: mockupTokens.console.menuWidth },
  '& .MuiList-root': { padding: theme.spacing(3) },
  '& .MuiMenuItem-root': {
    minHeight: space.listItemHeight,
    padding: theme.spacing(7, layout.card),
    gap: theme.spacing(6),
    ...theme.typography.body1,
    whiteSpace: 'normal',
  },
  '& .MuiMenuItem-root + .MuiMenuItem-root': {
    borderTop: `${px(space.hairline)} solid ${theme.vars.palette.divider}`,
  },
}))

// Mockup .ad-note: the shield on the accent tint, in 14 px text.
export const PrivacyNote = styled(InfoNote)(({ theme }) => ({
  padding: theme.spacing(7, layout.card),
  fontSize: type.segment.size,
  lineHeight: tokens.type.body.lineHeight,
}))
