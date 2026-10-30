import { Button, Dialog } from '@mui/material'
import { styled } from '@mui/material/styles'

import { layout } from 'src/app/theme'

// Mockup .dialog: the title row, the content and the actions 20 px apart (the paper itself is themed).
export const Surface = styled('form')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.section),
  padding: theme.spacing(12),
}))

export const Header = styled('div')(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: theme.spacing(layout.gap),
  margin: theme.spacing(-3, -3, 0, 0),
}))

export const Actions = styled('div')(({ theme }) => ({
  display: 'flex',
  justifyContent: 'flex-end',
  gap: theme.spacing(layout.gap),
}))

// Mockup .row with .grow after the first button: the destructive action alone at the footer's start.
export const ExtraAction = styled('div')({ display: 'flex', marginRight: 'auto' })

// Mockup .dialog .btn.secondary: the canvas fill on the white dialog, the accent tint on hover.
export const SecondaryButton = styled(Button)(({ theme }) => ({
  backgroundColor: theme.vars.palette.background.default,
  color: theme.vars.palette.text.primary,
  '&:hover': { backgroundColor: theme.vars.palette.accentTint },
}))

// Mockup .dialog .btn.danger: the canvas fill in the danger colour, the danger tint on hover (Odebrat, Smazat).
export const DangerButton = styled(Button)(({ theme }) => ({
  backgroundColor: theme.vars.palette.background.default,
  color: theme.vars.palette.error.main,
  '&:hover': { backgroundColor: theme.vars.palette.dangerTint },
}))

// A dialog whose width the mockup sets itself (.dialog style="width:…"); without one the theme's 520 px.
export const Frame = styled(Dialog, { shouldForwardProp: (prop) => prop !== 'paperWidth' })<{ paperWidth?: number }>(
  ({ paperWidth }) => (paperWidth === undefined ? {} : { '& .MuiDialog-paper': { maxWidth: paperWidth } }),
)
