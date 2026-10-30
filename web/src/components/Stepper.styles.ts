import { Button } from '@mui/material'
import { styled } from '@mui/material/styles'

import { px } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'

const { space } = mockupTokens

export const Row = styled('div')(({ theme }) => ({ display: 'flex', alignItems: 'center', gap: theme.spacing(6) }))

// Mockup .btn.secondary.sm inside a card: a 44 px square on the canvas fill.
export const StepButton = styled(Button)(({ theme }) => ({
  width: px(tokens.space.minTarget),
  minWidth: px(tokens.space.minTarget),
  paddingInline: 0,
  backgroundColor: theme.vars.palette.background.default,
  color: theme.vars.palette.text.primary,
  '&:hover': { backgroundColor: theme.vars.palette.accentTint },
  '&.Mui-disabled': {
    backgroundColor: theme.vars.palette.background.default,
    color: theme.vars.palette.text.primary,
    opacity: space.disabledOpacity,
  },
}))
