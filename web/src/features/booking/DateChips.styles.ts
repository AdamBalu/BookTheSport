import { ButtonBase, Skeleton } from '@mui/material'
import { styled } from '@mui/material/styles'

import { pressable } from 'src/app/motion'
import { focusRing, layout } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'

const { booking, space, type } = mockupTokens

export const ChipsBlock = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(4),
  flex: '1 1 auto',
  minWidth: 0,
}))

// Mockup .chips: one row; the phone scrolls it sideways.
export const ChipRow = styled('div')(({ theme }) => ({
  display: 'flex',
  gap: theme.spacing(layout.gap),
  overflowX: 'auto',
  scrollbarWidth: 'none',
  minWidth: 0,
  padding: theme.spacing(1),
  margin: theme.spacing(-1),
}))

// Mockup .chip with its day (b) and its count (small): paper, the accent when chosen, faded beyond the horizon.
export const DateChip = styled(ButtonBase, { shouldForwardProp: (prop) => prop !== 'full' })<{ full?: boolean }>(
  ({ theme, full = false }) => ({
    flex: `0 0 ${String(space.dateChipWidth)}px`,
    minHeight: tokens.space.minTarget,
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    padding: theme.spacing(5, 2),
    borderRadius: tokens.space.radius,
    backgroundColor: theme.vars.palette.background.paper,
    boxShadow: theme.vars.palette.shadow.card,
    ...theme.typography.caption,
    color: theme.vars.palette.text.secondary,
    ...pressable(),
    '&:hover': { backgroundColor: theme.vars.palette.accentTint },
    '& b': {
      fontSize: type.chipDay.size,
      fontWeight: type.chipDay.weight,
      lineHeight: type.chipDay.lineHeight,
      color: full ? theme.vars.palette.text.secondary : theme.vars.palette.text.primary,
    },
    '& small': {
      fontSize: type.tabLabel.size,
      fontWeight: full ? tokens.type.caption.weight : type.tabLabel.weight,
      lineHeight: type.tabLabel.lineHeight,
      whiteSpace: 'nowrap',
      color: full ? theme.vars.palette.text.secondary : theme.vars.palette.accentStrong,
    },
    '&[aria-pressed="true"]': {
      backgroundColor: theme.vars.palette.primary.main,
      color: theme.vars.palette.primary.contrastText,
      '& b, & small': { color: theme.vars.palette.primary.contrastText },
    },
    '&.Mui-disabled': { opacity: space.disabledOpacity },
    ...focusRing(theme),
  }),
)

// Mockup .chip.bk-other: the calendar icon over "Jiné datum".
export const OtherChip = styled(DateChip)(({ theme }) => ({
  flex: '0 0 auto',
  gap: theme.spacing(2),
  padding: theme.spacing(5, 6),
  color: theme.vars.palette.accentInk,
  '& small': { color: theme.vars.palette.accentStrong },
}))

export const ChipSkeleton = styled(Skeleton, { shouldForwardProp: (prop) => prop !== 'shown' })<{ shown: boolean }>(
  ({ shown }) => ({
    flex: `0 0 ${String(space.dateChipWidth)}px`,
    height: booking.skeletonDateChip,
    borderRadius: tokens.space.radius,
    visibility: shown ? 'visible' : 'hidden',
  }),
)
