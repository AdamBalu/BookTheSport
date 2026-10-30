import { IconButton } from '@mui/material'
import { styled } from '@mui/material/styles'

import { focusRing, layout, px } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'

const { space } = mockupTokens

// The approved photo box (mockup .cu-stripe in .cd-hero): one photo at a time, 150 px on the phone, 240 px on desktop.
export const PhotoBox = styled('div')(({ theme }) => ({
  gridArea: 'photos',
  position: 'relative',
  height: space.heroPhotoPhone,
  borderRadius: tokens.space.radius,
  overflow: 'hidden',
  [theme.breakpoints.up('md')]: { height: space.heroPhotoDesktop },
}))

// Scroll-snap for touch and trackpads, without a native scrollbar cutting the photo.
export const PhotoStrip = styled('div')(({ theme }) => ({
  display: 'flex',
  height: '100%',
  overflowX: 'auto',
  scrollSnapType: 'x mandatory',
  scrollBehavior: 'smooth',
  scrollbarWidth: 'none',
  '&::-webkit-scrollbar': { display: 'none' },
  borderRadius: tokens.space.radius,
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

// Previous / next on the photo: 44 px targets on the paper, at the box's vertical middle.
// Centred by auto margins, not a translate: the theme's press scale replaces `transform` and would move the button.
export const StepButton = styled(IconButton, { shouldForwardProp: (prop) => prop !== 'side' })<{
  side: 'start' | 'end'
}>(({ theme, side }) => ({
  position: 'absolute',
  top: 0,
  bottom: 0,
  marginBlock: 'auto',
  [side === 'start' ? 'left' : 'right']: theme.spacing(layout.gap / 2),
  backgroundColor: theme.vars.palette.background.paper,
  boxShadow: theme.vars.palette.shadow.card,
  '&:hover': { backgroundColor: theme.vars.palette.accentTint },
  '&.Mui-disabled': { backgroundColor: theme.vars.palette.background.paper, opacity: space.disabledOpacity },
}))

export const Dots = styled('span')(({ theme }) => ({
  position: 'absolute',
  left: '50%',
  bottom: theme.spacing(layout.gap / 2),
  transform: 'translateX(-50%)',
  display: 'flex',
  gap: theme.spacing(3),
}))

export const Dot = styled('span', { shouldForwardProp: (prop) => prop !== 'current' })<{ current: boolean }>(
  ({ theme, current }) => ({
    width: space.legendDot,
    height: space.legendDot,
    borderRadius: '50%',
    // On a photo in either scheme: white dots with the popover shadow, so they read on light and dark photos.
    backgroundColor: theme.vars.palette.common.white,
    boxShadow: theme.vars.palette.shadow.popover,
    opacity: current ? 1 : space.disabledOpacity,
  }),
)
