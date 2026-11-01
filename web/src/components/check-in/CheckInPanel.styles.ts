import { Card, Typography } from '@mui/material'
import { styled } from '@mui/material/styles'

import { layout, px } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'
import { confirmed } from 'src/components/AppDialog.styles'
import { Avatar } from 'src/components/Avatar'
import { Button } from 'src/components/Button'

const { checkIn: ck, space } = mockupTokens

// Mockup .card.stack-s: the result column's card, its blocks a section apart.
export const PanelCard = styled(Card)(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.section),
  minWidth: 0,
}))

export const PanelBody = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.section),
  minWidth: 0,
}))

export const Who = styled('div')(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
  minWidth: 0,
  '& > .grow': { flex: 1, minWidth: 0, overflowWrap: 'anywhere' },
}))

export const PersonAvatar = styled(Avatar)({
  width: ck.avatar,
  height: ck.avatar,
  fontSize: ck.avatarText,
})

export const Stack = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.gap),
  minWidth: 0,
}))

export const TightStack = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(2),
  minWidth: 0,
}))

const rowBase = {
  display: 'flex',
  alignItems: 'center',
  borderRadius: tokens.space.radius,
  minWidth: 0,
} as const

// Mockup .card.row on --warning-tint with no shadow: what is owed (D2).
export const WarningRow = styled('div')(({ theme }) => ({
  ...rowBase,
  gap: theme.spacing(layout.gap),
  padding: theme.spacing(layout.card),
  backgroundColor: theme.vars.palette.warningTint,
  '& > svg': { flexShrink: 0, color: theme.vars.palette.warning.main },
  '& > .grow': { flex: 1, minWidth: 0 },
}))

// Mockup .card.flat.row: a line on the canvas fill.
export const FlatRow = styled('div')(({ theme }) => ({
  ...rowBase,
  gap: theme.spacing(layout.gap),
  padding: theme.spacing(layout.card),
  backgroundColor: theme.vars.palette.background.default,
  '& > svg': { flexShrink: 0, color: theme.vars.palette.text.secondary },
  '& > .grow': { flex: 1, minWidth: 0 },
}))

// Mockup .card.flat.stack: a document row, its actions under the text.
export const FlatStack = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.gap),
  padding: theme.spacing(layout.card),
  borderRadius: tokens.space.radius,
  backgroundColor: theme.vars.palette.background.default,
}))

export const RowHead = styled('div')(({ theme }) => ({
  display: 'flex',
  alignItems: 'flex-start',
  gap: theme.spacing(layout.gap),
  '& > svg': { flexShrink: 0, color: theme.vars.palette.text.secondary },
  '& > .grow': { flex: 1, minWidth: 0 },
}))

export const RowActions = styled('div')(({ theme }) => ({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
}))

// A secondary action on the flat row: paper with the card shadow (mockup .card.flat .btn.secondary).
export const FlatSecondaryButton = styled(Button)(({ theme }) => ({
  backgroundColor: theme.vars.palette.background.paper,
  color: theme.vars.palette.text.primary,
  boxShadow: theme.vars.palette.shadow.card,
  '&:hover': { backgroundColor: theme.vars.palette.accentTint },
}))

// Mockup .btn.block at the drawn 64 px: the one action of the result; once done it calms into the success tint.
export const CheckInButton = styled(Button)(({ theme }) => ({
  width: '100%',
  height: ck.actionHeight,
  fontSize: ck.actionText,
  gap: theme.spacing(4),
  '&[data-done="true"]': confirmed(theme),
}))

export const UndoButton = styled(Button)({ alignSelf: 'flex-start' })

export const StepperValue = styled(Typography)({ flex: 1, textAlign: 'center' })

// Mockup .card.flat .btn.secondary: on the canvas fill a stepper's buttons take the paper and the card shadow.
export const StepperOnFlat = styled('div')(({ theme }) => ({
  '& button, & button.Mui-disabled': {
    backgroundColor: theme.vars.palette.background.paper,
    boxShadow: theme.vars.palette.shadow.card,
  },
  '& button:hover': { backgroundColor: theme.vars.palette.accentTint },
}))

// A list action's label over its caption.
export const ActionText = styled('span')({ display: 'flex', flexDirection: 'column', flex: 1, minWidth: 0 })

// Mockup label.row.tap: a court offered with this check-in.
export const SiblingLabel = styled('label')(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
  minHeight: tokens.space.minTarget,
  padding: theme.spacing(0, 2),
  borderRadius: space.controlRadius,
  cursor: 'pointer',
  '&:hover': { backgroundColor: theme.vars.palette.accentTint },
  '& > .grow': { flex: 1, minWidth: 0 },
  '& .MuiCheckbox-root': { padding: 0 },
}))

export const SiblingLine = styled('div')(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
  minHeight: tokens.space.minTarget,
  padding: theme.spacing(0, 2),
}))

// Mockup .rcg-box: the tick of a court, filled when it is on.
export const TickBox = styled('span', { shouldForwardProp: (prop) => prop !== 'on' })<{ on: boolean }>(
  ({ theme, on }) => ({
    width: ck.tickBox,
    height: ck.tickBox,
    borderRadius: ck.tickRadius,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    flex: '0 0 auto',
    transition: `background-color ${String(tokens.motion.state)}ms ${tokens.motion.ease}`,
    ...(on
      ? { backgroundColor: theme.vars.palette.primary.main, color: theme.vars.palette.primary.contrastText }
      : { boxShadow: `inset 0 0 0 ${px(ck.tickLine)} ${theme.vars.palette.divider}` }),
    '& > svg': { fontSize: ck.tickIcon },
  }),
)

// Mockup .empty in the result column: a state with its round icon.
export const PanelEmpty = styled('div', { shouldForwardProp: (prop) => prop !== 'paddingY' })<{ paddingY: number }>(
  ({ theme, paddingY }) => ({
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: theme.spacing(5),
    padding: `${px(paddingY)} ${theme.spacing(8)}`,
    textAlign: 'center',
  }),
)
