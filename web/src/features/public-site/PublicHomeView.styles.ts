import { Link } from 'react-router'
import { Card } from '@mui/material'
import { styled, type Theme } from '@mui/material/styles'

import { focusRing, layout, px } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'
import { SignInButton } from 'src/auth/SignInButton'
import { ListSurface } from 'src/components/ListSurface.styles'

const { space, type } = mockupTokens

export const BarSignIn = styled(SignInButton)({ marginLeft: 'auto' })

export const Busy = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.section),
}))

// Phone: the photos on top, then the centre; desktop (mockup .cd-hero): the centre left, the photos right.
export const Hero = styled('section')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.gap),
  [theme.breakpoints.up('md')]: {
    display: 'grid',
    gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
    gridTemplateAreas: '"text photos"',
    gap: theme.spacing(layout.section),
    alignItems: 'center',
  },
}))

export const HeroText = styled('div')(({ theme }) => ({
  gridArea: 'text',
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.gap),
  minWidth: 0,
  overflowWrap: 'anywhere',
  [theme.breakpoints.up('md')]: { gap: theme.spacing(layout.section) },
}))

export const Identity = styled('div')(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
  minWidth: 0,
}))

// Mockup .cu-logo-lg: the uploaded logo, or the initials on the accent.
export const HeroMark = styled('span')(({ theme }) => ({
  flex: '0 0 auto',
  width: space.heroLogo,
  height: space.heroLogo,
  borderRadius: tokens.space.radius,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  backgroundColor: theme.vars.palette.primary.main,
  color: theme.vars.palette.primary.contrastText,
  fontSize: type.heroLogo.size,
  fontWeight: type.heroLogo.weight,
  lineHeight: type.heroLogo.lineHeight,
}))

export const HeroLogoImage = styled('img')({
  flex: '0 0 auto',
  width: 'auto',
  height: space.heroLogo,
  borderRadius: tokens.space.radius,
  objectFit: 'contain',
})

// The approved photo box: the centre's photos side by side, one per view, snapping as they scroll.
export const PhotoStrip = styled('div')(({ theme }) => ({
  gridArea: 'photos',
  display: 'flex',
  height: space.heroPhotoPhone,
  borderRadius: tokens.space.radius,
  overflowX: 'auto',
  scrollSnapType: 'x mandatory',
  scrollbarWidth: 'thin',
  ...focusRing(theme),
  [theme.breakpoints.up('md')]: { height: space.heroPhotoDesktop },
}))

export const Photo = styled('img')({
  flex: '0 0 100%',
  width: '100%',
  height: '100%',
  objectFit: 'cover',
  scrollSnapAlign: 'start',
})

// Phone: the cards under each other; desktop (mockup .grid3): side by side.
const DETAIL_COLUMNS = 3
const columns = (count: number) => `repeat(${String(count)}, minmax(0, 1fr))`

export const Details = styled('div')(({ theme }) => ({
  display: 'grid',
  alignItems: 'start',
  gap: theme.spacing(layout.section),
  gridTemplateColumns: columns(1),
  [theme.breakpoints.up('md')]: { gridTemplateColumns: columns(DETAIL_COLUMNS) },
}))

export const PlaceCard = styled(Card)(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.gap),
  minWidth: 0,
})) as typeof Card

export const MapFigure = styled('figure')(({ theme }) => ({
  margin: 0,
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(2),
}))

export const MapImage = styled('img')({
  display: 'block',
  width: '100%',
  height: space.mapImageHeight,
  borderRadius: tokens.space.radius,
  objectFit: 'cover',
})

export const Attribution = styled('a')(({ theme }) => ({
  ...theme.typography.legend,
  alignSelf: 'flex-end',
  display: 'inline-flex',
  alignItems: 'center',
  minHeight: tokens.space.minTarget,
  color: theme.vars.palette.text.secondary,
  ...focusRing(theme),
}))

export const PlaceRow = styled('div')(({ theme }) => ({
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
}))

export const Address = styled('address')({ fontStyle: 'normal', minWidth: 0, overflowWrap: 'anywhere' })

// Mockup .list .item as a link: icon and text, the accent tint on hover.
const rowLink = (theme: Theme) =>
  ({
    display: 'flex',
    alignItems: 'center',
    gap: theme.spacing(6),
    minHeight: space.listItemHeight,
    padding: theme.spacing(7, layout.card),
    ...theme.typography.body1,
    color: theme.vars.palette.text.primary,
    textDecoration: 'none',
    transition: `background-color ${String(tokens.motion.state)}ms ${tokens.motion.ease}`,
    '&:hover': { backgroundColor: theme.vars.palette.accentTint },
    '& > svg': { flex: '0 0 auto', color: theme.vars.palette.text.secondary },
    '&:focus-visible': {
      outline: `${px(space.focusRing)} solid ${theme.vars.palette.accentInk}`,
      outlineOffset: px(-space.focusRing * 2),
    },
  }) as const

export const ContactLink = styled('a')(({ theme }) => ({ ...rowLink(theme), overflowWrap: 'anywhere' }))

// Phone: the texts as list rows with a chevron; desktop: a row of text buttons (mockup .row.wrap .btn.text.sm).
export const TextLinks = styled(ListSurface)(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  [theme.breakpoints.up('md')]: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing(layout.gap),
    backgroundColor: 'transparent',
    boxShadow: 'none',
    overflow: 'visible',
    '& > * + *': { borderTop: 'none' },
  },
}))

export const TextLink = styled(Link)(({ theme }) => ({
  ...rowLink(theme),
  '& > span': { flex: 1 },
  [theme.breakpoints.up('md')]: {
    minHeight: tokens.space.minTarget,
    padding: theme.spacing(0, 8),
    borderRadius: space.controlRadius,
    ...theme.typography.subtitle1,
    color: theme.vars.palette.accentInk,
    '& > svg': { display: 'none' },
    ...focusRing(theme),
  },
}))
