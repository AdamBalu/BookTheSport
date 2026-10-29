import { ToggleButton, ToggleButtonGroup } from '@mui/material'
import { styled } from '@mui/material/styles'

import { pressable } from 'src/app/motion'
import { px } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'

const { space, type } = mockupTokens

// Mockup .seg.full: a paper track with the selected segment on the accent tint.
export const Track = styled(ToggleButtonGroup)(({ theme }) => ({
  display: 'flex',
  gap: theme.spacing(2),
  padding: theme.spacing(2),
  borderRadius: tokens.space.radius,
  backgroundColor: theme.vars.palette.background.paper,
  boxShadow: theme.vars.palette.shadow.card,
}))

export const Segment = styled(ToggleButton)(({ theme }) => ({
  flex: 1,
  gap: theme.spacing(3),
  minHeight: tokens.space.minTarget,
  height: space.segmentHeight,
  padding: theme.spacing(0, 8),
  border: 'none',
  borderRadius: `${px(space.segmentRadius)} !important`,
  fontSize: type.segment.size,
  fontWeight: type.segment.weight,
  lineHeight: type.segment.lineHeight,
  textTransform: 'none',
  whiteSpace: 'nowrap',
  color: theme.vars.palette.text.secondary,
  ...pressable(),
  '&:hover': { backgroundColor: theme.vars.palette.accentTint },
  '&.Mui-selected, &.Mui-selected:hover': {
    backgroundColor: theme.vars.palette.accentTint,
    color: theme.vars.palette.accentStrong,
  },
  '&.Mui-focusVisible': {
    outline: `${px(space.focusRing)} solid ${theme.vars.palette.primary.main}`,
    outlineOffset: px(space.focusRing),
  },
}))
