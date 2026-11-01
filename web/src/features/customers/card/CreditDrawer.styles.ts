import { styled } from '@mui/material/styles'

import { layout } from 'src/app/theme'
import { tokens } from 'src/app/tokens'

export const EntriesBlock = styled('section')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'stretch',
  gap: theme.spacing(layout.gap),
  minWidth: 0,
  '& > button': { alignSelf: 'flex-start' },
}))

// Mockup .py-lines with its 12 px rhythm.
export const EntryLines = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.gap),
}))

export const EntryRow = styled('div')(({ theme }) => ({
  display: 'flex',
  alignItems: 'flex-start',
  justifyContent: 'space-between',
  gap: theme.spacing(layout.gap),
  minWidth: 0,
}))

// Mockup .amount-plus and .amount-minus: in the success colour, out in the text colour, both bold.
export const EntryAmount = styled('span', { shouldForwardProp: (prop) => prop !== 'in' })<{ in: boolean }>(
  ({ theme, in: moneyIn }) => ({
    flex: '0 0 auto',
    fontWeight: tokens.type.button.weight,
    fontVariantNumeric: 'tabular-nums',
    whiteSpace: 'nowrap',
    color: moneyIn ? theme.vars.palette.success.main : theme.vars.palette.text.primary,
  }),
)

// The panel's two rare actions, at its foot.
export const DrawerActions = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.gap),
  marginTop: 'auto',
}))
