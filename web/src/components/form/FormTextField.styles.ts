import { InputBase } from '@mui/material'
import { styled } from '@mui/material/styles'

import { px } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'

export const Field = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(3),
  minWidth: 0,
}))

// Mockup .field label: a small muted label above the input.
export const Label = styled('label')(({ theme }) => ({
  ...theme.typography.caption,
  fontWeight: tokens.type.label.weight,
  color: theme.vars.palette.text.secondary,
}))

// onSurface: an input on a white card or dialog takes the canvas fill so its edge reads (mockup .card .input).
export const Input = styled(InputBase, { shouldForwardProp: (prop) => prop !== 'onSurface' })<{ onSurface: boolean }>(
  ({ theme, onSurface }) => ({
    ...(onSurface && { backgroundColor: theme.vars.palette.background.default, boxShadow: 'none' }),
    '&.Mui-focused': {
      backgroundColor: theme.vars.palette.background.paper,
      boxShadow: `inset 0 0 0 ${px(mockupTokens.space.ring)} ${theme.vars.palette.primary.main}`,
    },
    '&.Mui-error': { boxShadow: `inset 0 0 0 ${px(mockupTokens.space.ring)} ${theme.vars.palette.error.main}` },
  }),
)

export const ErrorText = styled('span')(({ theme }) => ({
  ...theme.typography.caption,
  fontWeight: tokens.type.label.weight,
  color: theme.vars.palette.error.main,
}))
