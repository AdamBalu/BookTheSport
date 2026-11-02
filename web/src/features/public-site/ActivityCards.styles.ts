import { Card } from '@mui/material'
import { styled, type Theme } from '@mui/material/styles'

import { layout } from 'src/app/theme'
import { mockupTokens } from 'src/app/tokens'
import { StaggerGroup } from 'src/components/motion/StaggerGroup'
import { TapCardLink } from 'src/components/TapCardLink'

import { desktopUp, tabletUp, wideUp } from './publicHome.media'

const { publicHome, space } = mockupTokens

const muted = { shouldForwardProp: (prop: string) => prop !== 'muted' && prop !== 'roomy' }

// Mockup .ph-booking: "Rezervovat" and the tiles, a gap under the description from 1280 px.
export const Section = styled('section')(({ theme }) => ({
  gridArea: 'booking',
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.gap),
  minWidth: 0,
  [desktopUp]: { marginTop: theme.spacing(layout.section + layout.gap) },
}))

export const Heading = styled('h2')(({ theme }) => ({
  ...theme.typography.h2,
  margin: 0,
  [wideUp]: { ...theme.typography.h1 },
}))

// Mockup .ph-sports: one column on the phone, two from the tablet on.
export const Tiles = styled(StaggerGroup)(({ theme }) => ({
  display: 'grid',
  gap: theme.spacing(layout.gap),
  gridTemplateColumns: 'minmax(0, 1fr)',
  [tabletUp]: { gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' },
  [desktopUp]: { flex: '1 1 auto', gap: theme.spacing(layout.section) },
}))

// Mockup .ph-sport: the icon, the name with its courts over today's availability, and the chevron; taller per size.
const tileLayout = (theme: Theme) =>
  ({
    display: 'grid',
    gridTemplateColumns: 'auto minmax(0, 1fr) auto',
    alignItems: 'center',
    columnGap: theme.spacing(layout.card),
    minHeight: publicHome.tileHeight,
    [desktopUp]: {
      minHeight: publicHome.tileHeightDesktop,
      padding: theme.spacing(10),
    },
    [wideUp]: {
      minHeight: publicHome.tileHeightWide,
      padding: theme.spacing(12),
    },
  }) as const

// The odd count's last tile takes the whole row, so no half row stays empty; one sport is that tile alone.
export const Tile = styled(TapCardLink, { shouldForwardProp: (prop) => prop !== 'wide' })<{ wide: boolean }>(
  ({ theme, wide }) => ({
    ...tileLayout(theme),
    ...(wide && { gridColumn: '1 / -1' }),
    '& > svg': { color: theme.vars.palette.text.secondary },
  }),
)

// A tile with nowhere to go: a product the desk sells (G-CM5).
export const StaticTile = styled(Card, { shouldForwardProp: (prop) => prop !== 'wide' })<{ wide: boolean }>(
  ({ theme, wide }) => ({
    ...tileLayout(theme),
    ...(wide && { gridColumn: '1 / -1' }),
  }),
)

// On a phone a tile's two lines of text make it this tall, over its least height.
export const SkeletonTile = styled(Card)(({ theme }) => ({
  ...tileLayout(theme),
  minHeight: publicHome.tileHeightSkeleton,
}))

const iconBox = {
  width: publicHome.tileIcon,
  height: publicHome.tileIcon,
  borderRadius: space.controlRadius,
  [desktopUp]: { width: publicHome.tileIconDesktop, height: publicHome.tileIconDesktop },
  [wideUp]: {
    width: publicHome.tileIconWide,
    height: publicHome.tileIconWide,
    borderRadius: publicHome.tileIconRadiusWide,
  },
} as const

// One or two sports fill the height beside the photo, so their tiles carry a larger icon.
const roomyIconBox = {
  [desktopUp]: { width: publicHome.tileIconRoomy, height: publicHome.tileIconRoomy },
  [wideUp]: {
    width: publicHome.tileIconRoomyWide,
    height: publicHome.tileIconRoomyWide,
    borderRadius: publicHome.tileIconRadiusWide,
  },
  '& > svg': {
    [desktopUp]: { fontSize: publicHome.tileGlyphRoomy },
    [wideUp]: { fontSize: publicHome.tileGlyphRoomyWide },
  },
} as const

// Mockup .ph-ico: the accent on its tint; muted (.off) when the sport is full or closed today.
export const TileIcon = styled(
  'span',
  muted,
)<{ muted: boolean; roomy: boolean }>(({ theme, muted: off, roomy }) => ({
  ...iconBox,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  backgroundColor: off ? theme.vars.palette.stripe : theme.vars.palette.accentTint,
  color: off ? theme.vars.palette.text.secondary : theme.vars.palette.accentStrong,
  '& > svg': { fontSize: publicHome.tileGlyph, [wideUp]: { fontSize: publicHome.tileGlyphWide } },
  ...(roomy && roomyIconBox),
}))

export const SkeletonIcon = styled('span')({ ...iconBox, display: 'flex', '& > *': { borderRadius: 'inherit' } })

export const TileText = styled('span')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(1),
  minWidth: 0,
  overflowWrap: 'anywhere',
}))

export const TileTop = styled('span')(({ theme }) => ({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'baseline',
  columnGap: theme.spacing(4),
}))

export const TileName = styled('span')(({ theme }) => ({
  ...theme.typography.h2,
  [wideUp]: { ...theme.typography.h1 },
}))

// Mockup .ph-go: a product's price, and its chevron when the tile opens something.
export const TileEnd = styled('span')(({ theme }) => ({
  ...theme.typography.subtitle1,
  display: 'inline-flex',
  alignItems: 'center',
  gap: theme.spacing(3),
  fontVariantNumeric: 'tabular-nums',
  whiteSpace: 'nowrap',
  '& > svg': { color: theme.vars.palette.text.secondary },
}))

// Mockup .ph-avail: a green dot and "Dnes N volných", or the muted dot with "Dnes plno" / "Dnes zavřeno".
export const Availability = styled(
  'span',
  muted,
)<{ muted: boolean }>(({ theme, muted: off }) => ({
  ...theme.typography.subtitle1,
  display: 'inline-flex',
  alignItems: 'center',
  gap: theme.spacing(3),
  fontVariantNumeric: 'tabular-nums',
  color: off ? theme.vars.palette.text.secondary : theme.vars.palette.text.primary,
  '&::before': {
    content: '""',
    flex: '0 0 auto',
    width: publicHome.availabilityDot,
    height: publicHome.availabilityDot,
    borderRadius: '50%',
    backgroundColor: off ? theme.vars.palette.text.secondary : theme.vars.palette.success.main,
    opacity: off ? publicHome.mutedDotOpacity : 1,
  },
}))
