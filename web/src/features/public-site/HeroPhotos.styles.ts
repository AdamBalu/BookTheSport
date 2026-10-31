import { IconButton } from '@mui/material'
import { styled } from '@mui/material/styles'

import { focusRing, px } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'

import { desktopUp, tabletUp } from './publicHome.media'

const { publicHome, space } = mockupTokens

// Mockup .ph-photo: one photo at a time, 200 px on the phone, 280 px on a tablet; from 1280 px it spans the booking
// column's height, 360 to 660 px, and stays at the top beside a longer list of sports.
export const PhotoBox = styled('div')(({ theme }) => ({
  gridArea: 'photos',
  position: 'relative',
  height: publicHome.photoPhone,
  borderRadius: tokens.space.radiusContainer,
  overflow: 'hidden',
  backgroundColor: theme.vars.palette.stripe,
  [tabletUp]: { height: publicHome.photoTablet },
  [desktopUp]: { height: 'auto', minHeight: publicHome.photoDesktopMin, maxHeight: publicHome.photoDesktopMax },
}))

// Scroll-snap for touch and trackpads, without a native scrollbar cutting the photo.
export const PhotoStrip = styled('div')(({ theme }) => ({
  position: 'absolute',
  inset: 0,
  display: 'flex',
  overflowX: 'auto',
  scrollSnapType: 'x mandatory',
  scrollBehavior: 'smooth',
  scrollbarWidth: 'none',
  '&::-webkit-scrollbar': { display: 'none' },
  borderRadius: 'inherit',
  ...focusRing(theme),
  '&:focus-visible': { outlineOffset: px(-space.focusRing * 2) },
}))

export const Photo = styled('img')({
  flex: '0 0 100%',
  width: '100%',
  height: '100%',
  objectFit: 'cover',
  scrollSnapAlign: 'start',
})

// Mockup .ph-count: "1 / 3" on a paper pill in the bottom-left corner.
export const Counter = styled('span')(({ theme }) => ({
  ...theme.typography.caption,
  position: 'absolute',
  left: theme.spacing(6),
  bottom: theme.spacing(6),
  display: 'inline-flex',
  alignItems: 'center',
  height: publicHome.counterHeight,
  padding: theme.spacing(0, 5),
  borderRadius: publicHome.counterRadius,
  fontWeight: tokens.type.label.weight,
  fontVariantNumeric: 'tabular-nums',
  color: theme.vars.palette.text.primary,
  backgroundColor: theme.vars.palette.background.paper,
  boxShadow: theme.vars.palette.shadow.card,
}))

// Mockup .ph-ctl: previous / next together in the bottom-right corner, 44 px targets on the paper.
export const Steps = styled('div')(({ theme }) => ({
  position: 'absolute',
  right: theme.spacing(6),
  bottom: theme.spacing(6),
  display: 'flex',
  gap: theme.spacing(4),
}))

export const StepButton = styled(IconButton)(({ theme }) => ({
  backgroundColor: theme.vars.palette.background.paper,
  boxShadow: theme.vars.palette.shadow.card,
  '&:hover': { backgroundColor: theme.vars.palette.accentTint },
  '&.Mui-disabled': { backgroundColor: theme.vars.palette.background.paper, opacity: space.disabledOpacity },
}))
