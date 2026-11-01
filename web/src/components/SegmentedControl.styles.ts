import { ButtonBase } from '@mui/material'
import { type CSSObject, styled, type Theme } from '@mui/material/styles'

import { pressable } from 'src/app/motion'
import { focusRing } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'

const { space, type } = mockupTokens

export const SEGMENTED_TRACK_CLASS = 'segmented-track'

// Mockup .card .seg / .dialog .seg: on a white surface the track takes the canvas and the selected segment the paper.
export const segmentedOnSurface = (theme: Theme): CSSObject => ({
  backgroundColor: theme.vars.palette.background.default,
  boxShadow: 'none',
  '& .MuiButtonBase-root[aria-checked="true"]': {
    backgroundColor: theme.vars.palette.background.paper,
    boxShadow: theme.vars.palette.shadow.card,
  },
})

// Mockup .seg, not .full: the track is as wide as its segments; when they do not fit, they scroll sideways inside it.
export const segmentedHug = (theme: Theme): CSSObject => ({
  width: 'fit-content',
  maxWidth: '100%',
  overflowX: 'auto',
  scrollbarWidth: 'none',
  scrollPaddingInline: theme.spacing(2),
  '&::-webkit-scrollbar': { display: 'none' },
  '& > *': { flex: '0 0 auto' },
})

// Mockup .seg.full: a paper track with the selected segment on the accent tint.
export const Track = styled('div', { shouldForwardProp: (prop) => prop !== 'onSurface' })<{ onSurface: boolean }>(
  ({ theme, onSurface }) => ({
    display: 'flex',
    gap: theme.spacing(2),
    padding: theme.spacing(2),
    borderRadius: tokens.space.radius,
    backgroundColor: theme.vars.palette.background.paper,
    boxShadow: theme.vars.palette.shadow.card,
    ...(onSurface && segmentedOnSurface(theme)),
    [theme.breakpoints.up('xl')]: { maxWidth: space.segmentedMaxWidth },
  }),
)

export const Segment = styled(ButtonBase)(({ theme }) => ({
  flex: 1,
  gap: theme.spacing(3),
  minHeight: tokens.space.minTarget,
  height: space.segmentHeight,
  padding: theme.spacing(0, 8),
  borderRadius: space.segmentRadius,
  fontSize: type.segment.size,
  fontWeight: type.segment.weight,
  lineHeight: type.segment.lineHeight,
  whiteSpace: 'nowrap',
  color: theme.vars.palette.text.secondary,
  ...pressable(),
  // A touch screen keeps :hover on the last tapped segment, in the selected segment's colour.
  '@media (hover: hover)': { '&:hover': { backgroundColor: theme.vars.palette.accentTint } },
  '&[aria-checked="true"]': {
    backgroundColor: theme.vars.palette.accentTint,
    color: theme.vars.palette.accentStrong,
  },
  '&.Mui-disabled, &[aria-disabled="true"]': { opacity: space.disabledOpacity },
  '&[aria-disabled="true"]': { cursor: 'default' },
  '&[aria-disabled="true"]:hover': { backgroundColor: 'transparent' },
  ...focusRing(theme),
}))
