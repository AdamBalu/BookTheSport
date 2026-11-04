import { ButtonBase } from '@mui/material'
import { styled } from '@mui/material/styles'

import { CentreHomeLink } from 'src/components/CentreHomeLink'
import { Shell, Sidebar, sidebarColumnFill, SideLinks } from 'src/components/SidebarShell.styles'

import { motion, ms, reducedMotionQuery } from './motion'
import { navItem } from './navItem'
import { StaffWho } from './StaffWho'
import { focusRing, layout, px } from './theme'
import { mockupTokens } from './tokens'

const { space } = mockupTokens

type Rail = { rail?: boolean }

const railProp = { shouldForwardProp: (prop: PropertyKey) => prop !== 'rail' }
const reducedMotion = `@media ${reducedMotionQuery}`

const railFade = {
  transition: `opacity ${ms(motion.state)} ${motion.ease}`,
  [reducedMotion]: { transition: 'none' },
}

// The sidebar's column takes the new width in the same move as the page beside it, so the page never runs under it.
export const StaffShell = styled(
  Shell,
  railProp,
)<Rail>(({ theme, rail = false }) => ({
  [theme.breakpoints.up('md')]: {
    gridTemplateColumns: `${px(rail ? space.sidebarRailWidth : space.sidebarWidth)} minmax(0, 1fr)`,
    ...sidebarColumnFill(theme, rail ? space.sidebarRailWidth : space.sidebarWidth),
    transition: ['grid-template-columns', 'background-size']
      .map((property) => `${property} ${ms(motion.state)} ${motion.ease}`)
      .join(', '),
    [reducedMotion]: { transition: 'none' },
  },
}))

type MoreBehind = { above?: boolean; below?: boolean }

const OWN_PROPS: readonly PropertyKey[] = ['rail', 'above', 'below']

const railFadeMask = ({ above = false, below = false }: MoreBehind) => {
  const fade = px(space.sidebarRailFade)
  const top = above ? `transparent, black ${fade}` : 'black'
  const bottom = below ? `black calc(100% - ${fade}), transparent` : 'black'
  return `linear-gradient(to bottom, ${top}, ${bottom})`
}

// A scrollbar would take the room of the rail's 44 px targets; a short window still scrolls, and the links fade out at
// the edge that has more behind it. A mask, so it needs no colour of its own and holds on either theme.
export const StaffSideLinks = styled(SideLinks, {
  shouldForwardProp: (prop) => !OWN_PROPS.includes(prop),
})<Rail & MoreBehind>(({ theme, rail = false, above, below }) => ({
  [theme.breakpoints.up('md')]: rail ? { scrollbarWidth: 'none', maskImage: railFadeMask({ above, below }) } : {},
}))

// On the rail the mark stays where it was and the whole 44 px is the target; a wide uploaded logo fits inside it.
export const SidebarLogo = styled(
  CentreHomeLink,
  railProp,
)<Rail>(({ theme, rail = false }) => ({
  [theme.breakpoints.up('md')]: {
    margin: theme.spacing(0, rail ? 0 : 3, 9),
    padding: theme.spacing(0, rail ? 3 : 0),
    '& .logo-name': { opacity: rail ? 0 : 1, ...railFade },
    ...(rail && {
      '& > span': { gap: 0 },
      // Folded to no width, a name that wraps would stand as a column of words.
      '& .logo-name': { width: 0, opacity: 0, whiteSpace: 'nowrap' },
      '& img': { maxWidth: space.logoMark },
    }),
  },
}))

// A link's or caption's words: they stay in the accessibility tree on the rail, where they fade and take no room.
export const NavLabel = styled(
  'span',
  railProp,
)<Rail>(({ rail = false }) => ({
  display: 'block',
  minWidth: 0,
  overflow: 'hidden',
  whiteSpace: 'nowrap',
  opacity: rail ? 0 : 1,
  ...railFade,
}))

// Mockup .ad-navcap: the "Nastavení" group label, in the desktop sidebar and the phone menu, not in the wrapping bar.
// On the rail a hairline holds its place, so the links under it do not move.
export const NavCaption = styled(
  'p',
  railProp,
)<Rail>(({ theme, rail = false }) => ({
  position: 'relative',
  margin: 0,
  ...theme.typography.groupLabel,
  color: theme.vars.palette.text.secondary,
  padding: theme.spacing(0, 6, 2),
  [theme.breakpoints.between('sm', 'md')]: { display: 'none' },
  '&::after': {
    content: '""',
    position: 'absolute',
    insetInline: theme.spacing(3),
    top: '50%',
    height: space.hairline,
    backgroundColor: theme.vars.palette.divider,
    opacity: rail ? 1 : 0,
    ...railFade,
  },
}))

// The sidebar's own control: a row like a link's, quieter, its arrow pointing where the sidebar will go.
export const NavToggle = styled(
  ButtonBase,
  railProp,
)<Rail>(({ theme, rail = false }) => ({
  ...navItem(theme),
  flex: '0 0 auto',
  justifyContent: 'flex-start',
  gap: theme.spacing(6),
  padding: theme.spacing(0, 6),
  color: theme.vars.palette.text.secondary,
  ...focusRing(theme),
  '& > svg': {
    flexShrink: 0,
    transform: rail ? 'rotate(180deg)' : 'none',
    transition: `transform ${ms(motion.state)} ${motion.ease}`,
    [reducedMotion]: { transition: 'none' },
  },
}))

// One row on a phone: only the centre's name gives way, so the menu button stays on screen with any name.
export const PhoneBar = styled(Sidebar)({
  flexWrap: 'nowrap',
  justifyContent: 'space-between',
  '& > button': { flex: '0 0 auto' },
})

// The phone menu's sidebar column: the links one per row, who is signed in below them.
export const PhoneMenuColumn = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.gap),
  '& nav': { flexDirection: 'column', flexWrap: 'nowrap' },
}))

export const PhoneMenuWho = styled(StaffWho)({ marginLeft: 0 })
