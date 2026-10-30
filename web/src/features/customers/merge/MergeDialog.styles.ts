import { styled } from '@mui/material/styles'

import { layout } from 'src/app/theme'
import { Card, Check } from 'src/components/form/SelectableCard.styles'

// Mockup .card.flat.stack of a side: the canvas card, its check in the corner; staff pick one (`.tap.selectable`) when
// neither profile has an account, else the sides are drawn as they are (aria-disabled), the survivor selected.
export const SideCard = styled(Card)(({ theme }) => ({
  flexDirection: 'column',
  alignItems: 'stretch',
  gap: theme.spacing(4),
  padding: theme.spacing(layout.card),
  minWidth: 0,
  '&:has(input:disabled)': { opacity: 1, pointerEvents: 'none', cursor: 'default' },
}))

export const CornerCheck = styled(Check)(({ theme }) => ({
  position: 'absolute',
  top: theme.spacing(layout.card),
  right: theme.spacing(layout.card),
}))

export const SideHead = styled('div')(({ theme }) => ({
  display: 'flex',
  alignItems: 'flex-start',
  gap: theme.spacing(layout.gap),
  paddingRight: theme.spacing(layout.card),
  '& > div': { flex: 1, minWidth: 0, overflowWrap: 'anywhere' },
}))

export const ContactLines = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(1),
  '& p': {
    display: 'flex',
    alignItems: 'center',
    gap: theme.spacing(3),
    margin: 0,
    ...theme.typography.caption,
    color: theme.vars.palette.text.secondary,
    fontVariantNumeric: 'tabular-nums',
    overflowWrap: 'anywhere',
  },
  '& svg': { flexShrink: 0 },
}))

export const SideBadges = styled('div')(({ theme }) => ({ display: 'flex', flexWrap: 'wrap', gap: theme.spacing(3) }))

// Mockup .stack (gap 8): a label over its .list.
export const Section = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(4),
  '& .grow': { flex: 1, minWidth: 0 },
  '& .count': { fontVariantNumeric: 'tabular-nums' },
}))
