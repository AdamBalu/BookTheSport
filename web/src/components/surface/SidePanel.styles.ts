import { Drawer } from '@mui/material'
import { styled } from '@mui/material/styles'

import { layout, px } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'

// Mockup .py-drawer: the raised panel at the right edge.
export const Panel = styled(Drawer)(({ theme }) => ({
  '& .MuiDrawer-paper': {
    width: mockupTokens.dailyPayments.drawerWidth,
    maxWidth: '100%',
    gap: theme.spacing(layout.section),
    padding: theme.spacing(layout.section, layout.section + layout.gap / 2),
    borderRadius: `${px(tokens.space.radiusContainer)} 0 0 ${px(tokens.space.radiusContainer)}`,
    backgroundColor: theme.vars.palette.raised,
    backgroundImage: 'none',
    boxShadow: theme.vars.palette.shadow.raised,
  },
}))

export const PanelHead = styled('div')(({ theme }) => ({
  display: 'flex',
  alignItems: 'flex-start',
  justifyContent: 'space-between',
  gap: theme.spacing(layout.gap),
}))
