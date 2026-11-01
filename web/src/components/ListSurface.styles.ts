import { Link } from 'react-router'
import { ButtonBase } from '@mui/material'
import { styled, type Theme } from '@mui/material/styles'

import { layout, px } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'

const { space } = mockupTokens

// Mockup .list: rows on one paper surface, separated by hairlines. The hairline is an inset shadow, not a border:
// ButtonBase rows reset `border`, and a selected row's ring replaces it instead of sitting under it.
export const ListSurface = styled('div')(({ theme }) => ({
  borderRadius: tokens.space.radius,
  backgroundColor: theme.vars.palette.background.paper,
  boxShadow: theme.vars.palette.shadow.container,
  overflow: 'hidden',
  '& > * + *': { boxShadow: `inset 0 ${px(space.hairline)} 0 ${theme.vars.palette.divider}` },
  '& > :has(input:checked:not(.MuiSwitch-input)) + *': { boxShadow: 'none' },
  '& > :first-child': { borderTopLeftRadius: 'inherit', borderTopRightRadius: 'inherit' },
  '& > :last-child': { borderBottomLeftRadius: 'inherit', borderBottomRightRadius: 'inherit' },
}))

const itemBase = {
  display: 'flex',
  alignItems: 'center',
  minHeight: space.listItemHeight,
  width: '100%',
} as const

export const ListRow = styled('div')(({ theme }) => ({
  ...itemBase,
  gap: theme.spacing(6),
  padding: theme.spacing(1, 2, 1, layout.card),
}))

// A row button's shape in a skeleton: its padding, with nothing to press.
export const ListRowBone = styled('div')(({ theme }) => ({
  ...itemBase,
  justifyContent: 'flex-start',
  gap: theme.spacing(6),
  padding: theme.spacing(7, layout.card),
}))

const rowAction = (theme: Theme) =>
  ({
    ...itemBase,
    justifyContent: 'flex-start',
    gap: theme.spacing(6),
    padding: theme.spacing(7, layout.card),
    ...theme.typography.body1,
    textAlign: 'left',
    transition: `background-color ${String(tokens.motion.state)}ms ${tokens.motion.ease}`,
    '&:hover': { backgroundColor: theme.vars.palette.accentTint },
    '& > svg': { color: theme.vars.palette.text.secondary },
    '&.Mui-focusVisible, &:focus-visible': {
      outline: `${px(space.focusRing)} solid ${theme.vars.palette.accentInk}`,
      outlineOffset: px(-space.focusRing * 2),
    },
  }) as const

export const ListRowButton = styled(ButtonBase)(({ theme }) => rowAction(theme))

export const ListRowLink = styled(Link)(({ theme }) => ({
  ...rowAction(theme),
  color: theme.vars.palette.text.primary,
  textDecoration: 'none',
}))
