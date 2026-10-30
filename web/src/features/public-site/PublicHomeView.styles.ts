import { Link } from 'react-router'
import { styled } from '@mui/material/styles'

import { focusRing, layout } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'
import { SignInButton } from 'src/auth/SignInButton'

import { desktopUp, wideUp } from './publicHome.media'

const { publicHome, space } = mockupTokens

export const BarSignIn = styled(SignInButton)({ marginLeft: 'auto' })

// Phone and tablet: identity, booking, the photo, the description, the info card and the texts under each other.
// From 1280 px (mockup .ph-hero): the identity, description and booking left of the photo, which spans their height.
export const Page = styled('div', { shouldForwardProp: (prop) => prop !== 'photos' })<{ photos: boolean }>(
  ({ theme, photos }) => ({
    display: 'flex',
    flexDirection: 'column',
    gap: theme.spacing(layout.section),
    minWidth: 0,
    [desktopUp]: {
      display: 'grid',
      gap: theme.spacing(0, layout.section * 2),
      gridTemplateColumns: photos ? 'minmax(0, 3fr) minmax(0, 2fr)' : 'minmax(0, 1fr)',
      gridTemplateRows: 'auto auto 1fr auto auto',
      gridTemplateAreas: photos
        ? '"identity photos" "description photos" "booking photos" "details details" "texts texts"'
        : '"identity" "description" "booking" "details" "texts"',
    },
    [wideUp]: photos ? { gridTemplateColumns: 'minmax(0, 2fr) minmax(0, 1fr)' } : {},
  }),
)

export const Identity = styled('div')(({ theme }) => ({
  gridArea: 'identity',
  display: 'flex',
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
  minWidth: 0,
  overflowWrap: 'anywhere',
}))

// The phone's app bar already shows the logo (mockup .appbar); the identity carries it once the top bar takes over.
export const IdentityLogo = styled('span')(({ theme }) => ({
  display: 'none',
  [theme.breakpoints.up('md')]: { display: 'flex' },
}))

export const Description = styled('p')(({ theme }) => ({
  ...theme.typography.body1,
  gridArea: 'description',
  margin: 0,
  maxWidth: publicHome.descriptionMaxWidth,
  color: theme.vars.palette.text.secondary,
  overflowWrap: 'anywhere',
  [desktopUp]: { marginTop: theme.spacing(layout.gap) },
}))

// Mockup .ph-foot: the texts close the page as muted 44 px text links.
export const TextLinks = styled('nav')(({ theme }) => ({
  gridArea: 'texts',
  display: 'flex',
  flexWrap: 'wrap',
  gap: theme.spacing(0, 2),
  margin: theme.spacing(0, -6),
  [desktopUp]: { marginTop: theme.spacing(layout.section * 2) },
}))

export const TextLink = styled(Link)(({ theme }) => ({
  ...theme.typography.subtitle1,
  display: 'inline-flex',
  alignItems: 'center',
  minHeight: tokens.space.minTarget,
  padding: theme.spacing(0, 6),
  borderRadius: space.controlRadius,
  color: theme.vars.palette.text.secondary,
  textDecoration: 'none',
  transition: `background-color ${String(tokens.motion.state)}ms ${tokens.motion.ease}`,
  '&:hover': { backgroundColor: theme.vars.palette.accentTint, color: theme.vars.palette.text.primary },
  ...focusRing(theme),
}))
