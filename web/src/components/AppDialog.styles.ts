import { Button, Dialog } from '@mui/material'
import { styled } from '@mui/material/styles'

import { layout } from 'src/app/theme'
import { mockupTokens } from 'src/app/tokens'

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

// Mockup .dialog .btn.secondary: the canvas fill on the white dialog, the accent tint on hover.
export const SecondaryButton = styled(Button)(({ theme }) => ({
  backgroundColor: theme.vars.palette.background.default,
  color: theme.vars.palette.text.primary,
  '&:hover': { backgroundColor: theme.vars.palette.accentTint },
}))

export const WideDialog = styled(Dialog)({ '& .MuiDialog-paper': { maxWidth: mockupTokens.editor.textDialogWidth } })
