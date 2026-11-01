import { Link } from 'react-router'
import { ButtonBase, Typography } from '@mui/material'
import { PopoverPaper } from '@mui/material/Popover'
import { styled } from '@mui/material/styles'

import { ChevronDownIcon } from 'src/components/icons/icons'
import { Track } from 'src/components/SegmentedControl.styles'

import { RAIL } from './CustomerSideNav.styles'
import { enterAnimation, fadeEnter, motion, ms, reducedMotionQuery } from './motion'
import { navItem } from './navItem'
import { focusRing, layout, px } from './theme'
import { mockupTokens, tokens } from './tokens'

const { customerNav, space } = mockupTokens

// Gives way first when the bar runs short, well before the centre's name: the e-mail truncates down to the width the
// figure needs. The section links never shrink.
export const BarAccountButton = styled(ButtonBase)(({ theme }) => ({
  ...navItem(theme),
  flex: `0 ${String(customerNav.accountShrink)} auto`,
  // Avatar, the figure's width and the chevron, with the two gaps and the side padding below.
  minWidth: `calc(${px(space.avatar + customerNav.accountMinWidth + space.chevron)} + ${theme.spacing(13)})`,
  gap: theme.spacing(4),
  padding: theme.spacing(0, 3, 0, 2),
  ...focusRing(theme),
  '&[aria-expanded="true"]': { backgroundColor: theme.vars.palette.accentTint },
}))

export const BarWho = styled('span')({
  display: 'block',
  flex: '0 1 auto',
  minWidth: customerNav.accountMinWidth,
  maxWidth: customerNav.accountMaxWidth,
  overflow: 'hidden',
  textAlign: 'left',
})

export const Email = styled('span')(({ theme }) => ({
  display: 'block',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
  ...theme.typography.caption,
  color: theme.vars.palette.text.secondary,
}))

// Holds its line while the read is on its way, so the figure arrives without moving anything.
export const Figure = styled('span')(({ theme }) => ({
  display: 'block',
  minHeight: `${String(tokens.type.label.lineHeight)}em`,
  whiteSpace: 'nowrap',
  ...theme.typography.subtitle1,
  fontVariantNumeric: 'tabular-nums',
  color: theme.vars.palette.text.primary,
}))

export const FigureValue = styled('span')(fadeEnter())

export const Chevron = styled(ChevronDownIcon)(({ theme }) => ({
  flexShrink: 0,
  fontSize: space.chevron,
  color: theme.vars.palette.text.secondary,
  transition: `transform ${ms(motion.state)} ${motion.ease}`,
  '[aria-expanded="true"] > &': { transform: 'rotate(180deg)' },
  [`${RAIL} &`]: { display: 'none' },
  [`@media ${reducedMotionQuery}`]: { transition: 'none' },
}))

// The raised surface comes from the theme's MuiPopover; a shorter entrance than a surface's, as it opens on every use.
export const MenuPaper = styled(PopoverPaper)(({ theme }) => ({
  width: customerNav.accountMenuWidth,
  padding: theme.spacing(layout.card),
  '&[data-placement="bar"]': { marginTop: theme.spacing(3) },
  '&[data-placement="side"]': { marginLeft: theme.spacing(8) },
  ...enterAnimation(motion.rise, 0, customerNav.accountMenuEnter),
}))

export const MenuRoot = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(6),
  outline: 'none',
}))

export const MenuEmail = styled(Typography)({ overflowWrap: 'anywhere' }) as typeof Typography

export const MenuGroup = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(2),
}))

// Three segments in the menu's width: the segments' own side padding is what gives.
export const CompactTrack = styled(Track)(({ theme }) => ({
  '& > .MuiButtonBase-root': { flex: '1 1 auto', paddingInline: theme.spacing(3), gap: theme.spacing(2) },
}))

export const MenuLink = styled(Link)(({ theme }) => ({
  ...navItem(theme),
  gap: theme.spacing(4),
  paddingInline: theme.spacing(4),
  ...focusRing(theme),
}))
