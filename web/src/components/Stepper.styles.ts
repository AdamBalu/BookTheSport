import { styled } from '@mui/material/styles'

import { px } from 'src/app/theme'
import { tokens } from 'src/app/tokens'

import { Button } from './Button'

export const Row = styled('div')(({ theme }) => ({ display: 'flex', alignItems: 'center', gap: theme.spacing(6) }))

// Mockup .btn.secondary.sm inside a card: a 44 px square on the canvas fill.
export const StepButton = styled(Button)(({ theme }) => ({
  width: px(tokens.space.minTarget),
  minWidth: px(tokens.space.minTarget),
  paddingInline: 0,
  backgroundColor: theme.vars.palette.background.default,
  color: theme.vars.palette.text.primary,
  boxShadow: theme.vars.palette.shadow.control,
  '&:hover': { backgroundColor: theme.vars.palette.accentTint, boxShadow: theme.vars.palette.shadow.control },
}))
