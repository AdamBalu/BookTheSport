import { styled } from '@mui/material/styles'

import { px } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'

const { space } = mockupTokens

// Mockup .card.tap.selectable: a whole-card checkbox that settles into the accent tint with a ring when selected.
export const Card = styled('label', { shouldForwardProp: (prop) => prop !== 'invalid' })<{ invalid: boolean }>(
  ({ theme, invalid }) => ({
    display: 'flex',
    alignItems: 'center',
    gap: theme.spacing(5),
    padding: theme.spacing(8),
    borderRadius: tokens.space.radius,
    backgroundColor: theme.vars.palette.background.paper,
    boxShadow: invalid
      ? `inset 0 0 0 ${px(space.ring)} ${theme.vars.palette.error.main}`
      : theme.vars.palette.shadow.card,
    cursor: 'pointer',
    userSelect: 'none',
    transition: `background-color ${String(tokens.motion.state)}ms ${tokens.motion.ease}, box-shadow ${String(tokens.motion.state)}ms ${tokens.motion.ease}`,
    '&:hover': { backgroundColor: theme.vars.palette.accentTint },
    '&:has(input:checked)': {
      backgroundColor: theme.vars.palette.accentTint,
      boxShadow: `inset 0 0 0 ${px(space.ring)} ${theme.vars.palette.primary.main}`,
    },
    '&:has(input:focus-visible)': {
      outline: `${px(space.focusRing)} solid ${theme.vars.palette.primary.main}`,
      outlineOffset: px(space.focusRing),
    },
  }),
)

export const HiddenInput = styled('input')({
  position: 'absolute',
  opacity: 0,
  width: 1,
  height: 1,
  margin: 0,
})

// The square check of the consent cards (mockup .cu-consent .check).
export const Check = styled('span')(({ theme }) => ({
  width: space.check,
  height: space.check,
  flex: '0 0 auto',
  borderRadius: space.checkRadius,
  border: `${px(space.ring)} solid ${theme.vars.palette.divider}`,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  color: theme.vars.palette.primary.contrastText,
  transition: `all ${String(tokens.motion.state)}ms ${tokens.motion.ease}`,
  '& svg': { fontSize: space.checkIcon, strokeWidth: 2.5, opacity: 0, transform: 'scale(0.5)', transition: 'inherit' },
  'input:checked + &': {
    backgroundColor: theme.vars.palette.primary.main,
    borderColor: theme.vars.palette.primary.main,
  },
  'input:checked + & svg': { opacity: 1, transform: 'none' },
}))

export const Text = styled('span')(({ theme }) => ({
  ...theme.typography.caption,
  color: theme.vars.palette.text.primary,
  flex: 1,
  minWidth: 0,
}))
