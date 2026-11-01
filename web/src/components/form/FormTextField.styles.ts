import { InputBase, Typography } from '@mui/material'
import { styled } from '@mui/material/styles'

import { layout, px } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'
import { visuallyHidden } from 'src/components/visuallyHidden'

const { space } = mockupTokens

export const Field = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(3),
  minWidth: 0,
  [theme.breakpoints.up('xl')]: { maxWidth: space.fieldMaxWidth },
}))

// Mockup .field label: a small muted label above the input; srOnly keeps it for assistive technology only (an
// input the mockup labels by its group, e.g. the subdomain under "Adresa rezervací").
export const Label = styled('label', { shouldForwardProp: (prop) => prop !== 'srOnly' })<{ srOnly?: boolean }>(
  ({ theme, srOnly = false }) => ({
    ...theme.typography.caption,
    fontWeight: tokens.type.label.weight,
    color: theme.vars.palette.text.secondary,
    ...(srOnly && visuallyHidden),
  }),
)

// Mockup .py-lab: a stacked field's label, with its save status at the end of the line.
export const LabelLine = styled('div')(({ theme }) => ({
  position: 'relative',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: theme.spacing(layout.gap / 2),
  minHeight: mockupTokens.company.labelLine,
}))

// onSurface: an input on a white card or dialog takes the canvas fill so its edge reads (mockup .card .input).
// A multiline input is the mockup .ad-text (132 px, the dialog's .tall 260 px); a leading icon sits muted (.input-wrap).
export const Input = styled(InputBase, { shouldForwardProp: (prop) => prop !== 'onSurface' })<{ onSurface: boolean }>(
  ({ theme, onSurface }) => ({
    ...(onSurface && { backgroundColor: theme.vars.palette.background.default, boxShadow: 'none' }),
    '&.Mui-focused': {
      backgroundColor: theme.vars.palette.background.paper,
      boxShadow: `inset 0 0 0 ${px(space.ring)} ${theme.vars.palette.accentInk}`,
    },
    '&.Mui-error': { boxShadow: `inset 0 0 0 ${px(space.ring)} ${theme.vars.palette.error.main}` },
    '&.MuiInputBase-adornedStart': { gap: theme.spacing(layout.gap / 2) },
    '& > svg': { flexShrink: 0, color: theme.vars.palette.text.secondary },
    '&.MuiInputBase-multiline': {
      height: 'auto',
      minHeight: px(mockupTokens.editor.textareaHeight),
      alignItems: 'flex-start',
      padding: theme.spacing(7, layout.card),
      lineHeight: tokens.type.body.lineHeight,
    },
    '&.MuiInputBase-multiline[data-size="tall"]': { minHeight: px(mockupTokens.editor.textareaTallHeight) },
  }),
)

export const Footer = styled('div')(({ theme }) => ({
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'flex-start',
  gap: theme.spacing(layout.gap),
}))

export const ErrorText = styled('span')(({ theme }) => ({
  ...theme.typography.caption,
  fontWeight: tokens.type.label.weight,
  color: theme.vars.palette.error.main,
}))

// Mockup .ad-count: the character count at the field's end, in tabular figures.
export const Count = styled(Typography)({
  marginLeft: 'auto',
  fontVariantNumeric: 'tabular-nums',
  whiteSpace: 'nowrap',
})

// Mockup .input-wrap .unit: the muted unit at the end of a number field ("Kč").
export const Unit = styled('span')(({ theme }) => ({
  flexShrink: 0,
  marginLeft: theme.spacing(layout.gap / 2),
  color: theme.vars.palette.text.secondary,
}))
