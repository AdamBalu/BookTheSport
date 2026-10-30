import { InputBase } from '@mui/material'
import { styled } from '@mui/material/styles'

import { px } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'

const { space, hoursEditor } = mockupTokens

// Mockup .ad-cell: a 44 px cell on the canvas, tabular figures at the end (`centered`: .ad-cell.c), a muted "—"
// placeholder; the accent ring when focused, the error ring when invalid.
export const CellInput = styled(InputBase, { shouldForwardProp: (prop) => prop !== 'centered' })<{
  centered?: boolean
}>(({ theme, centered = false }) => ({
  height: space.controlHeight,
  minWidth: 0,
  borderRadius: hoursEditor.cellRadius,
  backgroundColor: theme.vars.palette.background.default,
  boxShadow: 'none',
  paddingInline: theme.spacing(6),
  ...theme.typography.subtitle1,
  transition: `background-color ${String(tokens.motion.state)}ms ${tokens.motion.ease}, box-shadow ${String(tokens.motion.state)}ms ${tokens.motion.ease}`,
  '& input': { textAlign: centered ? 'center' : 'right', fontVariantNumeric: 'tabular-nums' },
  '& input::placeholder': {
    color: theme.vars.palette.text.secondary,
    fontWeight: tokens.type.body.weight,
    opacity: 1,
  },
  '&:hover': { backgroundColor: theme.vars.palette.accentTint },
  '&.Mui-focused': {
    backgroundColor: theme.vars.palette.background.paper,
    boxShadow: `inset 0 0 0 ${px(space.ring)} ${theme.vars.palette.primary.main}`,
  },
  '&.Mui-error': { boxShadow: `inset 0 0 0 ${px(space.ring)} ${theme.vars.palette.error.main}` },
  '&.Mui-disabled': { opacity: space.disabledOpacity },
  [theme.breakpoints.up('sm')]: { minWidth: hoursEditor.cellMinWidth },
  // A wide table cell keeps the input at its end, under the column's end-aligned name.
  [theme.breakpoints.up('xl')]: {
    display: 'flex',
    width: '100%',
    maxWidth: hoursEditor.cellMaxWidth,
    marginLeft: 'auto',
  },
}))
