import { NavLink } from 'react-router'
import { ButtonBase } from '@mui/material'
import { keyframes, styled } from '@mui/material/styles'

import { motion, ms, reducedMotionQuery } from 'src/app/motion'
import { navItem } from 'src/app/navItem'
import { px } from 'src/app/theme'
import { mockupTokens } from 'src/app/tokens'

// Opaque and above the sidebar, so the rail's edge does not run across it. It lets the pointer through to the rail's
// own item under the icon; only the label's action takes the pointer, so the item stays what is hovered and clicked there.
export const GrownShape = styled('div', { shouldForwardProp: (prop) => prop !== 'muted' })<{ muted?: boolean }>(
  ({ theme, muted = false }) => ({
    ...navItem(theme),
    position: 'fixed',
    zIndex: theme.zIndex.appBar,
    width: 'max-content',
    overflow: 'hidden',
    pointerEvents: 'none',
    backgroundColor: theme.vars.palette.accentTint,
    boxShadow: theme.vars.palette.shadow.card,
    transition: 'none',
    ...(muted && { color: theme.vars.palette.text.secondary }),
    '&:has(a.active)': { color: theme.vars.palette.accentStrong },
    '&[data-focus="true"]': {
      outline: `${px(mockupTokens.space.focusRing)} solid ${theme.vars.palette.accentInk}`,
      outlineOffset: px(mockupTokens.space.focusRing),
    },
  }),
)

export const GrownIcon = styled('span')({ display: 'flex', flex: '0 0 auto', alignItems: 'center' })

const grow = keyframes`from { grid-template-columns: minmax(0, 0fr); }`

// Grid columns animate to the label's own width. This part stays mounted from item to item, so the growth plays once,
// on opening, and another item's label simply takes its place.
export const GrownLabel = styled('span')({
  display: 'grid',
  gridTemplateColumns: 'minmax(0, 1fr)',
  alignSelf: 'stretch',
  animation: `${grow} ${ms(motion.pageEnter)} ${motion.ease} backwards`,
  [`@media ${reducedMotionQuery}`]: { animation: 'none' },
})

const action = {
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'flex-start',
  justifyContent: 'center',
  minWidth: 0,
  overflow: 'hidden',
  whiteSpace: 'nowrap',
  pointerEvents: 'auto',
  color: 'inherit',
  font: 'inherit',
  textDecoration: 'none',
} as const

export const GrownLink = styled(NavLink)(({ theme }) => ({ ...action, paddingInline: theme.spacing(6) }))

export const GrownButton = styled(ButtonBase)(({ theme }) => ({ ...action, paddingInline: theme.spacing(6) }))
