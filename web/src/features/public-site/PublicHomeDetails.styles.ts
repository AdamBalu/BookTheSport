import { styled, type Theme } from '@mui/material/styles'

import { focusRing, layout, px } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'
import { ListSurface } from 'src/components/ListSurface.styles'

import { desktopUp, wideUp } from './publicHome.media'

const { publicHome, space } = mockupTokens

const hairline = (theme: Theme, x: number, y: number) =>
  `inset ${px(x * space.hairline)} ${px(y * space.hairline)} 0 ${theme.vars.palette.divider}`

// Phone and tablet (mockup .list.ph-info-list): the hours, address and contacts as rows of one list card. From
// 1280 px (mockup .card.ph-info): one card, a column each, split by hairlines.
export const InfoCard = styled(ListSurface)(({ theme }) => ({
  gridArea: 'details',
  display: 'flex',
  flexDirection: 'column',
  [desktopUp]: {
    display: 'grid',
    gridAutoFlow: 'column',
    gridAutoColumns: 'minmax(0, 1fr)',
    marginTop: theme.spacing(layout.section * 2),
    padding: theme.spacing(12, 0),
    '& > * + *': { boxShadow: hairline(theme, 1, 0) },
    // The list's rounded first and last rows would bend the column hairlines.
    '& > :first-child, & > :last-child': { borderRadius: 0 },
  },
  [wideUp]: { padding: theme.spacing(14, 0) },
}))

export const InfoSection = styled('section')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  justifyContent: 'center',
  minWidth: 0,
  minHeight: space.listItemHeight,
  padding: theme.spacing(7, layout.card),
  [desktopUp]: { justifyContent: 'flex-start', gap: theme.spacing(layout.gap), padding: theme.spacing(0, 12) },
  [wideUp]: { padding: theme.spacing(0, 16) },
}))

// The phone draws each contact as its own list row; from 1280 px they are 44 px rows inside the contact column.
export const ContactSection = styled(InfoSection)(({ theme }) => ({
  padding: 0,
  '& > a + a': { boxShadow: hairline(theme, 0, 1) },
  [desktopUp]: {
    gap: 0,
    padding: theme.spacing(0, 12),
    '& > p': { marginBottom: theme.spacing(layout.gap) },
    '& > a + a': { boxShadow: 'none' },
  },
  [wideUp]: { padding: theme.spacing(0, 16) },
}))

export const InfoCaption = styled('p')(({ theme }) => ({
  ...theme.typography.caption,
  display: 'none',
  margin: 0,
  color: theme.vars.palette.text.secondary,
  [desktopUp]: { display: 'block' },
}))

export const PlaceRow = styled('div')(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  gap: theme.spacing(6),
  [desktopUp]: { alignItems: 'flex-start', gap: theme.spacing(8) },
}))

// Mockup .ph-map-s (56 px) on the phone, .ph-map (120 × 88) from 1280 px: the static map, cropped around the centre.
export const MapThumb = styled('img')({
  flex: '0 0 auto',
  display: 'block',
  width: publicHome.mapThumb,
  height: publicHome.mapThumb,
  borderRadius: publicHome.mapThumbRadius,
  objectFit: 'cover',
  [desktopUp]: { width: publicHome.mapWidthDesktop, height: publicHome.mapHeightDesktop },
})

// The address and "Navigovat" side by side on the phone, under each other from 1280 px.
export const PlaceText = styled('div')(({ theme }) => ({
  flex: 1,
  display: 'flex',
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
  minWidth: 0,
  [desktopUp]: {
    flexDirection: 'column',
    alignItems: 'flex-start',
    gap: theme.spacing(1),
    '& > .MuiButton-root': { marginLeft: theme.spacing(-6) },
  },
}))

export const Address = styled('address')({ flex: 1, fontStyle: 'normal', minWidth: 0, overflowWrap: 'anywhere' })

export const Attribution = styled('a')(({ theme }) => ({
  ...theme.typography.legend,
  alignSelf: 'flex-end',
  display: 'inline-flex',
  alignItems: 'center',
  minHeight: tokens.space.minTarget,
  color: theme.vars.palette.text.secondary,
  ...focusRing(theme),
  [desktopUp]: { alignSelf: 'flex-start' },
}))

// Mockup .list .item as a link on the phone, the quieter .ph-contact .item from 1280 px.
export const ContactLink = styled('a')(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  gap: theme.spacing(6),
  minHeight: space.listItemHeight,
  padding: theme.spacing(7, layout.card),
  ...theme.typography.body1,
  color: theme.vars.palette.text.primary,
  textDecoration: 'none',
  overflowWrap: 'anywhere',
  transition: `background-color ${String(tokens.motion.state)}ms ${tokens.motion.ease}`,
  '&:hover': { backgroundColor: theme.vars.palette.accentTint },
  '& > svg': { flex: '0 0 auto', color: theme.vars.palette.text.secondary },
  '&:focus-visible': {
    outline: `${px(space.focusRing)} solid ${theme.vars.palette.accentInk}`,
    outlineOffset: px(-space.focusRing * 2),
  },
  [desktopUp]: {
    minHeight: tokens.space.minTarget,
    margin: theme.spacing(0, -6),
    padding: theme.spacing(0, 6),
    borderRadius: space.controlRadius,
  },
}))
