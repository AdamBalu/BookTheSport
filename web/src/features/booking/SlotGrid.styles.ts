import { ButtonBase } from '@mui/material'
import { styled } from '@mui/material/styles'

import { pressable, staggeredEnter, trackHover } from 'src/app/motion'
import { focusRing, px } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'

const { booking, space } = mockupTokens

// Mockup .tgrid.fixed: four start times per row, a row spanning four slots from midnight, so a time keeps its column.
export const Grid = styled('div')(({ theme }) => ({
  display: 'grid',
  gridTemplateColumns: `repeat(${String(booking.chipColumns)}, minmax(0, 1fr))`,
  gap: theme.spacing(booking.chipGap / 2),
}))

const chipBase = {
  height: booking.chipHeight,
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  justifyContent: 'center',
  gap: booking.chipLineGap,
  borderRadius: booking.chipRadius,
  fontVariantNumeric: 'tabular-nums',
  lineHeight: booking.chipLineHeight,
} as const

// Mockup .tchip: a free start, its end under it; the accent when chosen.
export const FreeChip = styled(ButtonBase, { shouldForwardProp: (prop) => prop !== 'step' })<{ step: number | null }>(
  ({ theme, step }) => ({
    ...chipBase,
    backgroundColor: theme.vars.palette.background.paper,
    boxShadow: theme.vars.palette.shadow.card,
    ...theme.typography.subtitle1,
    lineHeight: chipBase.lineHeight,
    color: theme.vars.palette.text.primary,
    ...pressable(),
    ...trackHover('background-color'),
    '&:hover': { backgroundColor: theme.vars.palette.accentTint },
    '& small': {
      ...theme.typography.legend,
      fontSize: mockupTokens.type.tabLabel.size,
      color: theme.vars.palette.text.secondary,
    },
    '&[aria-pressed="true"]': {
      backgroundColor: theme.vars.palette.primary.main,
      color: theme.vars.palette.primary.contrastText,
      '& small': { color: theme.vars.palette.primary.contrastText, opacity: booking.selectedCaptionOpacity },
    },
    ...focusRing(theme),
    ...(step !== null && staggeredEnter(step)),
  }),
)

// Mockup .tchip.off: a start nothing is free for (taken, or too few courts for the count): a faint outline in place.
// Mockup .tchip.none: a start outside the hours or already past: an invisible placeholder that keeps the columns.
export const OffChip = styled('span', { shouldForwardProp: (prop) => prop !== 'none' && prop !== 'step' })<{
  none: boolean
  step: number | null
}>(({ theme, none, step }) => ({
  ...chipBase,
  boxShadow: `inset 0 0 0 ${px(space.hairline)} ${theme.vars.palette.divider}`,
  ...theme.typography.subtitle1,
  fontWeight: tokens.type.caption.weight,
  color: theme.vars.palette.text.secondary,
  opacity: space.disabledOpacity,
  ...(none && { visibility: 'hidden' }),
  ...(step !== null && staggeredEnter(step)),
}))
