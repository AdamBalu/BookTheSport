import { Button, Dialog } from '@mui/material'
import { styled, type Theme } from '@mui/material/styles'

import { enterAnimation, motion } from 'src/app/motion'
import { layout } from 'src/app/theme'
import { mockupTokens } from 'src/app/tokens'

// Mockup .dialog: the title row, the content and the actions 20 px apart (the paper itself is themed).
export const Surface = styled('form', { shouldForwardProp: (prop) => prop !== 'flush' })<{ flush?: boolean }>(
  ({ theme, flush = false }) => ({
    display: 'flex',
    flexDirection: 'column',
    gap: theme.spacing(layout.section),
    padding: flush ? 0 : theme.spacing(12),
  }),
)

export const Header = styled('div')(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: theme.spacing(layout.gap),
  margin: theme.spacing(-3, -3, 0, 0),
}))

// The title with the icon a dialog may lead with (mockup .dialog > .row > .ti).
export const TitleRow = styled('div')(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
  minWidth: 0,
}))

// The confirm interaction's done state: the button calms into the success tint and takes no second press.
export const confirmed = (theme: Theme) => ({
  backgroundColor: theme.vars.palette.successTint,
  color: theme.vars.palette.accentStrong,
  pointerEvents: 'none' as const,
})

// Zrušit, then the action, in the DOM; the phone sheet stacks them full width with the action on top, as drawn.
// `keepWidth` lays the action's spinner over its padding, so the button does not grow while it runs (.btn min-width).
export const Actions = styled('div', {
  shouldForwardProp: (prop) => prop !== 'stacked' && prop !== 'keepWidth',
})<{ stacked?: boolean; keepWidth?: boolean }>(({ theme, stacked = false, keepWidth = false }) => ({
  display: 'flex',
  gap: theme.spacing(layout.gap),
  ...(stacked ? { flexDirection: 'column-reverse' } : { justifyContent: 'flex-end' }),
  '& [data-done="true"]': confirmed(theme),
  ...(keepWidth && {
    '& .MuiButton-startIcon': { display: 'none' },
    '& .MuiButton-loadingIndicator': { left: theme.spacing(3) },
  }),
}))

// The confirm interaction's two labels in one grid cell, so the button keeps the wider one's width: the first fades
// out over the exit duration, the done label (a check and its word) rises in.
export const ConfirmLabels = styled('span')(({ theme }) => ({
  display: 'inline-grid',
  '& > span': {
    gridArea: '1 / 1',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: theme.spacing(4),
    transition: `opacity ${String(motion.exit)}ms linear`,
  },
  '& > [aria-hidden="true"]': { opacity: 0 },
  '& > .done:not([aria-hidden="true"])': enterAnimation(motion.rise),
}))

// Mockup .row with .grow after the first button: the destructive action alone at the footer's start.
export const ExtraAction = styled('div')({ display: 'flex', marginRight: 'auto' })

// Mockup .dialog .btn.secondary: the canvas fill on the white dialog, the accent tint on hover.
export const SecondaryButton = styled(Button)(({ theme }) => ({
  backgroundColor: theme.vars.palette.background.default,
  color: theme.vars.palette.text.primary,
  '&:hover': { backgroundColor: theme.vars.palette.accentTint },
}))

// Mockup .dialog .btn.danger: the canvas fill in the danger colour, the danger tint on hover (Odebrat, Smazat);
// refused, it stays that button at reduced strength (.bk-off).
export const DangerButton = styled(Button)(({ theme }) => ({
  backgroundColor: theme.vars.palette.background.default,
  color: theme.vars.palette.error.main,
  '&:hover': { backgroundColor: theme.vars.palette.dangerTint },
  '&.Mui-disabled': {
    backgroundColor: theme.vars.palette.background.default,
    color: theme.vars.palette.error.main,
    '&:not(.MuiButton-loading)': { opacity: mockupTokens.space.disabledOpacity },
  },
}))

// A dialog whose width the mockup sets itself (.dialog style="width:…"); without one the theme's 520 px.
export const Frame = styled(Dialog, { shouldForwardProp: (prop) => prop !== 'paperWidth' })<{ paperWidth?: number }>(
  ({ paperWidth }) => (paperWidth === undefined ? {} : { '& .MuiDialog-paper': { maxWidth: paperWidth } }),
)

// A secondary action that confirms in place outside a dialog (mockup data-confirm on a card's .btn.secondary).
export const ConfirmSecondaryButton = styled(SecondaryButton)(({ theme }) => ({
  '&[data-done="true"]': confirmed(theme),
}))
