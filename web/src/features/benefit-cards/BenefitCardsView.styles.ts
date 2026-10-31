import { Typography } from '@mui/material'
import { styled } from '@mui/material/styles'

import { layout, px } from 'src/app/theme'
import { mockupTokens } from 'src/app/tokens'
import { CellInput } from 'src/components/CellInput'

const { benefitCards, fieldSave, space } = mockupTokens
const slot = px(fieldSave.slotWidth)

// Mockup .ad-rg: a label, its cell and the cell's status slot; the name's cell is the wider one, and shares the row
// with its label on a phone.
export const CellRow = styled('div', { shouldForwardProp: (prop) => prop !== 'wide' })<{ wide?: boolean }>(
  ({ theme, wide = false }) => ({
    display: 'grid',
    gridTemplateColumns: `minmax(0, 1fr) ${px(wide ? benefitCards.nameColumn : benefitCards.valueColumn)} ${slot}`,
    alignItems: 'center',
    gap: theme.spacing(layout.gap),
    ...(wide && {
      [theme.breakpoints.down('sm')]: { gridTemplateColumns: `minmax(0, 1fr) minmax(0, 2fr) ${slot}` },
    }),
  }),
)

// The name reads in its whole column at any width; a numeric cell stops at its own.
export const WideCell = styled(CellInput)(({ theme }) => ({
  [theme.breakpoints.up('xl')]: { maxWidth: benefitCards.nameColumn },
}))

// Mockup .row of the card's title: the icon, the name, "Přijímáme", the toggle and its status; dimmed under check-in
// off (mockup .ad-off), the status slot excepted.
export const ProviderHead = styled('div', { shouldForwardProp: (prop) => prop !== 'off' })<{ off: boolean }>(
  ({ theme, off }) => ({
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: theme.spacing(layout.gap),
    '& > svg': { flex: '0 0 auto' },
    ...(off && { '& > :not(:last-child), & > :last-child > :not(:last-child)': { opacity: space.disabledOpacity } }),
  }),
)

// The caption, the toggle and its save status stay together, on the right, whichever row they land on.
export const ProviderAccept = styled('div')(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
  marginLeft: 'auto',
}))

// Takes the rest of the row, and pushes "Přijímáme" to a row of its own before it breaks a word.
export const ProviderName = styled(Typography)({
  flex: '1 1 auto',
  minWidth: 0,
  overflowWrap: 'break-word',
}) as typeof Typography
