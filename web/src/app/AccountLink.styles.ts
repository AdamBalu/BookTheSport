import { NavLink } from 'react-router'
import { styled } from '@mui/material/styles'

import { fadeEnter } from './motion'
import { navItem } from './navItem'
import { focusRing, px } from './theme'
import { mockupTokens, tokens } from './tokens'

const { customerNav, space } = mockupTokens

// Gives way first when the bar runs short, well before the centre's name: the name truncates down to the width the
// figure needs. The section links never shrink.
export const Entry = styled(NavLink)(({ theme }) => ({
  ...navItem(theme),
  flex: `0 ${String(customerNav.accountShrink)} auto`,
  // Avatar and the figure's width, with the gap and the side padding below.
  minWidth: `calc(${px(space.avatar + customerNav.accountMinWidth)} + ${theme.spacing(10)})`,
  gap: theme.spacing(4),
  padding: theme.spacing(0, 4, 0, 2),
  ...focusRing(theme),
}))

export const Who = styled('span')({
  display: 'block',
  flex: '0 1 auto',
  minWidth: customerNav.accountMinWidth,
  maxWidth: customerNav.accountMaxWidth,
  overflow: 'hidden',
  textAlign: 'left',
})

export const Name = styled('span')(({ theme }) => ({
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
}))

export const FigureValue = styled('span')(fadeEnter())
