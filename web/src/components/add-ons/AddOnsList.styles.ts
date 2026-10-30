import { styled } from '@mui/material/styles'

import { layout, px } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'
import { selectableStates } from 'src/components/form/SelectableCard.styles'

const { checkout, space } = mockupTokens

export const AddOnStack = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.gap),
}))

// Mockup .card.tap.selectable (G17): the tint and ring while chosen; a per-booking add-on grows its stepper under it.
export const AddOnCard = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(6),
  padding: theme.spacing(layout.card),
  borderRadius: tokens.space.radius,
  backgroundColor: theme.vars.palette.background.paper,
  boxShadow: theme.vars.palette.shadow.container,
  ...selectableStates(theme, space.focusRing),
  cursor: 'default',
}))

// Mockup .selectable: name and caption, the amount, the round check.
export const AddOnToggle = styled('label')(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
  minHeight: px(tokens.space.minTarget),
  cursor: 'pointer',
}))

export const Amount = styled('span')(({ theme }) => ({
  ...theme.typography.subtitle1,
  fontVariantNumeric: 'tabular-nums',
  whiteSpace: 'nowrap',
}))

export const Quantity = styled('span')(({ theme }) => ({
  ...theme.typography.subtitle1,
  minWidth: checkout.quantityWidth,
  textAlign: 'center',
  fontVariantNumeric: 'tabular-nums',
}))
