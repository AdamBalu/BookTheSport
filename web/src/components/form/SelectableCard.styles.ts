import { type CSSObject, styled, type Theme } from '@mui/material/styles'

import { px } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'

const { space } = mockupTokens

type CardProps = { invalid?: boolean; flat?: boolean }

// A surface holding a hidden radio or checkbox: the accent tint on hover, tint and ring while its input is checked,
// the focus ring `focusOffset` away while the input has keyboard focus.
export const selectableStates = (theme: Theme, focusOffset: number): CSSObject => ({
  cursor: 'pointer',
  userSelect: 'none',
  transition: `background-color ${String(tokens.motion.state)}ms ${tokens.motion.ease}, box-shadow ${String(tokens.motion.state)}ms ${tokens.motion.ease}`,
  '&:hover': { backgroundColor: theme.vars.palette.accentTint },
  '&:has(input:checked)': {
    backgroundColor: theme.vars.palette.accentTint,
    boxShadow: `inset 0 0 0 ${px(space.ring)} ${theme.vars.palette.accentInk}`,
  },
  '&:has(input:focus-visible)': {
    outline: `${px(space.focusRing)} solid ${theme.vars.palette.accentInk}`,
    outlineOffset: px(focusOffset),
  },
})

// Mockup .card.tap.selectable: a whole card that settles into the accent tint with a ring when selected.
// flat: the canvas-filled card of a dialog (mockup .card.flat).
export const Card = styled('label', { shouldForwardProp: (prop) => prop !== 'invalid' && prop !== 'flat' })<CardProps>(
  ({ theme, invalid = false, flat = false }) => ({
    position: 'relative',
    display: 'flex',
    alignItems: 'center',
    gap: theme.spacing(5),
    padding: theme.spacing(8),
    borderRadius: tokens.space.radius,
    backgroundColor: flat ? theme.vars.palette.background.default : theme.vars.palette.background.paper,
    boxShadow: invalid
      ? `inset 0 0 0 ${px(space.ring)} ${theme.vars.palette.error.main}`
      : flat
        ? 'none'
        : theme.vars.palette.shadow.container,
    ...selectableStates(theme, space.focusRing),
    '&:has(input:disabled)': { opacity: space.disabledOpacity, pointerEvents: 'none' },
  }),
)

export const HiddenInput = styled('input')({
  position: 'absolute',
  opacity: 0,
  width: 1,
  height: 1,
  margin: 0,
})

// The check: square for consents (mockup .cu-consent .check), round for a single choice (mockup .check).
export const Check = styled('span', { shouldForwardProp: (prop) => prop !== 'round' })<{ round?: boolean }>(
  ({ theme, round = false }) => ({
    width: space.check,
    height: space.check,
    flex: '0 0 auto',
    borderRadius: round ? '50%' : space.checkRadius,
    border: `${px(space.ring)} solid ${theme.vars.palette.divider}`,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    color: theme.vars.palette.primary.contrastText,
    transition: `all ${String(tokens.motion.state)}ms ${tokens.motion.ease}`,
    '& svg': {
      fontSize: space.checkIcon,
      strokeWidth: 2.5,
      opacity: 0,
      transform: 'scale(0.5)',
      transition: 'inherit',
    },
    'input:checked ~ &': {
      backgroundColor: theme.vars.palette.primary.main,
      borderColor: theme.vars.palette.primary.main,
    },
    'input:checked ~ & svg': { opacity: 1, transform: 'none' },
  }),
)

export const Text = styled('span')(({ theme }) => ({
  ...theme.typography.caption,
  color: theme.vars.palette.text.primary,
  flex: 1,
  minWidth: 0,
}))
