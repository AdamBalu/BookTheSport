import { Typography } from '@mui/material'
import { styled } from '@mui/material/styles'

import { layout, px } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'
import { Button } from 'src/components/Button'
import { FieldSaveAnchor } from 'src/components/fieldSave/FieldSaveStatus.styles'
import { Grid2 } from 'src/components/Grid2'

const { creditSettings, fieldSave } = mockupTokens

// Mockup .grid2 with align-items:start: a card is as tall as its own fields.
export const Cards = styled(Grid2)({ alignItems: 'start' })

// Mockup .stack-s: the amounts, or the two limits, close together.
export const Fields = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(4),
}))

// Mockup .ad-rg: an amount, its remove button and the slot of its status (G-KC7).
export const AmountRow = styled('div')(({ theme }) => ({
  display: 'grid',
  gridTemplateColumns: `minmax(0, 1fr) ${px(tokens.space.minTarget)} ${px(fieldSave.slotWidth)}`,
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
}))

// Mockup .ad-rg: what a field is, the field and the slot of its status.
export const LabelledRow = styled('div')(({ theme }) => ({
  display: 'grid',
  gridTemplateColumns: `minmax(0, 1fr) ${px(creditSettings.fieldWidth)} ${px(fieldSave.slotWidth)}`,
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
}))

// The drawn .fsave column: an input's status keeps to its own place at the row's end.
export const SaveSlot = styled(FieldSaveAnchor)({
  alignSelf: 'center',
  width: fieldSave.slotWidth,
  height: tokens.space.minTarget,
})

export const GrowTitle = styled(Typography)({ flex: 1, minWidth: 0 }) as typeof Typography

export const AddAmount = styled(Button)({ minHeight: tokens.space.minTarget })
