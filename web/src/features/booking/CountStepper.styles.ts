import { ButtonBase } from '@mui/material'
import { styled } from '@mui/material/styles'

import { pressable } from 'src/app/motion'
import { focusRing, layout } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'

const { booking, space } = mockupTokens

export const Stepper = styled('div')(({ theme }) => ({
  flex: '1 1 100%',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: theme.spacing(layout.gap),
  [theme.breakpoints.up('md')]: { flex: '0 0 auto' },
}))

export const Controls = styled('div')({ display: 'flex', alignItems: 'center' })

// Mockup .btn.secondary.sm squares around the count: 44 px, paper with the card shadow.
export const StepButton = styled(ButtonBase)(({ theme }) => ({
  width: tokens.space.minTarget,
  height: tokens.space.minTarget,
  borderRadius: space.controlRadius,
  backgroundColor: theme.vars.palette.background.paper,
  boxShadow: theme.vars.palette.shadow.card,
  color: theme.vars.palette.text.primary,
  ...pressable(),
  '&:hover': { backgroundColor: theme.vars.palette.accentTint },
  '&.Mui-disabled': { opacity: space.disabledOpacity },
  '& svg': { fontSize: booking.tickIcon },
  ...focusRing(theme),
}))

export const Value = styled('output')(({ theme }) => ({
  minWidth: booking.stepperValue,
  textAlign: 'center',
  ...theme.typography.h2,
  fontVariantNumeric: 'tabular-nums',
}))
