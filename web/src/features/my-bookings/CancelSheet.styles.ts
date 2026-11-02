import { styled } from '@mui/material/styles'

import { enterAnimation, motion } from 'src/app/motion'
import { layout, px } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'
import { Button } from 'src/components/Button'
import { DataTable } from 'src/components/DataTable.styles'
import { StackCard } from 'src/components/StackCard'

const { space } = mockupTokens

// Mockup .card.flat.stack: the fee line, then the debt or the courts that stay.
export const FeeCard = styled(StackCard)(({ theme }) => ({
  backgroundColor: theme.vars.palette.background.default,
  boxShadow: 'none',
  '& .tnum': { fontVariantNumeric: 'tabular-nums' },
}))

// Mockup .row with the icon and p.cap in the text colour.
export const FeeLine = styled('p', { shouldForwardProp: (prop) => prop !== 'warning' })<{ warning?: boolean }>(
  ({ theme, warning = false }) => ({
    display: 'flex',
    alignItems: 'flex-start',
    gap: theme.spacing(layout.gap),
    margin: 0,
    ...theme.typography.caption,
    color: theme.vars.palette.text.primary,
    '& > svg': {
      flexShrink: 0,
      color: warning ? theme.vars.palette.warning.main : theme.vars.palette.text.secondary,
    },
  }),
)

// Mockup .py-lines: what goes where, muted.
export const TenderLines = styled('div')(({ theme }) => ({
  ...theme.typography.caption,
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(2),
  color: theme.vars.palette.text.secondary,
}))

// Mockup .table without its shadow inside the sheet; the current tier row on the accent tint (.cu-row-now).
export const TiersTable = styled(DataTable)(({ theme }) => ({
  borderRadius: tokens.space.radius,
  overflow: 'hidden',
  backgroundColor: theme.vars.palette.background.paper,
  '& th.num, & td.num': { textAlign: 'right', fontVariantNumeric: 'tabular-nums' },
  '& td': { whiteSpace: 'normal' },
  '& tr.now td': { backgroundColor: theme.vars.palette.accentTint, fontWeight: tokens.type.label.weight },
  '& th': { borderBottom: `${px(space.hairline)} solid ${theme.vars.palette.divider}` },
}))

// Ponechat, then the cancel, in the DOM (the desktop dialog's order, at the end of the row); the phone sheet stacks
// them full width with the cancel on top, as drawn.
export const Actions = styled('div', { shouldForwardProp: (prop) => prop !== 'sheet' })<{ sheet: boolean }>(
  ({ theme, sheet }) => ({
    display: 'flex',
    gap: theme.spacing(layout.gap),
    ...(sheet ? { flexDirection: 'column-reverse' } : { justifyContent: 'flex-end' }),
  }),
)

// Mockup .sheet .btn.danger / .dialog .btn.danger: the canvas fill and the danger text.
export const ConfirmButton = styled(Button)(({ theme }) => ({
  backgroundColor: theme.vars.palette.background.default,
  color: theme.vars.palette.error.main,
  boxShadow: theme.vars.palette.shadow.control,
  '&:hover': { backgroundColor: theme.vars.palette.dangerTint, boxShadow: theme.vars.palette.shadow.control },
  '& .done': { display: 'inline-flex', alignItems: 'center', gap: theme.spacing(4), ...enterAnimation(motion.rise) },
}))
