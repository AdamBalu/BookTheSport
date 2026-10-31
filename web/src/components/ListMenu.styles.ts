import { Menu } from '@mui/material'
import { styled } from '@mui/material/styles'

import { layout, px } from 'src/app/theme'
import { mockupTokens } from 'src/app/tokens'

const { space } = mockupTokens

// Mockup .pop holding a .list: a menu as wide as the mockup draws it, 56 px rows split by hairlines.
export const ListMenu = styled(Menu, { shouldForwardProp: (prop) => prop !== 'menuWidth' })<{ menuWidth: number }>(
  ({ theme, menuWidth }) => ({
    '& .MuiPaper-root': { width: menuWidth },
    '& .MuiList-root': { padding: theme.spacing(3) },
    '& .MuiMenuItem-root': {
      minHeight: space.listItemHeight,
      padding: theme.spacing(7, layout.card),
      gap: theme.spacing(6),
      ...theme.typography.body1,
      whiteSpace: 'normal',
    },
    '& .MuiMenuItem-root + .MuiMenuItem-root': {
      borderTop: `${px(space.hairline)} solid ${theme.vars.palette.divider}`,
    },
  }),
)

// Mockup .pop-h: what the menu is about, above its items.
export const ListMenuHead = styled('li')(({ theme }) => ({
  listStyle: 'none',
  padding: theme.spacing(4, layout.card),
}))
