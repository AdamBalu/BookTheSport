import { MaterialDesignContent } from 'notistack'
import { styled } from '@mui/material/styles'

import { layout } from './theme'
import { tokens } from './tokens'

// The mockup draws no toast; it takes the status tints the mockup uses for the same message: .btn.done for a
// success, .cu-alert for an error, .ad-banner for a warning and the accent .card.flat for an info. The doubled
// class outranks notistack's own single-class colours.
export const ThemedToast = styled(MaterialDesignContent)(({ theme }) => ({
  '&.notistack-MuiContent': {
    padding: theme.spacing(0, layout.card),
    borderRadius: tokens.space.radius,
    backgroundColor: theme.vars.palette.background.paper,
    color: theme.vars.palette.text.primary,
    boxShadow: theme.vars.palette.shadow.popover,
    fontFamily: theme.typography.fontFamily,
    ...theme.typography.subtitle1,
  },
  '& #notistack-snackbar': { gap: theme.spacing(6), padding: theme.spacing(6, 0) },
  '&.notistack-MuiContent-success': {
    backgroundColor: theme.vars.palette.successTint,
    color: theme.vars.palette.accentStrong,
  },
  '&.notistack-MuiContent-error': {
    backgroundColor: theme.vars.palette.dangerTint,
    '& #notistack-snackbar > svg': { color: theme.vars.palette.error.main },
  },
  '&.notistack-MuiContent-warning': {
    backgroundColor: theme.vars.palette.warningTint,
    '& #notistack-snackbar > svg': { color: theme.vars.palette.warning.main },
  },
  '&.notistack-MuiContent-info': {
    backgroundColor: theme.vars.palette.accentTint,
    '& #notistack-snackbar > svg': { color: theme.vars.palette.accentStrong },
  },
}))
