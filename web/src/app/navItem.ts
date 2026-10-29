import { mockupTokens, tokens } from './tokens'

import type { CSSObject, Theme } from '@mui/material/styles'

// A navigation entry of the shells (mockup .cd-nav a, .sidebar a): tint on hover, tint + strong accent when current.
export const navItem = (theme: Theme): CSSObject => ({
  display: 'flex',
  alignItems: 'center',
  height: tokens.space.minTarget,
  borderRadius: mockupTokens.space.controlRadius,
  color: theme.vars.palette.text.primary,
  textDecoration: 'none',
  ...theme.typography.subtitle1,
  whiteSpace: 'nowrap',
  transition: `background-color ${String(tokens.motion.state)}ms ${tokens.motion.ease}`,
  '&:hover': { backgroundColor: theme.vars.palette.accentTint },
  '&.active': { backgroundColor: theme.vars.palette.accentTint, color: theme.vars.palette.accentStrong },
})
